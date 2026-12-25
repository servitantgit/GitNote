export interface ZipEntryInput {
  path: string;
  data?: Blob | Uint8Array | string;
  modifiedAt?: number;
  compress?: boolean;
  directory?: boolean;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array, crc = 0): number {
  let c = ~crc;
  for (const byte of data) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

async function blobCrc(blob: Blob): Promise<number> {
  if (typeof blob.stream !== 'function') {
    if (typeof blob.arrayBuffer === 'function') return crc32(new Uint8Array(await blob.arrayBuffer()));
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error);
      reader.onload = () => resolve(crc32(new Uint8Array(reader.result as ArrayBuffer)));
      reader.readAsArrayBuffer(blob);
    });
  }
  const reader = blob.stream().getReader();
  let crc = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return crc;
    if (value) crc = crc32(value, crc);
  }
}

async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  for (const format of ['deflate-raw', 'gzip'] as const) {
    try {
      const stream = new Blob([bytes as BlobPart]).stream()
        .pipeThrough(new CompressionStream(format as CompressionFormat));
      const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
      if (format === 'deflate-raw') return compressed;
      // gzip = 10-byte header + raw deflate + CRC/size trailer (no optional
      // fields are emitted by CompressionStream in supported browsers).
      if (compressed.length < 18 || compressed[0] !== 0x1f || compressed[1] !== 0x8b || compressed[3] !== 0) {
        return null;
      }
      return compressed.slice(10, -8);
    } catch {
      // Try the next format, then stored.
    }
  }
  return null;
}

function dosDateTime(timestamp = Date.now()): { time: number; date: number } {
  const value = new Date(Math.max(timestamp, Date.UTC(1980, 0, 1)));
  return {
    time: (value.getHours() << 11) | (value.getMinutes() << 5) | (value.getSeconds() >> 1),
    date: ((Math.min(value.getFullYear(), 2107) - 1980) << 9)
      | ((value.getMonth() + 1) << 5) | value.getDate(),
  };
}

interface PreparedEntry {
  path: string;
  method: 0 | 8;
  crc: number;
  size: number;
  compressedSize: number;
  body: BlobPart;
  modifiedAt?: number;
  directory: boolean;
}

async function prepare(entry: ZipEntryInput): Promise<PreparedEntry> {
  const directory = Boolean(entry.directory);
  const path = directory && !entry.path.endsWith('/') ? `${entry.path}/` : entry.path;
  if (directory) {
    return { path, method: 0, crc: 0, size: 0, compressedSize: 0, body: new Uint8Array(), modifiedAt: entry.modifiedAt, directory };
  }
  const data = entry.data ?? new Uint8Array();
  if (data instanceof Blob) {
    return {
      path, method: 0, crc: await blobCrc(data), size: data.size,
      compressedSize: data.size, body: data, modifiedAt: entry.modifiedAt, directory,
    };
  }
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const crc = crc32(bytes);
  if (entry.compress && bytes.length >= 1024) {
    const compressed = await deflateRaw(bytes);
    if (compressed && compressed.length < bytes.length) {
      return {
        path, method: 8, crc, size: bytes.length, compressedSize: compressed.length,
        body: compressed as BlobPart, modifiedAt: entry.modifiedAt, directory,
      };
    }
  }
  return {
    path, method: 0, crc, size: bytes.length, compressedSize: bytes.length,
    body: bytes as BlobPart, modifiedAt: entry.modifiedAt, directory,
  };
}

/**
 * Small ZIP writer for local backup. Stored entries keep Blob bodies
 * zero-copy; only text-like entries are deflated, and only when smaller.
 * ZIP64 fields are emitted when sizes/offsets/count require them.
 */
export async function createZipBlob(
  entries: readonly ZipEntryInput[],
  options: { zip64Threshold?: number } = {},
): Promise<Blob> {
  const threshold = options.zip64Threshold ?? 0xffffffff;
  const prepared: PreparedEntry[] = [];
  for (const entry of entries) prepared.push(await prepare(entry));

  const encoder = new TextEncoder();
  const parts: BlobPart[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const entry of prepared) {
    const name = encoder.encode(entry.path);
    const utf8 = /[^\x20-\x7e]/.test(entry.path) ? 0x800 : 0;
    const { time, date } = dosDateTime(entry.modifiedAt);
    const bigSizes = entry.size >= threshold || entry.compressedSize >= threshold;
    const bigOffset = offset >= threshold;
    const localExtra = bigSizes ? 20 : 0;
    const local = new Uint8Array(30 + name.length + localExtra);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, bigSizes ? 45 : entry.method === 8 ? 20 : 10, true);
    localView.setUint16(6, utf8, true);
    localView.setUint16(8, entry.method, true);
    localView.setUint16(10, time, true);
    localView.setUint16(12, date, true);
    localView.setUint32(14, entry.crc, true);
    localView.setUint32(18, bigSizes ? 0xffffffff : entry.compressedSize, true);
    localView.setUint32(22, bigSizes ? 0xffffffff : entry.size, true);
    localView.setUint16(26, name.length, true);
    localView.setUint16(28, localExtra, true);
    local.set(name, 30);
    if (bigSizes) {
      const x = 30 + name.length;
      localView.setUint16(x, 0x0001, true);
      localView.setUint16(x + 2, 16, true);
      localView.setBigUint64(x + 4, BigInt(entry.size), true);
      localView.setBigUint64(x + 12, BigInt(entry.compressedSize), true);
    }

    const centralExtraData = (bigSizes ? 16 : 0) + (bigOffset ? 8 : 0);
    const directory = new Uint8Array(46 + name.length + (centralExtraData ? 4 + centralExtraData : 0));
    const view = new DataView(directory.buffer);
    view.setUint32(0, 0x02014b50, true);
    view.setUint16(4, centralExtraData ? 45 : 20, true);
    view.setUint16(6, bigSizes || bigOffset ? 45 : entry.method === 8 ? 20 : 10, true);
    view.setUint16(8, utf8, true);
    view.setUint16(10, entry.method, true);
    view.setUint16(12, time, true);
    view.setUint16(14, date, true);
    view.setUint32(16, entry.crc, true);
    view.setUint32(20, bigSizes ? 0xffffffff : entry.compressedSize, true);
    view.setUint32(24, bigSizes ? 0xffffffff : entry.size, true);
    view.setUint16(28, name.length, true);
    view.setUint16(30, centralExtraData ? 4 + centralExtraData : 0, true);
    view.setUint32(38, (entry.directory ? 0o40755 : 0o100644) << 16, true);
    if (entry.directory) view.setUint8(38, 0x10);
    view.setUint32(42, bigOffset ? 0xffffffff : offset, true);
    directory.set(name, 46);
    if (centralExtraData) {
      let x = 46 + name.length;
      view.setUint16(x, 0x0001, true);
      view.setUint16(x + 2, centralExtraData, true);
      x += 4;
      if (bigSizes) {
        view.setBigUint64(x, BigInt(entry.size), true);
        view.setBigUint64(x + 8, BigInt(entry.compressedSize), true);
        x += 16;
      }
      if (bigOffset) view.setBigUint64(x, BigInt(offset), true);
    }

    parts.push(local, entry.body);
    central.push(directory);
    offset += local.length + entry.compressedSize;
  }

  const centralSize = central.reduce((sum, item) => sum + item.length, 0);
  const count = prepared.length;
  const many = count >= 0xffff;
  const zip64 = many || centralSize >= threshold || offset >= threshold;
  const tail: BlobPart[] = [];
  if (zip64) {
    const record = new Uint8Array(76);
    const view = new DataView(record.buffer);
    view.setUint32(0, 0x06064b50, true);
    view.setBigUint64(4, 44n, true);
    view.setUint16(12, 45, true);
    view.setUint16(14, 45, true);
    view.setBigUint64(24, BigInt(count), true);
    view.setBigUint64(32, BigInt(count), true);
    view.setBigUint64(40, BigInt(centralSize), true);
    view.setBigUint64(48, BigInt(offset), true);
    view.setUint32(56, 0x07064b50, true);
    view.setBigUint64(64, BigInt(offset + centralSize), true);
    view.setUint32(72, 1, true);
    tail.push(record);
  }
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, many ? 0xffff : count, true);
  endView.setUint16(10, many ? 0xffff : count, true);
  endView.setUint32(12, centralSize >= threshold ? 0xffffffff : centralSize, true);
  endView.setUint32(16, offset >= threshold ? 0xffffffff : offset, true);

  return new Blob([...parts, ...(central as BlobPart[]), ...tail, end], { type: 'application/zip' });
}
