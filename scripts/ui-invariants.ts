/**
 * Invarianti geometrici della cornice — la suite che i difetti di oggi non potevano avere.
 *
 * Perché non `bun test`: serve un **motore di layout**. In jsdom/happy-dom `getBoundingClientRect`
 * restituisce zeri, quindi nessuna delle regole che ci interessano (misura di lettura,
 * contenimento, cuciture, bersagli) è verificabile. Qui si guida Chromium vero, come fanno le
 * analisi, e si asserisce su misure — non su screenshot: un pixel-diff fallisce per aliasing e
 * sistema operativo, una `getBoundingClientRect` no.
 *
 * Uso:
 *   bun run ui:check                  # tutte le viste, chiaro e scuro
 *   bun run ui:check --only=clamp     # un solo gruppo
 *
 * Richiede i server accesi (`bun run dev:server`, `bun run --cwd web dev`) e un account di prova
 * (default `drill@fuegolab.local`). Non scrive nel repository.
 */
import { chromium } from "playwright";
import type { Browser, Page } from "playwright";

const AT = process.env.UI_BASE_URL ?? "http://localhost:5173";
const EMAIL = process.env.UI_EMAIL ?? "drill@fuegolab.local";
const PASSWORD = process.env.UI_PASSWORD ?? "drill-password-1234";

export interface Vista {
  nome: string;
  width: number;
  height: number;
  touch: boolean;
}

export const VISTE: Vista[] = [
  { nome: "desktop", width: 1360, height: 880, touch: false },
  { nome: "laptop", width: 1024, height: 800, touch: false },
  { nome: "tablet", width: 768, height: 900, touch: false },
  { nome: "phone", width: 390, height: 844, touch: true },
];

export const TEMI = ["light", "dark"] as const;
export type Tema = (typeof TEMI)[number];

export interface Problema {
  vista: string;
  tema: Tema | "-";
  regola: string;
  dettaglio: string;
}

export type Controllo = (page: Page, vista: Vista, tema: Tema) => Promise<Problema[]>;

async function login(page: Page): Promise<void> {
  await page.goto(`${AT}/login`, { waitUntil: "networkidle" });
  await page.fill('input[type="email"]', EMAIL);
  await page.fill('input[type="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2600);
}

/** Apre una pagina con un tema e una vista, con i server già accesi. */
export async function apri(
  browser: Browser,
  vista: Vista,
  tema: Tema,
  percorso: string,
): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: vista.width, height: vista.height },
    isMobile: vista.touch,
    hasTouch: vista.touch,
  });
  const page = await context.newPage();
  await page.addInitScript((mode) => {
    window.localStorage.setItem("fuegolab:theme-mode", mode);
  }, tema);
  await login(page);
  await page.goto(`${AT}${percorso}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  return page;
}

// ── i controlli ───────────────────────────────────────────────────────────────

/**
 * **Una famiglia sola.** JetBrains Mono è la famiglia del prodotto (DESIGN.md). Per due giri la
 * cornice è stata in Segoe UI perché una regola `body` **fuori da ogni layer** batteva il
 * preflight e la dichiarazione di `@theme`: 84 nodi di testo in sans accanto a 64 in mono, nella
 * stessa risposta. Ora la regola è in `@layer base` e legge il token; questo controllo la difende.
 */
export const unaSolaFamiglia: Controllo = async (page, vista, tema) => {
  const famiglie = await page.evaluate(() => {
    const trovate = new Set<string>();
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let nodo: Node | null;
    while ((nodo = w.nextNode())) {
      if (!nodo.textContent?.trim()) continue;
      const el = nodo.parentElement;
      if (!el) continue;
      // L'overlay di sviluppo di OpenUI (root nota: `data-openui-devtools-root`) ha una
      // famiglia sua e non è prodotto. Compariva anche sulle pagine di prodotto a 390 px, dove
      // il suo pannello si apre da solo: da qui il filtro per antenato.
      if (el.closest("[data-openui-devtools-root]")) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const cs = getComputedStyle(el);
      trovate.add(cs.fontFamily.split(",")[0]!.replace(/['"]/g, "").trim());
    }
    return [...trovate];
  });
  return famiglie.length <= 1
    ? []
    : [
        {
          vista: vista.nome,
          tema,
          regola: "famiglia",
          dettaglio: `${famiglie.length} famiglie nella stessa schermata: ${famiglie.join(" | ")}`,
        },
      ];
};

/**
 * **Niente unità interne all'utente.** DESIGN.md: i token del contesto stanno nel tooltip, non
 * nella riga della cronologia. «15:03 · 9.4k ctx» su ogni chat era una violazione visibile che
 * nessun test guardava.
 */
export const nienteUnitaInterne: Controllo = async (page, vista, tema) => {
  const trovati = await page.evaluate(() => {
    const testi: string[] = [];
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) =>
        /\bctx\b|\btok\b/.test(n.textContent ?? "")
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_SKIP,
    });
    let nodo: Node | null;
    while ((nodo = w.nextNode())) {
      const el = nodo.parentElement;
      if (el && el.getBoundingClientRect().width > 0) testi.push((nodo.textContent ?? "").trim());
    }
    return [...new Set(testi)];
  });
  return trovati.map((dettaglio) => ({ vista: vista.nome, tema, regola: "unita-interne", dettaglio }));
};

/**
 * Nessun `<button>` dentro un `<button>`: il browser "ripara" il markup e la navigazione da
 * tastiera si rompe in un modo che nessun test unitario vede.
 */
export const nienteBottoniAnnidati: Controllo = async (page, vista) => {
  const n = await page.locator("button button").count();
  return n === 0
    ? []
    : [{ vista: vista.nome, tema: "-", regola: "bottoni-annidati", dettaglio: `${n} bottoni dentro un bottone` }];
};

/**
 * Ogni widget vive in un `WidgetShell`, e la shell è **il contenitore** della sua responsività:
 * `container-type: inline-size`. Se qualcuno monta un renderer nudo, la responsività torna a
 * dipendere dal viewport e la tabella riprende ad allargare la pagina.
 */
export const shellContenitrice: Controllo = async (page, vista, tema) => {
  const nude = await page.evaluate(() => {
    const bad: string[] = [];
    // `data-palette` marca la **radice del widget**: il `ThemeProvider` esterno porta lo stesso
    // attributo ma è il provider del tema, non il contenuto.
    document.querySelectorAll("[data-openui-theme][data-palette]").forEach((el) => {
      if (!el.closest("[data-widget-shell]")) bad.push("widget senza WidgetShell");
    });
    document.querySelectorAll("[data-widget-shell]").forEach((el) => {
      const cs = getComputedStyle(el);
      if (!cs.containerType.includes("inline-size")) {
        bad.push(`shell senza container-type: ${cs.containerType}`);
      }
    });
    return [...new Set(bad)];
  });
  return nude.map((dettaglio) => ({ vista: vista.nome, tema, regola: "widget-shell", dettaglio }));
};

/**
 * Il contenimento: nessun elemento dentro un widget (o un suo antenato) può essere più largo
 * della finestra. `document.scrollWidth` non serve — la shell ha `overflow: hidden`, quindi lo
 * sbordo viene **tagliato** e il documento resta della larghezza del viewport.
 */
let ispezionati = 0;

export const nessunoSbordo: Controllo = async (page, vista, tema) => {
  ispezionati += await page.evaluate(
    () =>
      document.querySelectorAll("[data-widget-shell], [data-openui-theme][data-palette]").length,
  );
  const trovati = await page.evaluate((vw) => {
    const bad: string[] = [];
    const nodi = document.querySelectorAll("[data-widget-shell], [data-openui-theme][data-palette]");
    nodi.forEach((el) => {
      const h = el as HTMLElement;
      if (h.scrollWidth > h.clientWidth + 1) {
        bad.push(`${h.tagName} interno: ${h.scrollWidth} > ${h.clientWidth}`);
      }
      let cur: HTMLElement | null = h;
      while (cur && cur !== document.body) {
        const r = cur.getBoundingClientRect();
        if (r.width > vw + 1) bad.push(`${cur.tagName} ${Math.round(r.width)} > ${vw}`);
        cur = cur.parentElement;
      }
    });
    return [...new Set(bad)];
  }, vista.width);
  return trovati.map((dettaglio) => ({
    vista: vista.nome,
    tema,
    regola: "contenimento",
    dettaglio,
  }));
};

/**
 * Il clamp è una **vista**, non una scrittura: la larghezza scelta dall'utente deve sopravvivere a
 * un giro stretto/largo. È il difetto che non si vede in una fotografia.
 */
export async function clampPreservato(browser: Browser): Promise<Problema[]> {
  const vista = VISTE[0]!;
  const page = await apri(browser, vista, "light", "/books/libreria");
  const chiave = await page.evaluate(
    () => Object.keys(window.localStorage).find((k) => k.startsWith("fuegolab:shell:")) ?? null,
  );
  if (!chiave) {
    await page.context().close();
    return [
      { vista: vista.nome, tema: "light", regola: "clamp", dettaglio: "nessuna chiave di shell" },
    ];
  }
  // Intenzione: 720 (oltre il massimo lecito, così si vede anche il clamp del disegno).
  await page.evaluate((key) => {
    const cur = JSON.parse(window.localStorage.getItem(key) as string);
    window.localStorage.setItem(key, JSON.stringify({ ...cur, panelWidth: 720 }));
  }, chiave);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(900);

  const leggi = async () =>
    page.evaluate((key) => {
      const prefs = JSON.parse(window.localStorage.getItem(key) as string);
      const pan = [...document.querySelectorAll("section")].find(
        (s) => s.getAttribute("aria-label") && s.getBoundingClientRect().width > 0,
      );
      return {
        storage: prefs.panelWidth as number,
        disegnato: pan ? Math.round(pan.getBoundingClientRect().width) : 0,
      };
    }, chiave);

  const problemi: Problema[] = [];
  const a1360 = await leggi();
  await page.setViewportSize({ width: 768, height: 900 });
  await page.waitForTimeout(500);
  const a768 = await leggi();
  await page.setViewportSize({ width: 1360, height: 880 });
  await page.waitForTimeout(500);
  const ritorno = await leggi();

  if (a1360.storage !== 720 || a768.storage !== 720 || ritorno.storage !== 720) {
    problemi.push({
      vista: "clamp",
      tema: "light",
      regola: "clamp",
      dettaglio: `lo storage è stato riscritto: ${a1360.storage} → ${a768.storage} → ${ritorno.storage} (atteso 720)`,
    });
  }
  if (ritorno.disegnato !== a1360.disegnato) {
    problemi.push({
      vista: "clamp",
      tema: "light",
      regola: "clamp",
      dettaglio: `tornando a 1360 il pannello è ${ritorno.disegnato} invece di ${a1360.disegnato}`,
    });
  }
  await page.context().close();
  return problemi;
}

// ── il giro ───────────────────────────────────────────────────────────────────

/*
 * Le pagine da controllare. `/__dev/widgets` c'è perché è l'unica che monta **sempre** un widget:
 * senza di lei il controllo del contenimento non aveva niente da misurare e passava vuoto.
 */
const PAGINE = ["/__dev/widgets", "/books", "/books/libreria", "/fitness"];

export async function esegui(solo?: string): Promise<Problema[]> {
  const browser = await chromium.launch();
  const problemi: Problema[] = [];
  try {
    if (!solo || solo === "clamp") problemi.push(...(await clampPreservato(browser)));
    if (!solo || solo === "geometria") {
      const controlli: Array<[string, Controllo]> = [
        ["bottoni", nienteBottoniAnnidati],
        ["famiglia", unaSolaFamiglia],
        ["unita", nienteUnitaInterne],
        ["shell", shellContenitrice],
        ["contenimento", nessunoSbordo],
      ];
      for (const percorso of PAGINE) {
        // Il banco di prova è uno strumento di sviluppo: mostra lo spec grezzo e l'overlay dei
        // widget, che hanno famiglie loro. Le regole di **prodotto** (una famiglia, niente unità
        // interne) si verificano dove l'utente guarda.
        const sviluppo = percorso.startsWith("/__dev");
        for (const vista of VISTE) {
          for (const tema of TEMI) {
            const page = await apri(browser, vista, tema, percorso);
            for (const [nome, controllo] of controlli) {
              if (sviluppo && (nome === "famiglia" || nome === "unita")) continue;
              problemi.push(...(await controllo(page, vista, tema)));
            }
            await page.context().close();
          }
        }
      }
    }
    /*
     * Un controllo che non ha niente da controllare **passa sempre**: è il modo più facile di
     * avere una suite verde e inutile. Se nessuna pagina ha montato un widget, il giro è vuoto.
     */
    if ((!solo || solo === "geometria") && ispezionati === 0) {
      problemi.push({
        vista: "-",
        tema: "-",
        regola: "contenimento",
        dettaglio: "nessun widget ispezionato: nessuna delle pagine ne montava uno",
      });
    }
  } finally {
    await browser.close();
  }
  return problemi;
}

const solo = process.argv.find((a) => a.startsWith("--only="))?.split("=")[1];
const problemi = await esegui(solo);

if (problemi.length === 0) {
  console.log(`[ui:check] nessuna violazione (${ispezionati} widget ispezionati)`);
} else {
  console.log(`[ui:check] ${problemi.length} violazioni:`);
  for (const p of problemi) {
    console.log(`  · ${p.regola} (${p.vista}·${p.tema}): ${p.dettaglio}`);
  }
  process.exit(1);
}
