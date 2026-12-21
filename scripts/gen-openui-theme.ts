#!/usr/bin/env bun
/**
 * Genera il ponte tipografico verso `@openuidev/react-ui`.
 *
 * I componenti di OpenUI leggono `--openui-text-*`, che sono **shorthand `font`
 * complete**: `400 14px/1.5 "Inter", sans-serif`. Il font è quindi incorporato in
 * ogni variabile, e sovrascrivere solo `--openui-font-body` non cambierebbe niente:
 * i widget resterebbero in Inter → fallback `sans-serif` (Arial su Windows), mentre
 * il resto dell'app usa lo stack di sistema.
 *
 * Questo script legge il CSS del pacchetto installato e riscrive ogni shorthand con
 * la famiglia del ruolo — `var(--font-serif)` per heading, `var(--font-sans)` per body e
 * label, `var(--font-mono)` per code e numbers — normalizzando il peso medio 560 → 500
 * (la scala di DESIGN.md usa 400/500/600; il 560 esiste come valore di un variable font
 * che qui non abbiamo).
 *
 * Output: `web/src/core/theme/openui-bridge.css`, committato. Rigenerare dopo ogni
 * aggiornamento di `@openuidev/react-ui`:
 *
 *   bun run scripts/gen-openui-theme.ts
 */
import fs from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const OUT = path.join(REPO_ROOT, "web", "src", "core", "theme", "openui-bridge.css");

function findPackageCss(): string {
  const candidates = [
    "web/node_modules/@openuidev/react-ui/dist/styles/index.css",
    "node_modules/@openuidev/react-ui/dist/styles/index.css",
  ];
  for (const rel of candidates) {
    const abs = path.join(REPO_ROOT, rel);
    if (fs.existsSync(abs)) return abs;
  }
  // bun installs into .bun/<pkg>+<hash>/node_modules/... — cerca lì dentro.
  const bunDir = path.join(REPO_ROOT, "node_modules", ".bun");
  if (fs.existsSync(bunDir)) {
    for (const entry of fs.readdirSync(bunDir)) {
      if (!entry.startsWith("@openuidev+react-ui@")) continue;
      const abs = path.join(
        bunDir,
        entry,
        "node_modules",
        "@openuidev",
        "react-ui",
        "dist",
        "styles",
        "index.css",
      );
      if (fs.existsSync(abs)) return abs;
    }
  }
  throw new Error(
    "CSS di @openuidev/react-ui non trovato: installa il pacchetto prima di generare il ponte.",
  );
}

const cssPath = findPackageCss();
const css = fs.readFileSync(cssPath, "utf8");

/** `--openui-text-body-sm: 400 14px/1.5 "Inter", sans-serif` → normalizzato. */
const COMPOSITE = /(--openui-text-[a-z0-9-]+)\s*:\s*([^;}]+)/g;

const seen = new Map<string, string>();
for (const match of css.matchAll(COMPOSITE)) {
  const [, name, raw] = match;
  const value = raw.trim();
  // Solo shorthand `font`: peso, dimensione/line-height, famiglia.
  if (!/^\d{3}\s/.test(value)) continue;
  if (seen.has(name!)) continue;
  seen.set(name!, value);
}

/**
 * Rampa di OpenUI → rampa di DESIGN.md.
 *
 * Loro hanno 10/12/14/16/18/20/24/28/32/36; noi 11/12/14/16/20. Non è una differenza
 * cosmetica: dentro un widget un titolo era 24px mentre nell app è 16px, e la gerarchia
 * dei widget non corrispondeva a quella del prodotto. Qui le taglie collassano sulla
 * nostra scala; l ordine resta monotono, quindi le gerarchie interne non si rompono.
 */
const SIZE_MAP: Record<string, string> = {
  "36": "20",
  "32": "20",
  "28": "20",
  "24": "16",
  "20": "20",
  "18": "16",
  "16": "14",
  "14": "14",
  "12": "12",
  "10": "11",
};

/**
 * L'interlinea è **del ruolo**, non della shorthand: la libreria porta 1.1/1.25/1.5 a caso,
 * noi abbiamo una sola interlinea per taglia (`tokens.css`). La mappa segue la taglia finale.
 */
const LH_MAP: Record<string, string> = {
  "20": "1.25",
  "16": "1.35",
  "14": "1.6",
  "12": "1.45",
  "11": "1.3",
};

/** Pesi: la scala del prodotto si ferma a **600** (solo i titoli). 700/800 non aggiungono gerarchia. */
const WEIGHT_MAP: Record<string, string> = {
  "560": "500",
  "600": "600",
  "700": "600",
  "800": "600",
};

/**
 * Famiglia per ruolo (D1, D2): heading → serif (titolo), body e label → sans (UI/meta),
 * code e numbers → mono (solo dati strutturati). Il pacchetto non ha un gruppo `caption`:
 * i caption sono `label` (sans/meta) e i numeri `numbers` (mono/data).
 */
const HEADING_ROLE: Record<string, { size: string; lh: string }> = {
  xl: { size: "19", lh: "1.3" },
  lg: { size: "19", lh: "1.3" },
  md: { size: "17", lh: "1.25" },
  sm: { size: "17", lh: "1.25" },
  xs: { size: "17", lh: "1.25" },
};

function familyFor(name: string): string {
  if (name.includes("-code-") || name.includes("-numbers-")) return "var(--font-mono)";
  if (name.includes("-heading-")) return "var(--font-serif)";
  return "var(--font-sans)";
}

function normalize(name: string, value: string): string {
  const family = familyFor(name);
  const headingKey = /-heading-(xl|lg|md|sm|xs)$/.exec(name)?.[1];
  const heading = headingKey ? HEADING_ROLE[headingKey] : undefined;
  return value
    .replace(/\s*"?Inter"?\s*,\s*sans-serif\s*$/, ` ${family}`)
    .replace(/\s*"SFMono-Regular"\s*,\s*Menlo\s*,\s*monospace\s*$/, ` ${family}`)
    .replace(/^(\d{3})\s/, (_m, w) => `${WEIGHT_MAP[w] ?? w} `)
    // `400 24px/1.1 …` → taglia **e** interlinea del ruolo
    .replace(/(\s)(\d+)px\/[0-9.]+/, (_m, sp, size) => {
      const finale = heading?.size ?? SIZE_MAP[size] ?? size;
      const lh = heading?.lh ?? LH_MAP[finale] ?? "1.5";
      return `${sp}${finale}px/${lh}`;
    });
}

const lines = [...seen.entries()]
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([name, value]) => `  ${name}: ${normalize(name, value)};`);

if (lines.length === 0) {
  throw new Error("Nessuna shorthand `--openui-text-*` trovata: il formato del pacchetto è cambiato.");
}

const header = `/*
 * GENERATO — non modificare a mano.
 *
 * Ponte tipografico fra \`@openuidev/react-ui\` e il sistema di FuegoLAB:
 * sostituisce la famiglia incorporata nelle shorthand \`--openui-text-*\`
 * con \`var(--font-serif)\` (heading), \`var(--font-sans)\` (body/label),
 * \`var(--font-mono)\` (code/numbers) e normalizza il peso 560 → 500.
 *
 * Sorgente: ${path.relative(REPO_ROOT, cssPath).replace(/\\\\/g, "/")}
 * Rigenera con: bun run scripts/gen-openui-theme.ts
 *
 * Specificità: \`:root [data-openui-theme]\` (0,2,0) batte sia il CSS statico del
 * pacchetto \`[data-openui-theme=light]\` sia lo <style> iniettato a runtime dal
 * loro ThemeProvider \`[data-openui-theme="<id>"]\` (entrambi 0,1,0).
 */

:root [data-openui-theme] {
`;

fs.writeFileSync(OUT, `${header}${lines.join("\n")}\n}\n`);
console.log(`ok ${path.relative(REPO_ROOT, OUT)} — ${lines.length} shorthand tipografiche`);
