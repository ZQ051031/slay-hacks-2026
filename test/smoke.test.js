import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { makeServer } from '../server.js';

async function eventually(check) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const result = await check();
    if (result) return result;
    await delay(50);
  }
  throw new Error(`Timed out waiting for ${check.name || 'browser state'}`);
}

async function startServer(t) {
  const server = makeServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

async function openChrome(t, origin) {
  const profile = await mkdtemp(join(tmpdir(), 'quizforge-browser-'));
  const chrome = spawn(process.env.CHROME_BIN || 'google-chrome', [
    '--headless', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--disable-background-networking', 'about:blank',
  ], { stdio: 'ignore' });
  let launchError;
  chrome.on('error', error => { launchError = error; });
  const closed = once(chrome, 'close').catch(() => {});
  t.after(async () => {
    chrome.kill();
    await closed;
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  });

  const port = await eventually(async function debuggerPort() {
    if (launchError) throw new Error('Install Chrome or set CHROME_BIN to a Chromium executable.', { cause: launchError });
    if (chrome.exitCode !== null) throw new Error(`Headless Chrome exited with status ${chrome.exitCode}`);
    try {
      return (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0];
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  });
  const debuggerUrl = `http://127.0.0.1:${port}/json`;
  const tabs = await (await fetch(`${debuggerUrl}/list`)).json();
  const first = await connectTab(t, origin, tabs.find(tab => tab.type === 'page'));
  return {
    ...first,
    async openTab() {
      const tab = await (await fetch(`${debuggerUrl}/new?about:blank`, { method: 'PUT' })).json();
      return connectTab(t, origin, tab);
    },
  };
}

async function connectTab(t, origin, tab) {
  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  await once(socket, 'open');
  t.after(() => socket.close());
  let id = 0;
  const pending = new Map();
  const problems = [];
  socket.addEventListener('message', ({ data }) => {
    const reply = JSON.parse(data);
    if (reply.method === 'Runtime.exceptionThrown') {
      problems.push(reply.params.exceptionDetails.exception?.description ?? reply.params.exceptionDetails.text);
    }
    if (reply.method === 'Runtime.consoleAPICalled' && ['error', 'warning', 'assert'].includes(reply.params.type)) {
      problems.push(reply.params.args.map(arg => arg.description ?? arg.value).join(' '));
    }
    if (reply.method === 'Log.entryAdded' && ['error', 'warning'].includes(reply.params.entry.level)) {
      problems.push(reply.params.entry.text);
    }
    if (reply.method === 'Network.requestWillBeSent') {
      const { url } = reply.params.request;
      if (!url.startsWith(origin + '/') && !url.startsWith('data:') && url !== 'about:blank') {
        problems.push(`Unexpected external request: ${url}`);
      }
    }
    const callbacks = pending.get(reply.id);
    if (!callbacks) return;
    pending.delete(reply.id);
    if (reply.error) callbacks.reject(new Error(reply.error.message));
    else callbacks.resolve(reply.result);
  });
  socket.addEventListener('close', () => {
    for (const callbacks of pending.values()) callbacks.reject(new Error('Chrome connection closed'));
    pending.clear();
  });
  function command(method, params) {
    const nextId = ++id;
    return new Promise((resolve, reject) => {
      pending.set(nextId, { resolve, reject });
      socket.send(JSON.stringify({ id: nextId, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  }
  await Promise.all(['Runtime.enable', 'Log.enable', 'Network.enable'].map(method => command(method)));
  await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 940, deviceScaleFactor: 1, mobile: false });
  await command('Page.navigate', { url: origin });
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const visible = selector => evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length)`);
  await eventually(async function workspaceReady() { return visible('nav a[href="#notes"][aria-current="page"]'); });
  return { command, evaluate, click, visible, assertHealthy: () => assert.deepEqual(problems, [], problems.join('\n')) };
}

async function captureSample(command, name) {
  if (!process.env.QUIZFORGE_SCREENSHOTS) return;
  await command('Runtime.evaluate', { expression: 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))', awaitPromise: true });
  const { data } = await command('Page.captureScreenshot', { format: 'png' });
  await writeFile(new URL(`../docs/screenshots/${name}.png`, import.meta.url), Buffer.from(data, 'base64'));
}

test('serves the static app, style, browser modules and sample notes', async t => {
  const origin = await startServer(t);
  const paths = ['/', '/style.css', '/app.js', '/lib/quiz.js', '/lib/scheduler.js', '/lib/storage.js', '/lib/decode-notes.js',
    '/examples/photosynthesis.md', '/examples/french-revolution.md', '/examples/number-systems.md'];
  const assets = await Promise.all(paths.map(path => fetch(origin + path)));
  for (const response of assets) {
    assert.equal(response.status, 200, response.url);
    assert.ok((await response.text()).length > 0);
  }
  const head = await fetch(origin, { method: 'HEAD' });
  assert.match(head.headers.get('content-type'), /text\/html/);
  assert.equal(await head.text(), '');
  assert.equal((await fetch(origin + '/package.json')).status, 404);
});

test('Chrome renders all views and persists a complete study flow', { timeout: 20_000 }, async t => {
  const origin = await startServer(t);
  const { command, evaluate, click, visible, assertHealthy } = await openChrome(t, origin);
  await eventually(async function notesVisible() { return visible('#notes .hero'); });
  await eventually(async function workspaceReady() { return visible('nav a[href="#notes"][aria-current="page"]'); });
  assert.match(await evaluate('getComputedStyle(document.querySelector(".hero")).backgroundColor'), /234, 228, 252/);
  await click('[data-sample="photosynthesis"]');
  await eventually(async function sampleLoaded() { return evaluate('document.querySelector("#note-text").value.includes("Chlorophyll")'); });
  await captureSample(command, '01-notes');
  await click('#notes-form button[type=submit]');
  await eventually(async function quizVisible() { return visible('#quiz .choice'); });
  assert.match(await evaluate('document.querySelector("#quiz .prompt").textContent'), /absorbs light energy/);
  const questionCount = await evaluate('document.querySelector("#quiz progress").max');
  let answers = 0;
  while (answers < questionCount) {
    await evaluate(`(() => {
      const choice = document.querySelector('#quiz .choice');
      if (choice) {
        [...document.querySelectorAll('#quiz .choice')].find(button => button.textContent === 'Chlorophyll')?.click() || (!document.querySelector('#quiz .feedback') && choice.click());
      } else {
        document.querySelector('#quiz input').value = 'Carbon dioxide';
        document.querySelector('#quiz form').requestSubmit();
      }
    })()`);
    assert.equal(await visible('#quiz .feedback'), true);
    if (answers === 0) {
      assert.match(await evaluate('document.querySelector("#quiz .feedback").textContent'), /Correct!.*Chlorophyll/);
      await captureSample(command, '02-quiz-feedback');
      if (process.env.QUIZFORGE_SCREENSHOT) {
        const { data } = await command('Page.captureScreenshot', { format: 'png' });
        await writeFile(process.env.QUIZFORGE_SCREENSHOT, Buffer.from(data, 'base64'));
      }
    }
    await click('#quiz-body > button.primary');
    answers++;
  }
  assert.match(await evaluate('document.querySelector("#quiz-body h2").textContent'), /Quiz complete · \d \/ 6/);
  await click('#quiz-body a[href="#review"]');
  await eventually(async function reviewVisible() { return visible('#review .prompt'); });
  assert.match(await evaluate('document.querySelector("#review .pill").textContent'), /6 due today/);
  await click('#review-body button');
  assert.equal(await visible('#review .feedback'), true);
  await click('#review .rating:nth-child(3)');
  await eventually(async function reviewRated() { return visible('#review .review-note'); });
  assert.match(await evaluate('document.querySelector("#review .review-note").textContent'), /Rated good\. Next review: \d{4}-\d{2}-\d{2}\./);
  assert.match(await evaluate('document.querySelector("#review .pill").textContent'), /5 due today/);
  await captureSample(command, '03-review');
  await click('nav a[href="#progress"]');
  await eventually(async function progressVisible() { return visible('#progress .topic-row'); });
  assert.match(await evaluate('document.querySelector("#progress .metric").textContent'), /1 day/);
  assert.match(await evaluate('document.querySelector("#progress .topic-row").textContent'), /Photosynthesis/);
  await captureSample(command, '04-progress');
  await command('Page.reload');
  await eventually(async function restored() { return evaluate('document.querySelector("#progress .metric")?.textContent.includes("1 day")'); });
  await click('nav a[href="#notes"]');
  await eventually(async function notesRestored() { return visible('#note-text'); });
  assert.match(await evaluate('document.querySelector("#note-text").value'), /Chlorophyll/);
  await command('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
  assert.equal(await evaluate('document.documentElement.scrollWidth === innerWidth'), true);

  const pasted = '# Geology\n- **Obsidian** forms when lava cools quickly.\n- **Granite** is an igneous rock.\n- **Basalt** contains plagioclase.';
  await command('Browser.grantPermissions', { origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
  await command('Page.bringToFront');
  await command('Emulation.setFocusEmulationEnabled', { enabled: true });
  await evaluate('document.querySelector("#note-text").select()');
  await evaluate(`navigator.clipboard.writeText(${JSON.stringify(pasted)})`);
  const shortcut = { key: 'v', code: 'KeyV', modifiers: 2, windowsVirtualKeyCode: 86 };
  await command('Input.dispatchKeyEvent', { type: 'keyDown', ...shortcut });
  await command('Input.dispatchKeyEvent', { type: 'keyUp', ...shortcut });
  await eventually(async function notesPasted() { return evaluate(`document.querySelector('#note-text').value === ${JSON.stringify(pasted)}`); });
  await click('#notes-form button[type=submit]');
  await eventually(async function pastedQuizVisible() { return visible('#quiz .choice'); });
  assert.match(await evaluate('document.querySelector("#quiz .question-topic").textContent'), /^Geology$/);
  assert.match(await evaluate('document.querySelector("#quiz .prompt").textContent'), /\[blank\] forms when lava cools quickly\./);
  await evaluate('[...document.querySelectorAll("#quiz .choice")].find(option => option.textContent === "Obsidian").click()');
  assert.match(await evaluate('document.querySelector("#quiz .feedback").textContent'), /Correct!.*Obsidian forms when lava cools quickly\./);
  assertHealthy();
});

test('Chrome uploads a UTF-16BE file and completes quiz, review and progress without errors', { timeout: 20_000 }, async t => {
  const origin = await startServer(t);
  const { command, evaluate, click, visible, assertHealthy } = await openChrome(t, origin);
  const fixture = new URL('./fixtures/photosynthesis.utf16be-nobom.txt', import.meta.url);
  const { root } = await command('DOM.getDocument');
  const { nodeId } = await command('DOM.querySelector', { nodeId: root.nodeId, selector: '#upload-file' });
  await command('DOM.setFileInputFiles', { nodeId, files: [fileURLToPath(fixture)] });
  await eventually(async function uploadLoaded() {
    return evaluate('document.querySelector("#editor-status").textContent.includes("Loaded photosynthesis.utf16be-nobom.txt")');
  });
  assert.equal(await evaluate('document.querySelector("#note-text").value'), await readFile(new URL('../examples/photosynthesis.md', import.meta.url), 'utf8'));
  await click('#notes-form button[type=submit]');
  await eventually(async function quizVisible() { return visible('#quiz .choice'); });
  assert.match(await evaluate('document.querySelector("#quiz .prompt").textContent'), /\[blank\] absorbs light energy/);
  for (const [index, expected] of ['Chlorophyll', 'True', 'Carbon dioxide', 'Water', 'False', 'Oxygen'].entries()) {
    await evaluate(`(() => {
      const option = [...document.querySelectorAll('#quiz .choice')].find(button => button.textContent === ${JSON.stringify(expected)});
      if (option) return option.click();
      document.querySelector('#quiz input').value = ${JSON.stringify(expected)};
      document.querySelector('#quiz form').requestSubmit();
    })()`);
    assert.match(await evaluate('document.querySelector("#quiz .feedback").textContent'), /^Correct!/u, `Question ${index + 1}`);
    await click('#quiz-body > button.primary');
  }
  assert.match(await evaluate('document.querySelector("#quiz-body h2").textContent'), /Quiz complete · 6 \/ 6/);
  await click('#quiz-body a[href="#review"]');
  await eventually(async function reviewVisible() { return visible('#review .prompt'); });
  await click('#review-body button');
  await click('#review .rating:nth-child(3)');
  await eventually(async function reviewRated() { return visible('#review .review-note'); });
  assert.match(await evaluate('document.querySelector("#review .pill").textContent'), /5 due today/);
  await click('nav a[href="#progress"]');
  await eventually(async function progressVisible() { return visible('#progress .topic-row'); });
  assert.deepEqual(await evaluate('[...document.querySelectorAll("#progress .metric strong")].map(node => node.textContent)'), ['1 day', '5', '6']);
  assert.match(await evaluate('document.querySelector("#progress .topic-row").textContent'), /Photosynthesis/);
  await click('nav a[href="#notes"]');
  await eventually(async function notesVisible() { return visible('#note-text'); });
  const savedNotes = await evaluate('document.querySelector("#note-text").value');
  const invalid = new URL('./fixtures/ansi-escape.utf16le.txt', import.meta.url);
  await command('DOM.setFileInputFiles', { nodeId, files: [fileURLToPath(invalid)] });
  await eventually(async function rejectedUpload() {
    return evaluate('document.querySelector("#editor-status").textContent.includes("Choose the encoding")');
  });
  assert.equal(await visible('#file-encoding'), true);
  assert.equal(await evaluate('document.querySelector("#note-text").value'), savedNotes);
  await command('Page.reload');
  await eventually(async function originalNotesRestored() {
    return evaluate(`document.querySelector('#note-text')?.value === ${JSON.stringify(savedNotes)}`);
  });
  assertHealthy();
});

test('two Chrome tabs preserve a conflicting note edit and shared review progress', { timeout: 20_000 }, async t => {
  const origin = await startServer(t);
  const first = await openChrome(t, origin);
  const second = await first.openTab();
  await first.click('[data-sample="photosynthesis"]');
  await eventually(async function notesSynced() {
    return second.evaluate('document.querySelector("#note-text").value.includes("Chlorophyll")');
  });
  // Keep the real file read pending so it finishes after the first tab saves newer notes.
  await second.evaluate(`(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = function () {
      const bytes = read.call(this);
      return new Promise(resolve => { window.finishUpload = () => resolve(bytes); });
    };
  })()`);
  const { root } = await second.command('DOM.getDocument');
  const { nodeId } = await second.command('DOM.querySelector', { nodeId: root.nodeId, selector: '#upload-file' });
  const draft = new URL('../examples/french-revolution.md', import.meta.url);
  await second.command('DOM.setFileInputFiles', { nodeId, files: [fileURLToPath(draft)] });
  await eventually(async function uploadPending() { return second.evaluate('Boolean(window.finishUpload)'); });

  await first.click('#notes-form button[type=submit]');
  await eventually(async function quizVisible() { return first.visible('#quiz .choice'); });
  await first.click('nav a[href="#review"]');
  await eventually(async function reviewVisible() { return first.visible('#review .prompt'); });
  await first.click('#review-body button');
  await first.click('#review .rating:nth-child(3)');
  await eventually(async function reviewed() { return first.visible('#review .review-note'); });
  await first.click('nav a[href="#notes"]');
  await eventually(async function notesVisible() { return first.visible('#note-text'); });
  const edit = (tab, notes) => tab.evaluate(`(() => {
    const input = document.querySelector('#note-text');
    input.value = ${JSON.stringify(notes)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await edit(first, 'Newer notes from tab one.');
  await eventually(async function editSynced() {
    return second.evaluate('document.querySelector("#note-text").value === "Newer notes from tab one."');
  });
  await second.evaluate('window.finishUpload()');
  await eventually(async function conflictExposed() { return second.visible('#note-conflicts'); });
  await eventually(async function resolvedInBoth() { return first.visible('#note-conflicts'); });
  for (const tab of [first, second]) {
    const texts = await tab.evaluate('[document.querySelector("#note-text").value, document.querySelector("#note-copies pre").textContent]');
    assert.deepEqual(texts, ['Newer notes from tab one.', await readFile(draft, 'utf8')]);
    await tab.click('nav a[href="#progress"]');
    await eventually(async function progressVisible() { return tab.visible('#progress .topic-row'); });
    assert.deepEqual(await tab.evaluate('[...document.querySelectorAll("#progress .metric strong")].map(node => node.textContent)'), ['1 day', '5', '6']);
    tab.assertHealthy();
  }
});
