import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Controlli statici dell'identità editoriale (D2, D6, D10, T06).
 *
 * Le regole che un test di rendering non può vedere — perché sono **scritte** nei sorgenti, non
 * calcolate a runtime — si difendono leggendo i sorgenti. Un valore arbitrario che scavalca la
 * scala (`text-[15px]`), un raggio inventato (`rounded-[22px]`) o un token letto con la sintassi
 * arbitraria (`bg-[var(--bg-canvas)]`) sono regressioni silenziose: compilano, si vedono, e
 * nessuno se ne accorge finché qualcuno non le guarda a schermo.
 *
 * Sono **vietati** in `web/src/**\/*.tsx` e `plugins/*\/web/**\/*.tsx`:
 * - `text-[<numero>px]` (taglia fuori dalla scala chiusa di 9 ruoli);
 * - `rounded-[<numero>px]` (raggio fuori da 2/4/5/8);
 * - `bg-[var(--…)]` e `text-[var(--…)]` (esistono le utility registrate in `@theme inline`).
 *
 * Ammessi: i raggi direzionali (`rounded-t-[…]`, anti-pattern #1 di DESIGN.md) e i file di test.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..", "..", "..", "..", "..");

const VIETATI: Array<{ nome: string; regex: RegExp }> = [
  { nome: "text-[Npx]", regex: /\btext-\[\d+(?:\.\d+)?px\]/g },
  // I raggi direzionali (`rounded-t-[…]`) non combaciano: `rounded-\[` vuole `[` subito dopo.
  { nome: "rounded-[Npx]", regex: /\brounded-\[(?:\d+(?:\.\d+)?px)\]/g },
  { nome: "bg-[var(--…)]", regex: /\bbg-\[var\(--[^\]\s]+\)\]/g },
  { nome: "text-[var(--…)]", regex: /\btext-\[var\(--[^\]\s]+\)\]/g },
];

function walk(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "__tests__") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile() && entry.name.endsWith(".tsx") && !entry.name.includes(".test.")) {
      out.push(full);
    }
  }
  return out;
}

function sorgentiDaControllare(): string[] {
  const files: string[] = [];
  walk(path.join(REPO, "web", "src"), files);
  const plugins = path.join(REPO, "plugins");
  if (fs.existsSync(plugins)) {
    for (const plugin of fs.readdirSync(plugins, { withFileTypes: true })) {
      if (!plugin.isDirectory()) continue;
      walk(path.join(plugins, plugin.name, "web"), files);
    }
  }
  return files;
}

function violazioni(): string[] {
  const found: string[] = [];
  for (const file of sorgentiDaControllare()) {
    const text = fs.readFileSync(file, "utf8");
    const lines = text.split("\n");
    for (const { nome, regex } of VIETATI) {
      for (let i = 0; i < lines.length; i += 1) {
        regex.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = regex.exec(lines[i]!))) {
          found.push(
            `${path.relative(REPO, file).replace(/\\/g, "/")}:${i + 1} ${nome} → ${match[0]}`,
          );
        }
      }
    }
  }
  return found;
}

describe("valori arbitrari vietati (D10)", () => {
  test("il controllo non è vacuo: almeno una ventina di sorgenti .tsx da guardare", () => {
    expect(sorgentiDaControllare().length >= 20).toBe(true);
  });

  test("nessun text-[Npx], rounded-[Npx], bg-[var(--…)], text-[var(--…)] nei .tsx", () => {
    expect(violazioni()).toEqual([]);
  });
});
