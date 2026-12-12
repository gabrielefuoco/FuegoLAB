#!/usr/bin/env bun
/**
 * Controlla i widget **davvero prodotti** dal modello, leggendoli dal database.
 *
 * Perché esiste: il numero che conta per questa integrazione non è il peso del bundle, è
 * **quante volte il modello sbaglia a scrivere OpenUI Lang**. Finora lo si poteva vedere
 * solo a schermo, guardando i fallback; qui si legge dai messaggi salvati, offline.
 *
 * Riporta:
 * 1. quanti widget parsa, quanti no, e con quali codici di errore;
 * 2. quali componenti il modello usa davvero (e quali non usa mai: candidati a uscire dal
 *    vocabolario, perché costano prompt e offrono solo scelte sbagliate);
 * 3. le firme sbagliate ricorrenti, se ce ne sono.
 *
 * Uso:
 *   bun run widgets:check              # database di default: data/app.db
 *   bun run widgets:check --db percorso.db --verbose
 */
import { Database } from "bun:sqlite";
import fs from "node:fs";
import path from "node:path";
import { createParser } from "@openuidev/react-lang";
import { splitFences } from "../web/src/core/widgets/splitFences";

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const SCHEMA_PATH = path.join(REPO_ROOT, "shared", "src", "openui", "chat.json-schema.json");

function arg(nome: string): string | undefined {
  const i = process.argv.indexOf(`--${nome}`);
  return i === -1 ? undefined : process.argv[i + 1];
}
const dbPath = path.resolve(arg("db") ?? path.join(REPO_ROOT, "data", "app.db"));
const verbose = process.argv.includes("--verbose");

if (!fs.existsSync(dbPath)) {
  console.error(`Database non trovato: ${dbPath}`);
  process.exit(1);
}

const schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, "utf8")) as {
  properties?: Record<string, unknown>;
};
const noti = new Set(Object.keys(schema.properties ?? {}));
const parser = createParser(schema as never);

const db = new Database(dbPath, { readonly: true });
const messaggi = db
  .query(
    "select id, chat_id, content from chat_messages where role = 'assistant' order by rowid asc",
  )
  .all() as { id: string; chat_id: string; content: string }[];

const usati = new Map<string, number>();
const errori = new Map<string, number>();
const firmeSbagliate = new Map<string, number>();
const invalidi: { chat: string; message: string; motivo: string; spec: string }[] = [];
let widget = 0;
let validi = 0;
let inStreaming = 0;

for (const m of messaggi) {
  const testo = m.content ?? "";
  if (!testo.includes("```openui-lang")) continue;

  for (const segmento of splitFences(testo)) {
    if (segmento.kind !== "widget") continue;
    if (!segmento.closed) {
      // Blocco mai chiuso: o il turno è stato interrotto, o il modello si è fermato.
      inStreaming += 1;
      continue;
    }
    widget += 1;
    const esito = parser.parse(segmento.value);
    const errs = esito.meta?.errors ?? [];

    // Componenti usati: solo nomi noti al vocabolario (esclude variabili e funzioni).
    for (const match of segmento.value.matchAll(/([A-Z][A-Za-z]+)\s*\(/g)) {
      const nome = match[1]!;
      if (!noti.has(nome)) continue;
      usati.set(nome, (usati.get(nome) ?? 0) + 1);
    }

    if (errs.length === 0 && esito.root) {
      validi += 1;
      continue;
    }

    const motivo = errs.map((e) => `${e.code}: ${String(e.message).slice(0, 90)}`).join(" | ");
    for (const e of errs) errori.set(String(e.code), (errori.get(String(e.code)) ?? 0) + 1);
    // Firma approssimativa dell'errore: primo argomento/componente coinvolto.
    const chiave = motivo.split("|")[0]!.trim();
    firmeSbagliate.set(chiave, (firmeSbagliate.get(chiave) ?? 0) + 1);
    invalidi.push({ chat: m.chat_id, message: m.id, motivo, spec: segmento.value });
  }
}

const pct = (n: number, d: number) => (d === 0 ? "—" : `${Math.round((n / d) * 100)}%`);

console.log(`\nDatabase: ${path.relative(REPO_ROOT, dbPath)}`);
console.log(`Messaggi dell'assistente: ${messaggi.length}`);
console.log(`Widget chiusi: ${widget} · validi: ${validi} (${pct(validi, widget)}) · non parsano: ${widget - validi} (${pct(widget - validi, widget)})`);
if (inStreaming > 0) console.log(`Blocchi mai chiusi (turno interrotto): ${inStreaming}`);

if (errori.size > 0) {
  console.log("\nErrori per codice:");
  for (const [code, n] of [...errori].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(3)}  ${code}`);
}

if (usati.size > 0) {
  console.log("\nComponenti usati (occorrenze):");
  for (const [nome, n] of [...usati].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(3)}  ${nome}`);
  const mai = [...noti].filter((n) => !usati.has(n)).sort();
  console.log(`\nMai usati (${mai.length} su ${noti.size}) — candidati a uscire dal vocabolario:`);
  console.log(`  ${mai.join(", ")}`);
} else {
  console.log("\nNessun componente riconosciuto nei widget: il vocabolario potrebbe essere cambiato.");
}

if (invalidi.length > 0 && verbose) {
  console.log("\nWidget non validi, nel dettaglio:");
  for (const i of invalidi) {
    console.log(`\n--- messaggio ${i.message} (chat ${i.chat})`);
    console.log(`    ${i.motivo}`);
    console.log(`    ${i.spec.trim().split("\n").slice(0, 6).join("\n    ")}`);
  }
} else if (invalidi.length > 0) {
  console.log(`\n${invalidi.length} widget non validi: rilanciare con --verbose per il dettaglio.`);
}
// ── Letture della skill ───────────────────────────────────────────────────────
// Dai transcript delle sessioni (`data/sessions/**/*.jsonl`) si vede **cosa** il modello
// ha letto: è la risposta alla domanda «la skill viene letta?», senza guardare lo schermo.
const sessionsDir = path.join(REPO_ROOT, "data", "sessions");
const letture = new Map<string, number>();
let sessioniConSkill = 0;
let sessioni = 0;

function cammina(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const voce of fs.readdirSync(dir, { withFileTypes: true })) {
    const pieno = path.join(dir, voce.name);
    if (voce.isDirectory()) out.push(...cammina(pieno));
    else if (voce.name.endsWith(".jsonl")) out.push(pieno);
  }
  return out;
}

for (const file of cammina(sessionsDir)) {
  sessioni += 1;
  const testo = fs.readFileSync(file, "utf8");
  let letta = false;
  for (const m of testo.matchAll(/"name":"read","arguments":{[^}]*"path":"([^"]*skills[/\\]+openui[/\\]+[^"]*)"/g)) {
    const relativo = m[1]!.split(/skills[/\\]+openui[/\\]+/)[1]?.replace(/[\\/]+/g, "/") ?? "?";
    letture.set(relativo, (letture.get(relativo) ?? 0) + 1);
    letta = true;
  }
  if (letta) sessioniConSkill += 1;
}

if (sessioni > 0) {
  console.log(`\nSessioni con transcript: ${sessioni} · che hanno letto la skill: ${sessioniConSkill} (${pct(sessioniConSkill, sessioni)})`);
  if (letture.size > 0) {
    console.log("File della skill letti (occorrenze):");
    for (const [nome, n] of [...letture].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(3)}  ${nome}`);
  } else {
    console.log("Nessuna lettura della skill: i widget sono stati scritti a memoria.");
  }
}

console.log();
