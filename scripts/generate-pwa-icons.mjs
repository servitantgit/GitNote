// Generates PWA PNG icons and the link-preview image at build/dev time so no
// binary assets live in git.
// Design: dark rounded square, notebook lines, teal git-branch accent.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(width, height, pixelAt) {
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = pixelAt(x, y);
      const offset = rowStart + 1 + x * 4;
      raw[offset] = r; raw[offset + 1] = g; raw[offset + 2] = b; raw[offset + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const DARK = [24, 32, 44, 255];
const LIGHT = [247, 248, 250, 255];
const TEAL = [94, 234, 212, 255];
const CLEAR = [0, 0, 0, 0];

function inRoundedRect(x, y, x0, y0, x1, y1, radius) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + radius), x1 - radius);
  const cy = Math.min(Math.max(y, y0 + radius), y1 - radius);
  return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2 || (x >= x0 + radius && x <= x1 - radius) || (y >= y0 + radius && y <= y1 - radius);
}

function pixel(maskable) {
  return (x, y) => {
    const pad = maskable ? 0 : 0.04;
    if (!inRoundedRect(x, y, pad, pad, 1 - pad, 1 - pad, 0.22)) return CLEAR;
    for (let i = 0; i < 3; i += 1) {
      const lineY = 0.30 + i * 0.14;
      const width = i === 2 ? 0.30 : 0.44;
      if (inRoundedRect(x, y, 0.28, lineY, 0.28 + width, lineY + 0.055, 0.027)) return LIGHT;
    }
    const distTeal = Math.hypot(x - 0.70, y - 0.68);
    if (distTeal <= 0.075) return TEAL;
    const distLight = Math.hypot(x - 0.34, y - 0.78);
    if (distLight <= 0.075) return LIGHT;
    // branch line between the dots
    const t = Math.min(1, Math.max(0, ((x - 0.34) * 0.36 + (y - 0.78) * -0.10) / (0.36 ** 2 + 0.10 ** 2)));
    const lineDist = Math.hypot(x - (0.34 + t * 0.36), y - (0.78 - t * 0.10));
    if (lineDist <= 0.018) return TEAL;
    return DARK;
  };
}

function openGraphPixel(x, y) {
  const iconSize = 520;
  const iconX = (1200 - iconSize) / 2;
  const iconY = (630 - iconSize) / 2;
  if (x >= iconX && x < iconX + iconSize && y >= iconY && y < iconY + iconSize) {
    const color = pixel(false)((x - iconX) / iconSize, (y - iconY) / iconSize);
    if (color !== CLEAR) return color;
  }
  if (y >= 618) return TEAL;
  return DARK;
}

mkdirSync(new URL('../public/icons/', import.meta.url), { recursive: true });
const targets = [
  ['icon-192.png', 192, false],
  ['icon-512.png', 512, false],
  ['icon-maskable-512.png', 512, true],
  ['apple-touch-icon.png', 180, false],
];
for (const [name, size, maskable] of targets) {
  const iconPixel = pixel(maskable);
  writeFileSync(
    new URL(`../public/icons/${name}`, import.meta.url),
    encodePng(size, size, (x, y) => iconPixel(x / size, y / size)),
  );
}
writeFileSync(
  new URL('../public/og-image.png', import.meta.url),
  encodePng(1200, 630, openGraphPixel),
);
