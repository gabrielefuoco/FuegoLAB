#!/usr/bin/env bun
/**
 * FuegoLAB — importa il logo e rigenera le icone PWA.
 *
 * Uso:
 *   bun web/scripts/import-logo.ts                       # master di default
 *   bun web/scripts/import-logo.ts <master.png>          # master esplicito
 *   bun web/scripts/import-logo.ts --source <logo4096.png>   # rigenera anche il master
 *
 * Il master è `docs/brand/logo-fuegolab-1024.png`; il 4096² originale non entra nel repo.
 * Vedi `docs/brand/README.md`.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "..", "..");
const DEFAULT_MASTER = path.join(ROOT, "docs", "brand", "logo-fuegolab-1024.png");
const OUT_DIR = path.join(ROOT, "web", "public", "icons");
const MASTER_SIZE = 1024;

/** Rosso dominante del logo e fondo del tema chiaro (`--bg-canvas` in tokens.css). */
const BRAND_RED = "0xf02030";
const LIGHT_CANVAS = "0xf6f3ec";

function ffmpeg(args: string[]): void {
  let proc: ReturnType<typeof Bun.spawnSync>;
  try {
    proc = Bun.spawnSync(["ffmpeg", "-hide_banner", "-v", "error", "-y", ...args], {
      stdout: "inherit",
      stderr: "inherit",
    });
  } catch {
    throw new Error("ffmpeg non trovato nel PATH: serve per generare le icone (vedi docs/brand/README.md)");
  }
  if (proc.exitCode !== 0) throw new Error(`ffmpeg fallito (exit ${proc.exitCode})`);
}

/**
 * Riduce il PNG sorgente (4096², 10 MB) al master 1024².
 *
 * Il master resta RGBA ma con tavolozza a 256 colori: un RGBA pieno a 1024² pesa ~880 KB,
 * la versione quantizzata ~500 KB e a occhio è indistinguibile. L'alpha viene riapplicato
 * dall'originale, così il bordo del badge resta morbido (la tavolozza di PNG avrebbe solo
 * trasparenza piena).
 */
function buildMaster(source: string, master: string): void {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fuegolab-logo-"));
  const flat = path.join(tmp, "flat.png");
  const s = MASTER_SIZE;
  try {
    // 1. Riduzione su fondo bianco (il badge ha l'anello esterno bianco: niente aloni).
    ffmpeg([
      "-f", "lavfi", "-i", `color=c=0xffffff:s=${s}x${s}`,
      "-i", source,
      "-filter_complex",
      `[1:v]scale=${s}:${s}:flags=lanczos,setsar=1[b];` +
        `[0:v][b]overlay=0:0:format=auto:shortest=1,` +
        `split[q][p];[q]palettegen=stats_mode=full:max_colors=256[pal];[p][pal]paletteuse=dither=sierra2_4a`,
      "-frames:v", "1", flat,
    ]);
    // 2. Riapplica l'alpha dell'originale ridotto (bordo antialiasato conservato).
    ffmpeg([
      "-i", source, "-i", flat,
      "-filter_complex",
      `[0:v]scale=${s}:${s}:flags=lanczos,format=rgba,alphaextract[a];[1:v][a]alphamerge,format=rgba`,
      "-frames:v", "1", "-pred", "none", master,
    ]);
    console.log(`[import-logo] master  ${path.relative(ROOT, master)}  (${fileSize(master)})`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * Riquadro del badge: il logo ha un margine trasparente attorno al cerchio, quindi il bbox
 * dei pixel opachi non è il bordo dell'immagine. Lo si misura sull'alpha, scartando righe e
 * colonne con pochi pixel (il PNG sorgente ha un pixel spurio nell'angolo in basso a sinistra).
 */
function badgeBox(master: string): { size: number; x: number; y: number } {
  const proc = Bun.spawnSync(
    ["ffmpeg", "-v", "error", "-i", master, "-f", "rawvideo", "-pix_fmt", "rgba", "-"],
    { stdout: "pipe", stderr: "inherit" },
  );
  if (proc.exitCode !== 0) throw new Error("ffmpeg non è riuscito a leggere il master");
  const rgba = new Uint8Array(proc.stdout);
  const s = Math.round(Math.sqrt(rgba.length / 4));
  if (s * s * 4 !== rgba.length) throw new Error("il master deve essere un PNG quadrato");

  const MIN_COUNT = 4; // pixel opachi minimi perché una riga/colonna conti come bordo
  const cols = new Uint32Array(s);
  const rows = new Uint32Array(s);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      if (rgba[(y * s + x) * 4 + 3] >= 128) {
        cols[x]++;
        rows[y]++;
      }
    }
  }
  const first = (counts: Uint32Array) => counts.findIndex((c) => c >= MIN_COUNT);
  const last = (counts: Uint32Array) => counts.length - 1 - [...counts].reverse().findIndex((c) => c >= MIN_COUNT);
  const minX = first(cols);
  const maxX = last(cols);
  const minY = first(rows);
  const maxY = last(rows);
  if (minX < 0 || minY < 0) throw new Error("il master è completamente trasparente");

  const size = Math.min(s, Math.max(maxX - minX + 1, maxY - minY + 1));
  const cx = (minX + maxX + 1) / 2;
  const cy = (minY + maxY + 1) / 2;
  const clamp = (v: number) => Math.max(0, Math.min(s - size, Math.round(v)));
  return { size, x: clamp(cx - size / 2), y: clamp(cy - size / 2) };
}

interface Target {
  name: string;
  size: number;
  /** Frazione del riquadro occupata dal badge. */
  fill: number;
  /** Fondo opaco; assente = sfondo trasparente. */
  background?: string;
}

const TARGETS: Target[] = [
  { name: "icon-192.png", size: 192, fill: 1 },
  { name: "icon-512.png", size: 512, fill: 1 },
  { name: "icon-512-maskable.png", size: 512, fill: 0.8, background: BRAND_RED },
  { name: "apple-touch-icon.png", size: 180, fill: 0.9, background: LIGHT_CANVAS },
  { name: "icon-32.png", size: 32, fill: 1 },
];

function renderIcon(master: string, target: Target): void {
  const box = badgeBox(master);
  const badge = Math.round(target.size * target.fill);
  const crop = `crop=${box.size}:${box.size}:${box.x}:${box.y},scale=${badge}:${badge}:flags=lanczos`;
  const canvas = `color=c=${target.background ?? "0xffffff"}:s=${target.size}x${target.size}:d=1:r=1`;
  const out = path.join(OUT_DIR, target.name);

  // `quantize` riporta l'illustrazione a 256 colori: un RGBA pieno costa 2-4x di più e a
  // queste dimensioni la differenza non si vede (il master è già quantizzato e retinato).
  // Sui fondi opachi si esporta direttamente a tavolozza (pal8); con la trasparenza serve
  // l'alpha vero, altrimenti il bordo del badge viene scalettato.
  const quantize =
    ",format=rgb24,split[q][p];[q]palettegen=stats_mode=full:max_colors=256[pal];" +
    "[p][pal]paletteuse=dither=none";
  const graph = target.background
    ? `[0:v]${crop},format=rgba[b];${canvas}[bg];` +
      `[bg][b]overlay=(W-w)/2:(H-h)/2:format=auto:shortest=1${quantize}`
    : `[0:v]${crop},format=rgba,split=2[img][alpha];${canvas}[wh];` +
      `[wh][img]overlay=(W-w)/2:(H-h)/2:format=auto:shortest=1${quantize},format=rgb24[quant];` +
      `[alpha]alphaextract,format=gray[al];[quant][al]alphamerge,format=rgba`;

  ffmpeg(["-i", master, "-filter_complex", graph, "-frames:v", "1", out]);
  console.log(
    `[import-logo] ${target.name}  ${target.size}x${target.size}  ${fileSize(out)}` +
      (target.background ? `  fondo #${target.background.slice(2)}` : "  trasparente") +
      `  badge ${Math.round(target.fill * 100)}%`,
  );
}

function fileSize(file: string): string {
  return `${Math.round(fs.statSync(file).size / 1024)} KB`;
}

function main(argv: string[]): void {
  const sourceFlag = argv.indexOf("--source");
  const source = sourceFlag >= 0 ? path.resolve(argv[sourceFlag + 1] ?? "") : undefined;
  if (sourceFlag >= 0 && !argv[sourceFlag + 1]) throw new Error("--source richiede un percorso");
  const positional = argv.filter((a, i) => !a.startsWith("--") && i !== sourceFlag + 1);
  const master = path.resolve(positional[0] ?? DEFAULT_MASTER);

  if (source) {
    if (!fs.existsSync(source)) throw new Error(`logo sorgente non trovato: ${source}`);
    fs.mkdirSync(path.dirname(master), { recursive: true });
    buildMaster(source, master);
  } else if (!fs.existsSync(master)) {
    throw new Error(
      `master non trovato: ${master}\n` +
        `Rigeneralo dal logo originale: bun web/scripts/import-logo.ts --source <logo.png>`,
    );
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const target of TARGETS) renderIcon(master, target);
  console.log(`[import-logo] ${TARGETS.length} icone scritte in ${path.relative(ROOT, OUT_DIR)}/`);
}

main(Bun.argv.slice(2));
