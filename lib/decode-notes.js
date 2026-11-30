const INVALID_TEXT = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/u;

function decode(bytes, encoding) {
  const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  if (INVALID_TEXT.test(text)) throw new TypeError('Not a plain-text notes file');
  return text.replace(/[\f\v]/gu, '\n');
}

function decodeBomlessUTF16(bytes, guessed, alternate) {
  try {
    return decode(bytes, guessed);
  } catch {
    return decode(bytes, alternate);
  }
}

export function decodeNotes(buffer, encoding = 'auto') {
  const bytes = new Uint8Array(buffer);
  if (encoding !== 'auto') return decode(bytes, encoding);
  const [first, second, third] = bytes;
  if (first === 0xff && second === 0xfe) return decode(bytes, 'utf-16le');
  if (first === 0xfe && second === 0xff) return decode(bytes, 'utf-16be');
  if (first === 0xef && second === 0xbb && third === 0xbf) return decode(bytes, 'utf-8');

  if (bytes.length && bytes.length % 2 === 0) {
    const zeros = [0, 0];
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] === 0) zeros[i % 2]++;
    }
    if (zeros[0] > 2 * zeros[1]) return decodeBomlessUTF16(bytes, 'utf-16be', 'utf-16le');
    if (zeros[1] > 2 * zeros[0]) return decodeBomlessUTF16(bytes, 'utf-16le', 'utf-16be');
  }
  try {
    return decode(bytes, 'utf-8');
  } catch (error) {
    const candidates = ['utf-16le', 'utf-16be'].flatMap(label => {
      try { return [decode(bytes, label)]; } catch { return []; }
    });
    if (candidates.length === 1) return candidates[0];
    throw error;
  }
}
