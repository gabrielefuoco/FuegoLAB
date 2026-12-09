import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  out.set(Buffer.from(type, "ascii"), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

function encodePngRgba(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const stride = width * 4 + 1;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * stride + 1);
  }
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width, false);
  v.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const sig = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunks = [
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    pngChunk("IEND", new Uint8Array(0)),
  ];
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const res = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    res.set(c, off);
    off += c.length;
  }
  return res;
}

function inRoundedRect(nx: number, ny: number, hw: number, hh: number, r: number): boolean {
  const ax = Math.abs(nx) - (hw - r);
  const ay = Math.abs(ny) - (hh - r);
  return Math.hypot(Math.max(ax, 0), Math.max(ay, 0)) + Math.min(Math.max(ax, ay), 0) <= r;
}

function renderIcon(size: number, maskable: boolean): Uint8Array {
  const rgba = new Uint8Array(size * size * 4);
  const scale = maskable ? 0.62 : 0.78;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = ((x + 0.5) / size - 0.5) * (2 / scale);
      const ny = ((y + 0.5) / size - 0.5) * (2 / scale);
      // Fumetto arrotondato (chat) + coda in basso a sinistra
      const inBubble = inRoundedRect(nx, ny + 0.05, 0.72, 0.62, 0.22);
      const inTail = nx >= -0.62 && nx <= -0.22 && ny >= 0.52 && ny <= 0.85 && ny - 0.52 <= (-nx - 0.22) * 0.9;
      // Libro aperto al centro ritagliato nello sfondo
      const inLeftPage = nx >= -0.44 && nx <= -0.04 && Math.abs(ny + 0.04 - nx * 0.14) <= 0.28;
      const inRightPage = nx >= 0.04 && nx <= 0.44 && Math.abs(ny + 0.04 + nx * 0.14) <= 0.28;
      const isAccent = (inBubble || inTail) && !inLeftPage && !inRightPage;
      const idx = (y * size + x) * 4;
      rgba[idx] = isAccent ? 34 : 9;
      rgba[idx + 1] = isAccent ? 197 : 9;
      rgba[idx + 2] = isAccent ? 94 : 11;
      rgba[idx + 3] = 255;
    }
  }
  return encodePngRgba(size, size, rgba);
}

const outDir = path.resolve(import.meta.dir, "..", "public", "icons");
fs.mkdirSync(outDir, { recursive: true });

const targets = [
  { name: "icon-192.png", size: 192, maskable: false },
  { name: "icon-512.png", size: 512, maskable: false },
  { name: "icon-512-maskable.png", size: 512, maskable: true },
  { name: "apple-touch-icon.png", size: 180, maskable: false },
];

for (const t of targets) {
  const filePath = path.join(outDir, t.name);
  fs.writeFileSync(filePath, renderIcon(t.size, t.maskable));
  console.log(`[gen-icons] scritto ${t.name} (${t.size}x${t.size})`);
}
