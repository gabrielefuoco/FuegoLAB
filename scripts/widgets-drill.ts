#!/usr/bin/env bun
/**
 * Drill dei widget: parla con l'API come farebbe il browser e genera N turni veri.
 *
 * Serve a misurare l'integrazione OpenUI **senza guardare lo schermo**: registra (o
 * riusa) un utente, apre una chat sull'app indicata, manda i prompt in sequenza leggendo
 * lo stream SSE fino a `turn_end`, e per ogni turno dice se è arrivato un widget e se il
 * parser lo accetta.
 *
 * Uso:
 *   bun run scripts/widgets-drill.ts                       # books, i dieci prompt del giro
 *   bun run scripts/widgets-drill.ts --turns 3             # solo i primi tre
 *   bun run scripts/widgets-drill.ts --base http://127.0.0.1:3000 --app fitness
 *
 * Attese: un turno può metterci 30–60 s. Il timeout è per turno, non per l'intero giro.
 */
import { createParser } from "@openuidev/react-lang";
import fs from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dir, "..");

function arg(nome: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${nome}`);
  return i === -1 ? fallback : process.argv[i + 1];
}

const BASE = arg("base", "http://127.0.0.1:3000")!;
const APP = arg("app", "books")!;
const EMAIL = arg("email", "drill@fuegolab.local")!;
const PASSWORD = arg("password", "drill-password-1234")!;
const NAME = arg("name", "Drill")!;
const TURNO_TIMEOUT_S = Number(arg("timeout", "240"));
const PRIMI_N = Number(arg("turns", "0")) || 0;
const FRESH = process.argv.includes("--fresh");

const PROMPTS = [
  "Mostrami la mia libreria",
  "Quanti libri ho letto per anno?",
  "Come si distribuiscono i miei voti?",
  "Quali autori ho letto di più?",
  "Aggiungi Klara e il sole di Ishiguro, voto 8",
  "Confronta i miei voti: letti vs da leggere",
  "Fammi un riepilogo in 3 numeri",
  "Cosa mi consigli di leggere dopo?",
  "Mostrami i libri del 2026",
  "Rifai la dashboard ma più compatta",
].slice(0, PRIMI_N || undefined);

const schema = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "shared", "src", "openui", "chat.json-schema.json"), "utf8"),
);
const parser = createParser(schema as never);

let cookie = "";

async function call(pathname: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (cookie) headers.set("cookie", cookie);
  const res = await fetch(`${BASE}${pathname}`, { ...init, headers });
  const setCookie = res.headers.getSetCookie?.() ?? [];
  if (setCookie.length) {
    // Un cookie jar minimale: nome=valore, senza attributi.
    const nuovi = new Map(
      cookie
        .split("; ")
        .filter(Boolean)
        .map((c) => [c.split("=")[0]!, c] as const),
    );
    for (const raw of setCookie) {
      const coppia = raw.split(";")[0]!;
      const nome = coppia.split("=")[0]!;
      if (coppia.endsWith("=")) nuovi.delete(nome);
      else nuovi.set(nome, coppia);
    }
    cookie = [...nuovi.values()].join("; ");
  }
  return res;
}

async function assicuraUtente(): Promise<void> {
  const login = await call("/api/auth/sign-in/email", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  if (login.ok) {
    console.log(`login: ${EMAIL}`);
    return;
  }

  const signup = await call("/api/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: NAME, email: EMAIL, password: PASSWORD }),
  });
  if (!signup.ok) {
    throw new Error(`registrazione fallita (${signup.status}): ${await signup.text()}`);
  }
  console.log(`registrato: ${EMAIL}`);
}

async function assicuraChat(): Promise<string> {
  // `--fresh` apre una chat nuova: serve per misurare le letture della skill da zero, perché
  // in una chat già avviata il modello ha le guide in contesto e non rilegge nulla.
  if (!FRESH) {
    const res = await call(`/api/apps/${APP}/chats`);
    if (!res.ok) throw new Error(`lista chat: ${res.status}`);
    const chats = (await res.json()) as { id: string; archived?: boolean }[];
    const esistente = chats.find((c) => !c.archived);
    if (esistente) {
      console.log(`chat: ${esistente.id} (esistente)`);
      return esistente.id;
    }
  }

  const creata = await call(`/api/apps/${APP}/chats`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  if (!creata.ok) throw new Error(`creazione chat: ${creata.status} ${await creata.text()}`);
  const chat = (await creata.json()) as { id: string };
  console.log(`chat: ${chat.id} (nuova)`);
  return chat.id;
}

interface EsitoTurno {
  testo: string;
  eventi: number;
  errore?: string;
}

/** Manda un prompt e legge lo stream fino a `turn_end` (o timeout). */
async function turno(chatId: string, prompt: string): Promise<EsitoTurno> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TURNO_TIMEOUT_S * 1000);

  try {
    const res = await call(`/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: prompt }),
      signal: controller.signal,
    });
    if (!res.ok || !res.body) {
      return { testo: "", eventi: 0, errore: `HTTP ${res.status}: ${await res.text()}` };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let testo = "";
    let eventi = 0;
    let errore: string | undefined;
    let finito = false;

    while (!finito) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      // SSE: blocchi separati da riga vuota, `event:` + `data:`.
      let separatore = buffer.indexOf("\n\n");
      while (separatore !== -1) {
        const blocco = buffer.slice(0, separatore);
        buffer = buffer.slice(separatore + 2);
        separatore = buffer.indexOf("\n\n");

        const evento = /^event:\s*(.+)$/m.exec(blocco)?.[1]?.trim() ?? "";
        const dati = /^data:\s*(.+)$/m.exec(blocco)?.[1] ?? "";
        if (!evento) continue;
        eventi += 1;

        if (evento === "text_delta") {
          try {
            const parsed = JSON.parse(dati) as { delta?: string };
            testo += parsed.delta ?? "";
          } catch {
            /* frammento non JSON: si ignora */
          }
        } else if (evento === "turn_error" || evento === "error") {
          errore = dati.slice(0, 200);
        } else if (evento === "turn_end") {
          finito = true;
          break;
        }
      }
    }

    return { testo, eventi, ...(errore ? { errore } : {}) };
  } finally {
    clearTimeout(timeout);
  }
}

/** Estrae i blocchi widget dal testo della risposta (stessa logica della web app). */
function widgetNelTesto(testo: string): { spec: string; errs: number; codici: string[] }[] {
  const out: { spec: string; errs: number; codici: string[] }[] = [];
  const re = /```openui-lang[^\n]*\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(testo))) {
    const spec = m[1] ?? "";
    const esito = parser.parse(spec);
    const errs = esito.meta?.errors ?? [];
    out.push({
      spec,
      errs: errs.length,
      codici: [...new Set(errs.map((e) => String(e.code)))],
    });
  }
  return out;
}

// ── giro ──────────────────────────────────────────────────────────────────────

await assicuraUtente();
const chatId = await assicuraChat();

console.log(`\n${PROMPTS.length} turni su ${BASE}\n`);
let conWidget = 0;
let widgetValidi = 0;
let widgetTotali = 0;

for (const [i, prompt] of PROMPTS.entries()) {
  const iniziato = Date.now();
  const esito = await turno(chatId, prompt);
  const secondi = ((Date.now() - iniziato) / 1000).toFixed(1);
  const widget = widgetNelTesto(esito.testo);

  if (widget.length > 0) conWidget += 1;
  for (const w of widget) {
    widgetTotali += 1;
    if (w.errs === 0) widgetValidi += 1;
  }

  const stato = widget.length === 0 ? "prosa" : widget.every((w) => w.errs === 0) ? "widget ok" : "WIDGET KO";
  const dettaglio = widget
    .filter((w) => w.errs > 0)
    .map((w) => ` [${w.codici.join(",")}]`)
    .join("");
  const errore = esito.errore ? ` · errore: ${esito.errore.slice(0, 80)}` : "";

  console.log(
    `${String(i + 1).padStart(2)}. ${secondi.padStart(5)}s  ${stato}${dettaglio}${errore}  «${prompt.slice(0, 46)}»`,
  );
}

console.log(
  `\nTurni con widget: ${conWidget}/${PROMPTS.length} · widget parsati: ${widgetValidi}/${widgetTotali}`,
);
console.log("Ora: bun run widgets:check  (fallimenti, componenti usati, letture della skill)\n");
