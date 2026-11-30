const INVALID_TEXT = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/u;
const LATIN = /\p{Script=Latin}/u;
const COMMON_SCRIPT = /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Devanagari}\p{Script=Thai}]/u;
const UNLIKELY_TEXT = /[\p{Unassigned}\p{Private_Use}]/u;
const MIN_PLAUSIBILITY = 1.75;
const MIN_LEAD = 0.5;

function decodeText(bytes, encoding) {
  return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}

function validateText(text) {
  if (INVALID_TEXT.test(text)) throw new TypeError('Not a plain-text notes file');
  return text.replace(/[\f\v]/gu, '\n');
}

function decode(bytes, encoding) {
  return validateText(decodeText(bytes, encoding));
}

function plausibility(text) {
  let total = 0;
  let count = 0;
  for (const char of text) {
    count++;
    if (char.codePointAt(0) < 0x80 || LATIN.test(char)) total += 3;
    else if (COMMON_SCRIPT.test(char)) total += 2;
    else if (UNLIKELY_TEXT.test(char)) total -= 3;
    else total += 1;
  }
  return count ? total / count : -Infinity;
}

function decodeBomlessUTF16(bytes) {
  const candidates = ['utf-16le', 'utf-16be'].flatMap(encoding => {
    try {
      const text = decodeText(bytes, encoding);
      return [{ text, score: plausibility(text) }];
    } catch {
      return [];
    }
  }).sort((a, b) => b.score - a.score);
  const [best, runnerUp] = candidates;
  if (!best || best.score < MIN_PLAUSIBILITY || (runnerUp && best.score - runnerUp.score < MIN_LEAD)) {
    throw new TypeError('Could not determine the UTF-16 byte order');
  }
  // A rejected control character must not make the swapped interpretation win.
  return validateText(best.text);
}

export function decodeNotes(buffer, encoding = 'auto') {
  const bytes = new Uint8Array(buffer);
  if (encoding !== 'auto') return decode(bytes, encoding);
  const [first, second, third] = bytes;
  if (first === 0xff && second === 0xfe) return decode(bytes, 'utf-16le');
  if (first === 0xfe && second === 0xff) return decode(bytes, 'utf-16be');
  if (first === 0xef && second === 0xbb && third === 0xbf) return decode(bytes, 'utf-8');

  try {
    return decode(bytes, 'utf-8');
  } catch (error) {
    if (bytes.length % 2 !== 0) throw error;
    return decodeBomlessUTF16(bytes);
  }
}
