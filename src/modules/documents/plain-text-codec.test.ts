import { describe, expect, it } from 'vitest';
import { decodePlainTextBytes, encodePlainText } from './plain-text-codec';

async function bytesOf(blob: Blob): Promise<number[]> {
  return [...new Uint8Array(await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  }))];
}

describe('plain text codec', () => {
  it('reads UTF-8 and preserves CRLF line endings on save', async () => {
    const decoded = decodePlainTextBytes(new TextEncoder().encode('перший\r\nдругий\r\n'));
    expect(decoded).toMatchObject({ text: 'перший\nдругий\n', encoding: 'utf-8', lineEnding: 'crlf' });

    const saved = encodePlainText('перший\nзмінений\n', decoded.encoding, decoded.lineEnding);
    expect(new TextDecoder().decode(new Uint8Array(await bytesOf(saved)))).toBe('перший\r\nзмінений\r\n');
  });

  it('preserves a UTF-8 BOM instead of dropping it', async () => {
    const original = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('текст')]);
    const decoded = decodePlainTextBytes(original);
    expect(decoded).toMatchObject({ text: 'текст', encoding: 'utf-8-bom' });
    expect(await bytesOf(encodePlainText('текст!', decoded.encoding, decoded.lineEnding)))
      .toEqual([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('текст!')]);
  });

  it('reads and writes back UTF-16LE with BOM (Windows Notepad default)', async () => {
    const text = 'Привіт\nсвіт';
    const original = encodePlainText(text, 'utf-16le', 'lf');
    const decoded = decodePlainTextBytes(new Uint8Array(await bytesOf(original)));
    expect(decoded).toMatchObject({ text, encoding: 'utf-16le' });

    const saved = encodePlainText('Привіт\nGitHub', decoded.encoding, decoded.lineEnding);
    expect(decodePlainTextBytes(new Uint8Array(await bytesOf(saved))).text).toBe('Привіт\nGitHub');
    expect((await bytesOf(saved)).slice(0, 2)).toEqual([0xff, 0xfe]);
  });

  it('reads legacy Windows-1251 Ukrainian text and saves it in the same encoding', async () => {
    // «Привіт» in Windows-1251.
    const original = new Uint8Array([0xcf, 0xf0, 0xe8, 0xe2, 0xb3, 0xf2]);
    const decoded = decodePlainTextBytes(original);
    expect(decoded).toMatchObject({ text: 'Привіт', encoding: 'windows-1251' });
    expect(await bytesOf(encodePlainText('Привіт!', decoded.encoding, decoded.lineEnding)))
      .toEqual([...original, 0x21]);
  });

  it('refuses to save a character Windows-1251 cannot represent instead of corrupting it', () => {
    expect(() => encodePlainText('emoji 😀', 'windows-1251', 'lf')).toThrow(/Windows-1251/);
  });

  it('rejects binary bytes hiding behind a .txt extension', () => {
    expect(() => decodePlainTextBytes(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00])))
      .toThrow(/бінарні дані/);
  });
});
