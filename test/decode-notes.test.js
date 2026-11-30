import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { decodeNotes } from '../lib/decode-notes.js';
import { generateQuiz } from '../lib/quiz.js';

const original = await readFile(new URL('../examples/photosynthesis.md', import.meta.url), 'utf8');
const quiz = notes => generateQuiz(notes, { random: () => 0.4 });

for (const encoding of ['le-bom', 'be-bom', 'le-nobom', 'be-nobom']) {
  test(`UTF-16 ${encoding} fixture gives the same clean quiz as UTF-8`, async () => {
    const bytes = await readFile(new URL(`./fixtures/photosynthesis.utf16${encoding}.txt`, import.meta.url));
    const notes = decodeNotes(bytes);
    assert.equal(notes, original);
    assert.deepEqual(quiz(notes), quiz(original));
  });
}

test('accepts UTF-8 with or without a BOM and rejects invalid text', () => {
  const encoder = new TextEncoder();
  for (const prefix of ['', '\uFEFF']) {
    assert.equal(decodeNotes(encoder.encode(prefix + '# Révision 学习')), '# Révision 学习');
  }
  assert.throws(() => decodeNotes(Uint8Array.of(0xff)), TypeError);
});

test('an explicit byte order decodes non-ASCII UTF-16 with no BOM or zero-byte clues', () => {
  const le = Uint8Array.of(0x69, 0x72, 0x06, 0x74, 0x16, 0x53, 0x66, 0x5b);
  const be = Uint8Array.of(0x72, 0x69, 0x74, 0x06, 0x53, 0x16, 0x5b, 0x66);
  assert.throws(() => decodeNotes(le), TypeError);
  assert.equal(decodeNotes(le, 'utf-16le'), '物理化学');
  assert.equal(decodeNotes(be, 'utf-16be'), '物理化学');
});

test('chooses clearly plausible UTF-16 even when the zero-byte pattern favors the wrong order', () => {
  const le = Uint8Array.of(0, 0xac, 0, 0xac, 0, 0xac, 0, 6);
  const be = Uint8Array.of(0, 0xd8, 0x4e, 0, 0x4e, 0, 0x4e, 0);
  assert.throws(() => decodeNotes(le, 'utf-16be'), /Not a plain-text notes file/);
  assert.throws(() => decodeNotes(be, 'utf-16le'), TypeError);
  assert.equal(decodeNotes(le), '가가가\u0600');
  assert.equal(decodeNotes(be), 'Ø一一一');
});

test('treats form feed and vertical tab in UTF-8 uploads as line breaks', () => {
  const exported = '# Computer science\fBinary uses two digits.\vDecimal uses ten digits.';
  const expected = '# Computer science\nBinary uses two digits.\nDecimal uses ten digits.';
  const notes = decodeNotes(new TextEncoder().encode(exported));
  assert.equal(notes, expected);
  assert.deepEqual(quiz(notes), quiz(expected));
});

test('rejects ANSI escapes in the plausible UTF-16 decoding instead of accepting swapped text', async () => {
  const bytes = await readFile(new URL('./fixtures/ansi-escape.utf16le.txt', import.meta.url));
  assert.doesNotThrow(() => decodeNotes(bytes, 'utf-16be'));
  assert.throws(() => decodeNotes(bytes, 'utf-16le'), /Not a plain-text notes file/);
  assert.throws(() => decodeNotes(bytes), /Not a plain-text notes file/);
});
