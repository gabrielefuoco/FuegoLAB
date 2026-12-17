#!/usr/bin/env bun
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  DEFAULT_FUEGO_URL,
  loadCredentials,
  normalizeBaseUrl,
  resolveClientConfig,
  validateTokenFormat,
  type Credentials,
} from "../cli/src/config";
import { clientVersionHeaders } from "../shared/src/version";
import {
  MANUAL_STEPS,
  buildManualSessionPayload,
  buildSessionPayloadFromCookies,
  buildYtcfgProbeScript,
  filterYoutubeCookies,
  hasPapisid,
  probeLoggedIn,
  resolveInstanceId,
  type CookieLike,
  type LoginInstanceLike,
  type YtmSessionPayload,
  type YtcfgProbe,
} from "./ytm-login-lib";

/**
 * `bun run ytm-login -- --instance <nome|id> [--url <server>] [--token <tok>]`
 * (ticket 197): l'helper locale che carica la sessione YouTube Music nel segreto
 * `session` dell'istanza Media, sul modello di BitChord.
 *
 * Apre una finestra Chromium/Chrome/Edge **con profilo temporaneo** sulla stessa URL di
 * login Google usata dall'app; quando la pagina torna su `music.youtube.com` e il cookie
 * jar ha `__Secure-3PAPISID`, legge i cookie, esegue la sonda `ytcfg`, costruisce
 * `SAPISIDHASH`, chiude il browser, cancella il profilo e manda il payload al server con
 * `PUT /api/v1/instances/:id/secrets/session`.
 *
 * Ripiego senza browser: `--manual --file <header.txt>` (o incollando su stdin).
 * Non stampa mai cookie, header o il valore del segreto.
 */

const USAGE = `Uso:
  bun run ytm-login -- --instance <nome|id> [--url <server>] [--token <tok>]
  bun run ytm-login -- --instance <nome|id> --manual [--file <header.txt>]

Opzioni:
  --instance <nome|id>  istanza Media di cui caricare la sessione (obbligatoria)
  --url <server>        server FuegoLAB (default: credenziali fuego / FUEGO_URL)
  --token <tok>         token personale (default: credenziali fuego / FUEGO_TOKEN)
  --manual              ripiego: incolla gli header di una POST /browse
  --file <path>         con --manual: file con header o cURL (altrimenti stdin)
  -h, --help            questo aiuto

La sessione è dell'istanza e si carica solo da titolare. Il valore non viene mai
stampato: viaggia solo verso PUT /api/v1/instances/:id/secrets/session.`;

function redactForLog(text: string): string {
  return text
    .replace(/SAPISIDHASH\s+\S+/gi, "SAPISIDHASH [redatto]")
    .replace(
      /(__Secure-3PAPISID|__Secure-1PAPISID|__Secure-3PSID|SAPISID|SID|HSID|SSID|APISID|NID)\s*=\s*[^;\s"']+/gi,
      "$1=[redatto]",
    )
    .replace(/\b[A-Za-z0-9_\-]{48,}\b/g, "[token redatto]");
}

function resolveHelperConfig(input: {
  urlFlag?: string;
  tokenFlag?: string;
}): Credentials {
  if (input.tokenFlag?.trim()) {
    const token = validateTokenFormat(input.tokenFlag);
    const creds = loadCredentials();
    const rawUrl =
      input.urlFlag?.trim() ||
      process.env.FUEGO_URL?.trim() ||
      process.env.POS_URL?.trim() ||
      creds?.url ||
      DEFAULT_FUEGO_URL;
    return { url: normalizeBaseUrl(rawUrl), token };
  }
  return resolveClientConfig({ urlFlag: input.urlFlag });
}

function headersFor(token: string, json = false): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
    ...clientVersionHeaders(),
    ...(json ? { "Content-Type": "application/json" } : {}),
  };
}

async function readErrorMessage(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  if (!text) return res.statusText || `HTTP ${res.status}`;
  try {
    const parsed = JSON.parse(text) as {
      message?: unknown;
      error?: { message?: unknown };
    };
    const message = parsed.message ?? parsed.error?.message;
    if (typeof message === "string" && message.trim()) return message;
  } catch {
    // non JSON
  }
  return `${res.status} ${res.statusText}`.trim();
}

async function fetchMediaInstances(cfg: Credentials): Promise<LoginInstanceLike[]> {
  const url = new URL(`${cfg.url}/api/v1/instances`);
  url.searchParams.set("app", "media");
  let res: Response;
  try {
    res = await fetch(url, { headers: headersFor(cfg.token) });
  } catch (err) {
    throw new Error(
      `Errore di rete verso ${cfg.url}: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
  if (!res.ok) {
    throw new Error(`Impossibile leggere le istanze (${await readErrorMessage(res)}).`);
  }
  const body = (await res.json()) as { instances?: LoginInstanceLike[] };
  return Array.isArray(body.instances) ? body.instances : [];
}

async function putSessionSecret(
  cfg: Credentials,
  instanceId: string,
  payload: YtmSessionPayload,
): Promise<void> {
  const target = `${cfg.url}/api/v1/instances/${encodeURIComponent(
    instanceId,
  )}/secrets/session`;
  let res: Response;
  try {
    res = await fetch(target, {
      method: "PUT",
      headers: headersFor(cfg.token, true),
      body: JSON.stringify({ value: JSON.stringify(payload) }),
    });
  } catch (err) {
    throw new Error(
      `Errore di rete verso ${cfg.url}: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
  if (!res.ok) {
    const detail = await readErrorMessage(res);
    if (res.status === 403) {
      throw new Error(
        `Solo il titolare dell'istanza può caricare la sessione (${detail}).`,
      );
    }
    if (res.status === 404) {
      throw new Error(`Istanza non trovata sul server (${detail}).`);
    }
    throw new Error(`Salvataggio della sessione non riuscito: ${detail}`);
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface CdpContext {
  pages: () => unknown[];
  newPage: () => Promise<unknown>;
  cookies: () => Promise<unknown[]>;
}

interface CdpBrowser {
  contexts: () => CdpContext[];
  close: () => Promise<void>;
  isConnected?: () => boolean;
}

interface PlaywrightChromium {
  connectOverCDP: (endpoint: string) => Promise<CdpBrowser>;
}

/**
 * Il browser "vero" installato sul PC. **Non** si usa `chromium.launch()` di Playwright:
 * aggiunge `--enable-automation` / `--no-sandbox` e Google rifiuta il login
 * («Questo browser o questa app potrebbero non essere sicuri»). Qui si apre Chrome (o Edge)
 * con una riga di comando normale — profilo temporaneo + `--remote-debugging-port` — e ci si
 * attacca via CDP per leggere cookie e `ytcfg`, come faceva il vecchio `ytm auth` con Brave.
 */
function findRealBrowser(): string | null {
  const env = process.env.YTM_LOGIN_BROWSER?.trim();
  if (env) {
    if (fs.existsSync(env)) return env;
    throw new Error(`YTM_LOGIN_BROWSER non esiste: ${env}`);
  }
  const candidates: string[] = [];
  if (process.platform === "win32") {
    const programFiles = process.env.ProgramFiles ?? "C:\\Program Files";
    const programFilesX86 =
      process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";
    const local = process.env.LOCALAPPDATA ?? "";
    candidates.push(
      path.join(programFiles, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(programFilesX86, "Google", "Chrome", "Application", "chrome.exe"),
      ...(local
        ? [path.join(local, "Google", "Chrome", "Application", "chrome.exe")]
        : []),
      path.join(programFiles, "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(programFilesX86, "Microsoft", "Edge", "Application", "msedge.exe"),
    );
  } else if (process.platform === "darwin") {
    candidates.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
    );
  } else {
    candidates.push(
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/usr/bin/microsoft-edge",
    );
  }
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return null;
}

async function pickFreePort(): Promise<number> {
  const { createServer } = await import("node:net");
  return await new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const address = srv.address();
      const port = typeof address === "object" && address ? address.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForCdp(port: number, deadline: number): Promise<void> {
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) return;
    } catch {
      // ancora non pronto
    }
    await delay(250);
  }
  throw new Error("Chrome non ha aperto la porta di debug (CDP) in tempo.");
}

interface RealBrowser {
  context: CdpContext;
  isConnected: () => boolean;
  close: () => Promise<void>;
}

async function launchRealBrowser(
  chromium: PlaywrightChromium,
  profileDir: string,
): Promise<RealBrowser> {
  const exe = findRealBrowser();
  if (!exe) {
    throw new Error(
      "Nessun Chrome/Edge/Chromium trovato su questo PC (puoi indicarlo con YTM_LOGIN_BROWSER) — oppure usa il ripiego `--manual`.",
    );
  }
  const port = await pickFreePort();
  const child = spawn(
    exe,
    [
      `--user-data-dir=${profileDir}`,
      `--remote-debugging-port=${port}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-search-engine-choice-screen",
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  child.on("error", () => {});
  try {
    await waitForCdp(port, Date.now() + 25_000);
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const context = browser.contexts()[0];
    if (!context) throw new Error("Chrome si è aperto senza contesto.");
    return {
      context,
      isConnected: () => browser.isConnected?.() !== false,
      close: async () => {
        await browser.close().catch(() => undefined);
        try {
          child.kill();
        } catch {
          // già chiuso
        }
      },
    };
  } catch (err) {
    try {
      child.kill();
    } catch {
      // già chiuso
    }
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`Non riesco ad aprire Chrome/Edge: ${redactForLog(detail)}`);
  }
}

interface BrowserLoginResult {
  cookies: CookieLike[];
  probe: YtcfgProbe;
}

async function runBrowserLogin(): Promise<BrowserLoginResult> {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "fuegolab-ytm-login-"));
  const timeoutMs = Math.max(
    30_000,
    Number(process.env.YTM_LOGIN_TIMEOUT_MS) || 10 * 60 * 1000,
  );
  try {
    const { chromium } = (await import("playwright")) as unknown as {
      chromium: PlaywrightChromium;
    };
    const browser = await launchRealBrowser(chromium, profileDir);
    const context = browser.context;
    try {
      const existing = context.pages()[0] as
        | {
            goto: (url: string, opts?: Record<string, unknown>) => Promise<unknown>;
            url: () => string;
            evaluate: (script: string) => Promise<unknown>;
          }
        | undefined;
      const page =
        existing ??
        ((await context.newPage()) as {
          goto: (url: string, opts?: Record<string, unknown>) => Promise<unknown>;
          url: () => string;
          evaluate: (script: string) => Promise<unknown>;
        });
      const { YTM_LOGIN_URL } = await import("./ytm-login-lib");
      await page.goto(YTM_LOGIN_URL, { waitUntil: "domcontentloaded" });
      console.log(
        "Finestra di login aperta: fai il login Google su YouTube Music (2FA/passkey nella pagina vera).",
      );

      const deadline = Date.now() + timeoutMs;
      let lastHost = "";
      while (Date.now() < deadline) {
        if (!browser.isConnected()) {
          throw new Error("La finestra del browser è stata chiusa prima del login.");
        }
        let currentUrl = "";
        try {
          currentUrl = page.url();
        } catch {
          // pagina in navigazione
        }
        let hostname = "";
        try {
          hostname = new URL(currentUrl).hostname.toLowerCase();
        } catch {
          // about:blank o URL transitorio
        }
        if (hostname !== lastHost && hostname) {
          lastHost = hostname;
          console.log(`Pagina: ${hostname}`);
        }
        const onMusic =
          hostname === "music.youtube.com" ||
          hostname.endsWith(".music.youtube.com");
        if (onMusic) {
          try {
            const rawCookies = (await context.cookies()) as CookieLike[];
            const cookies = filterYoutubeCookies(rawCookies);
            if (hasPapisid(cookies)) {
              const probe = (await page.evaluate(
                buildYtcfgProbeScript(),
              )) as YtcfgProbe;
              if (probeLoggedIn(probe)) {
                return { cookies, probe };
              }
            }
          } catch {
            // ytcfg non ancora pronto o navigazione in corso: si riprova
          }
        }
        await delay(1000);
      }
      throw new Error(
        "Login non completato in tempo: la pagina non è tornata su music.youtube.com con la sessione attiva. Riprova (o usa --manual).",
      );
    } finally {
      await browser.close();
    }
  } finally {
    try {
      fs.rmSync(profileDir, { recursive: true, force: true });
    } catch {
      // best-effort: profilo temporaneo
    }
  }
}

async function readManualHeaderText(file?: string): Promise<string> {
  if (file) {
    try {
      return fs.readFileSync(file, "utf8");
    } catch {
      throw new Error(`Impossibile leggere il file header "${file}".`);
    }
  }
  console.log(MANUAL_STEPS);
  console.log("\nIncolla qui il blocco header (o la cURL) e termina con Ctrl-D:");
  const text = await Bun.stdin.text();
  if (!text.trim()) {
    throw new Error("Nessun header incollato.");
  }
  return text;
}

async function main(): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: process.argv.slice(2),
      options: {
        instance: { type: "string" },
        url: { type: "string" },
        token: { type: "string" },
        manual: { type: "boolean", default: false },
        file: { type: "string" },
        help: { type: "boolean", short: "h", default: false },
      },
      allowPositionals: false,
      strict: true,
    });
  } catch (err) {
    console.error(
      `Errore: ${err instanceof Error ? err.message : String(err)}\n\n${USAGE}`,
    );
    return 2;
  }
  if (parsed.values.help) {
    console.log(USAGE);
    return 0;
  }
  const instanceRaw = parsed.values.instance?.trim();
  if (!instanceRaw) {
    console.error(`Errore: --instance <nome|id> è obbligatorio.\n\n${USAGE}`);
    return 2;
  }
  if (parsed.values.file && !parsed.values.manual) {
    console.error("Errore: --file si usa con --manual.");
    return 2;
  }

  let cfg: Credentials;
  try {
    cfg = resolveHelperConfig({
      ...(parsed.values.url ? { urlFlag: parsed.values.url } : {}),
      ...(parsed.values.token ? { tokenFlag: parsed.values.token } : {}),
    });
  } catch (err) {
    console.error(
      `Errore: ${redactForLog(
        err instanceof Error ? err.message : String(err),
      )}`,
    );
    return 2;
  }

  try {
    const instances = await fetchMediaInstances(cfg);
    const instance = resolveInstanceId(instances, instanceRaw);

    let payload: YtmSessionPayload;
    if (parsed.values.manual) {
      const text = await readManualHeaderText(parsed.values.file);
      payload = buildManualSessionPayload(text);
      console.log(`Header letti: preparo il segreto per l'istanza «${instance.name}».`);
    } else {
      const result = await runBrowserLogin();
      payload = buildSessionPayloadFromCookies({
        cookies: result.cookies,
        probe: result.probe,
      });
      console.log(
        `Login riuscito: ${result.cookies.length} cookie YouTube, nessun cookie Google tenuto.`,
      );
    }

    await putSessionSecret(cfg, instance.id, payload);
    console.log(
      `Sessione YouTube Music salvata per l'istanza «${instance.name}» (${instance.id}), catturata il ${payload.capturedAt}.`,
    );
    return 0;
  } catch (err) {
    const message = redactForLog(
      err instanceof Error ? err.message : String(err),
    );
    console.error(`Errore: ${message}`);
    return 1;
  }
}

if (import.meta.main) {
  process.exit(await main());
}
