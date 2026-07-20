// Generates the plugin's generic usage-gauge artwork.
// SVG files are written directly; PNG files use a dependency-free encoder so
// contributors can regenerate assets with Node.js 20 or newer.
//
// Run with: node scripts/gen-icons.mjs

import { mkdir, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { deflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pluginRoot = resolve(here, "..", "com.wegastudios.codex-usage.sdPlugin");
const imageRoot = resolve(pluginRoot, "imgs");

const COLORS = {
  background: [0x08, 0x11, 0x16, 0xff],
  teal: [0x20, 0xb7, 0xa5, 0xff],
  light: [0xea, 0xea, 0xea, 0xff],
};

const actionSvg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="none">
  <path d="M4.2 14.8a7 7 0 1 1 11.6 0" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
  <path d="m10 10 3.8-2.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
  <circle cx="10" cy="10" r="1.2" fill="currentColor"/>
</svg>
`;

const categorySvg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" fill="none">
  <path d="M5.8 21A11 11 0 1 1 22.2 21" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
  <path d="m14 14 5-3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
  <circle cx="14" cy="14" r="1.8" fill="currentColor"/>
</svg>
`;

const encoderSvg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 50 50" fill="none">
  <path d="M10 36a18 18 0 1 1 30 0" stroke="white" stroke-width="3" stroke-linecap="round"/>
  <path d="m25 25 9-6" stroke="white" stroke-width="3" stroke-linecap="round"/>
  <circle cx="25" cy="25" r="3" fill="white"/>
</svg>
`;

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let value = n;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) !== 0 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[n] = value >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  const checksum = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  checksum.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, checksum]);
}

function encodePng(width, height, pixels) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;

  const stride = width * 4;
  const scanlines = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    scanlines[y * (stride + 1)] = 0;
    pixels.copy(scanlines, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  return Buffer.concat([
    signature,
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(scanlines)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function blendPixel(pixels, width, x, y, foreground, alpha) {
  if (alpha <= 0) return;
  const offset = (y * width + x) * 4;
  for (let channel = 0; channel < 3; channel += 1) {
    pixels[offset + channel] = Math.round(
      pixels[offset + channel] * (1 - alpha) + foreground[channel] * alpha,
    );
  }
}

function paintSupersampled(pixels, width, height, foreground, contains) {
  const samples = 4;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let hits = 0;
      for (let sampleY = 0; sampleY < samples; sampleY += 1) {
        for (let sampleX = 0; sampleX < samples; sampleX += 1) {
          const px = x + (sampleX + 0.5) / samples;
          const py = y + (sampleY + 0.5) / samples;
          if (contains(px, py)) hits += 1;
        }
      }
      blendPixel(pixels, width, x, y, foreground, hits / (samples * samples));
    }
  }
}

function makeGaugeIcon(size, compact = false) {
  const pixels = Buffer.alloc(size * size * 4);
  for (let pixel = 0; pixel < size * size; pixel += 1) {
    COLORS.background.forEach((value, channel) => { pixels[pixel * 4 + channel] = value; });
  }

  const centerX = size / 2;
  const centerY = size * (compact ? 0.52 : 0.55);
  const outerRadius = size * (compact ? 0.34 : 0.35);
  const innerRadius = outerRadius - size * 0.055;
  const gap = Math.PI * 0.22;

  paintSupersampled(pixels, size, size, COLORS.teal, (x, y) => {
    const dx = x - centerX;
    const dy = y - centerY;
    const radiusSquared = dx * dx + dy * dy;
    const angle = Math.atan2(dy, dx);
    return radiusSquared <= outerRadius ** 2
      && radiusSquared >= innerRadius ** 2
      && angle < Math.PI - gap
      && angle > gap - Math.PI;
  });

  const needleAngle = -0.62;
  const needleLength = outerRadius * 0.72;
  const tipX = centerX + Math.cos(needleAngle) * needleLength;
  const tipY = centerY + Math.sin(needleAngle) * needleLength;
  const needleWidth = size * 0.018;

  paintSupersampled(pixels, size, size, COLORS.light, (x, y) => {
    const vx = tipX - centerX;
    const vy = tipY - centerY;
    const wx = x - centerX;
    const wy = y - centerY;
    const projection = Math.max(0, Math.min(1, (wx * vx + wy * vy) / (vx * vx + vy * vy)));
    const closestX = centerX + projection * vx;
    const closestY = centerY + projection * vy;
    return (x - closestX) ** 2 + (y - closestY) ** 2 <= needleWidth ** 2;
  });

  const hubRadius = size * 0.035;
  paintSupersampled(pixels, size, size, COLORS.light, (x, y) =>
    (x - centerX) ** 2 + (y - centerY) ** 2 <= hubRadius ** 2,
  );

  return encodePng(size, size, pixels);
}

async function writeAsset(relativePath, contents) {
  const outputPath = resolve(imageRoot, relativePath);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, contents);
  console.log(`wrote ${relativePath}`);
}

await writeAsset("actions/tracker/icon.svg", actionSvg);
await writeAsset("actions/tracker/encoder.svg", encoderSvg);
await writeAsset("plugin/category-icon.svg", categorySvg);
await writeAsset("plugin/marketplace.png", makeGaugeIcon(256));
await writeAsset("plugin/marketplace@2x.png", makeGaugeIcon(512));
await writeAsset("actions/tracker/key.png", makeGaugeIcon(72, true));
await writeAsset("actions/tracker/key@2x.png", makeGaugeIcon(144, true));

try {
  await unlink(resolve(imageRoot, "actions/tracker/key.svg"));
  console.log("removed stale actions/tracker/key.svg");
} catch (error) {
  if (error?.code !== "ENOENT") throw error;
}

console.log("Icons regenerated. Run: npm run validate");
