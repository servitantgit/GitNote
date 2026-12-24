export type PlainTextEncoding =
  | 'utf-8'
  | 'utf-8-bom'
  | 'utf-16le'
  | 'utf-16be'
  | 'utf-16le-no-bom'
  | 'utf-16be-no-bom'
  | 'windows-1251';

export type PlainTextLineEnding = 'lf' | 'crlf' | 'cr' | 'mixed';

export interface DecodedPlainText {
  /** Text normalized to LF for editing. */
  text: string;
  encoding: PlainTextEncoding;
  lineEnding: PlainTextLineEnding;
}

const UTF8_BOM = [0xef, 0xbb, 0xbf];
const UTF16LE_BOM = [0xff, 0xfe];
const UTF16BE_BOM = [0xfe, 0xff];

function startsWith(bytes: Uint8Array, prefix: readonly number[]): boolean {
  return prefix.every((byte, index) => bytes[index] === byte);
}

function detectLineEnding(text: string): PlainTextLineEnding {
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const withoutCrlf = text.replace(/\r\n/g, '');
  const lf = (withoutCrlf.match(/\n/g) ?? []).length;
  const cr = (withoutCrlf.match(/\r/g) ?? []).length;
  const kinds = [crlf > 0, lf > 0, cr > 0].filter(Boolean).length;
  if (kinds > 1) return 'mixed';
  if (crlf > 0) return 'crlf';
  if (cr > 0) return 'cr';
  return 'lf';
}

function assertPlainText(text: string): void {
  // A .txt extension does not make arbitrary bytes text. NUL and most C0
  // controls cannot be edited safely in a textarea; tab, form feed, vertical
  // tab and ANSI escape (common in .log files) remain readable.
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code === 0 || (code < 0x20 && ![0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x1b].includes(code))) {
      throw new Error('Файл містить бінарні дані, а не звичайний текст.');
    }
  }
}

function finish(text: string, encoding: PlainTextEncoding): DecodedPlainText {
  assertPlainText(text);
  return {
    text: text.replace(/\r\n/g, '\n').replace(/\r/g, '\n'),
    encoding,
    lineEnding: detectLineEnding(text),
  };
}

function looksLikeUtf16WithoutBom(bytes: Uint8Array): 'utf-16le-no-bom' | 'utf-16be-no-bom' | null {
  if (bytes.length < 4 || bytes.length % 2 !== 0) return null;
  let evenNul = 0;
  let oddNul = 0;
  let pairs = 0;
  for (let index = 0; index + 1 < bytes.length && pairs < 512; index += 2, pairs += 1) {
    if (bytes[index] === 0) evenNul += 1;
    if (bytes[index + 1] === 0) oddNul += 1;
  }
  if (oddNul >= pairs * 0.8 && evenNul === 0) return 'utf-16le-no-bom';
  if (evenNul >= pairs * 0.8 && oddNul === 0) return 'utf-16be-no-bom';
  return null;
}

/**
 * Decodes a plain-text file without silently replacing bytes. UTF-8 is the
 * default; BOM-marked UTF-8/UTF-16 and legacy Windows-1251 (still common for
 * Ukrainian .txt files) are recognized and remembered for saving.
 */
export function decodePlainTextBytes(bytes: Uint8Array): DecodedPlainText {
  if (startsWith(bytes, [0xff, 0xfe, 0x00, 0x00]) || startsWith(bytes, [0x00, 0x00, 0xfe, 0xff])) {
    throw new Error('Кодування UTF-32 для текстових файлів поки не підтримується.');
  }
  if (startsWith(bytes, UTF8_BOM)) {
    return finish(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(3)), 'utf-8-bom');
  }
  if (startsWith(bytes, UTF16LE_BOM)) {
    return finish(new TextDecoder('utf-16le', { fatal: true }).decode(bytes.subarray(2)), 'utf-16le');
  }
  if (startsWith(bytes, UTF16BE_BOM)) {
    return finish(new TextDecoder('utf-16be', { fatal: true }).decode(bytes.subarray(2)), 'utf-16be');
  }

  const utf16WithoutBom = looksLikeUtf16WithoutBom(bytes);
  if (utf16WithoutBom) {
    const label = utf16WithoutBom.startsWith('utf-16le') ? 'utf-16le' : 'utf-16be';
    return finish(new TextDecoder(label, { fatal: true }).decode(bytes), utf16WithoutBom);
  }

  try {
    return finish(new TextDecoder('utf-8', { fatal: true }).decode(bytes), 'utf-8');
  } catch {
    return finish(new TextDecoder('windows-1251').decode(bytes), 'windows-1251');
  }
}

export async function decodePlainTextBlob(content: Blob): Promise<DecodedPlainText> {
  if (typeof content.arrayBuffer === 'function') {
    return decodePlainTextBytes(new Uint8Array(await content.arrayBuffer()));
  }
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('Не вдалося прочитати файл.'));
    reader.readAsArrayBuffer(content);
  });
  return decodePlainTextBytes(new Uint8Array(buffer));
}

let windows1251Encoder: Map<string, number> | null = null;

function encodeWindows1251(text: string): Uint8Array {
  if (!windows1251Encoder) {
    const decoder = new TextDecoder('windows-1251');
    windows1251Encoder = new Map();
    for (let byte = 0; byte < 256; byte += 1) {
      const char = decoder.decode(new Uint8Array([byte]));
      if (!windows1251Encoder.has(char)) windows1251Encoder.set(char, byte);
    }
  }
  const bytes = new Uint8Array(text.length);
  let offset = 0;
  for (const char of text) {
    const byte = windows1251Encoder.get(char);
    if (byte === undefined) {
      throw new Error(`Символ «${char}» не можна зберегти у кодуванні Windows-1251 цього файла.`);
    }
    bytes[offset] = byte;
    offset += 1;
  }
  return bytes.subarray(0, offset);
}

function encodeUtf16(text: string, littleEndian: boolean, bom: boolean): Uint8Array {
  const bytes = new Uint8Array(text.length * 2 + (bom ? 2 : 0));
  let offset = 0;
  if (bom) {
    bytes[offset++] = littleEndian ? 0xff : 0xfe;
    bytes[offset++] = littleEndian ? 0xfe : 0xff;
  }
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (littleEndian) {
      bytes[offset++] = code & 0xff;
      bytes[offset++] = code >> 8;
    } else {
      bytes[offset++] = code >> 8;
      bytes[offset++] = code & 0xff;
    }
  }
  return bytes;
}

/** Encodes edited LF-normalized text back to the file's original encoding and line endings. */
export function encodePlainText(
  text: string,
  encoding: PlainTextEncoding,
  lineEnding: PlainTextLineEnding,
): Blob {
  assertPlainText(text);
  const withLineEndings = lineEnding === 'crlf'
    ? text.replace(/\n/g, '\r\n')
    : lineEnding === 'cr'
      ? text.replace(/\n/g, '\r')
      : text;

  let bytes: Uint8Array;
  switch (encoding) {
    case 'utf-8':
      bytes = new TextEncoder().encode(withLineEndings);
      break;
    case 'utf-8-bom': {
      const encoded = new TextEncoder().encode(withLineEndings);
      bytes = new Uint8Array(encoded.length + UTF8_BOM.length);
      bytes.set(UTF8_BOM);
      bytes.set(encoded, UTF8_BOM.length);
      break;
    }
    case 'utf-16le':
      bytes = encodeUtf16(withLineEndings, true, true);
      break;
    case 'utf-16be':
      bytes = encodeUtf16(withLineEndings, false, true);
      break;
    case 'utf-16le-no-bom':
      bytes = encodeUtf16(withLineEndings, true, false);
      break;
    case 'utf-16be-no-bom':
      bytes = encodeUtf16(withLineEndings, false, false);
      break;
    case 'windows-1251':
      bytes = encodeWindows1251(withLineEndings);
      break;
  }
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'text/plain;charset=utf-8' });
}

export function plainTextEncodingLabel(encoding: PlainTextEncoding): string {
  switch (encoding) {
    case 'utf-8': return 'UTF-8';
    case 'utf-8-bom': return 'UTF-8 BOM';
    case 'utf-16le': return 'UTF-16 LE';
    case 'utf-16be': return 'UTF-16 BE';
    case 'utf-16le-no-bom': return 'UTF-16 LE';
    case 'utf-16be-no-bom': return 'UTF-16 BE';
    case 'windows-1251': return 'Windows-1251';
  }
}
