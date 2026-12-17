// Finto CLI `ytm` per i test del wrapper (ticket 197): nessuna rete, nessuna dipendenza.
// Legge gli argomenti come il vero CLI e risponde con i codici 0/1/2/3.
import fs from "node:fs";

const args = process.argv.slice(2);
const cmd = args[0] ?? "";

const capturePath = process.env.FAKE_YTM_CAPTURE;
const lockPath = process.env.FAKE_YTM_LOCK;
const logPath = process.env.FAKE_YTM_LOG;
const conflictsPath = process.env.FAKE_YTM_CONFLICTS;
const sleepMs = Number(process.env.FAKE_YTM_SLEEP_MS || "0");
const doctorCode = process.env.FAKE_YTM_DOCTOR_CODE || "0";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

if (capturePath) {
  fs.appendFileSync(
    capturePath,
    `${JSON.stringify({
      args,
      dataDir: process.env.YTM_DATA_DIR || null,
    })}\n`,
  );
}

let lockFd = null;
if (lockPath && !cmd.startsWith("sleep")) {
  try {
    lockFd = fs.openSync(lockPath, "wx");
  } catch {
    if (conflictsPath) fs.appendFileSync(conflictsPath, `${JSON.stringify(args)}\n`);
    console.error("CONCURRENTE: un'altra chiamata ytm e gia in corso");
    process.exit(90);
  }
}

const release = () => {
  if (lockFd !== null) {
    try {
      fs.closeSync(lockFd);
    } catch {
      // ignore
    }
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // ignore
    }
  }
};

if (logPath) {
  fs.appendFileSync(logPath, `start ${cmd} ${Date.now()}\n`);
}

const secretLeak =
  'cookie: __Secure-3PAPISID=SUPERSEGRETO123; authorization: SAPISIDHASH 1700000000_deadbeefcookie';
const fail = (code, text) => {
  console.error(text);
  if (logPath) fs.appendFileSync(logPath, `end ${cmd} ${Date.now()}\n`);
  release();
  process.exit(code);
};

if (cmd === "doctor") {
  if (doctorCode === "1") {
    fail(1, `sessione morta (${secretLeak})`);
  }
  const privatePath = process.env.YTM_DATA_DIR || "";
  console.log(
    JSON.stringify({
      esito: "VIVA",
      yt_li: "1",
      auth: `${privatePath}/browser.json`,
      checks: [{ check: "get_account_info", ok: true, detail: "account ok" }],
    }),
  );
  if (logPath) fs.appendFileSync(logPath, `end ${cmd} ${Date.now()}\n`);
  release();
  process.exit(0);
}

if (cmd === "search") {
  const query = args[1] ?? "";
  if (query.includes("dead")) fail(1, secretLeak);
  if (query.includes("usage")) fail(2, `argomento mancante (${secretLeak})`);
  if (query.includes("rate")) fail(3, `HTTP 429 rate limit (${secretLeak})`);
  if (query.includes("crash")) fail(7, `errore imprevisto (${secretLeak})`);
  const pause = sleepMs > 0 ? sleepMs : 120;
  await sleep(pause);
  if (logPath) fs.appendFileSync(logPath, `end ${cmd} ${Date.now()}\n`);
  release();
  console.log(
    JSON.stringify({
      query,
      filter: "songs",
      count: 1,
      results: [{ videoId: "vid00000001", title: "Brano di prova" }],
    }),
  );
  process.exit(0);
}

if (cmd === "sleep") {
  await sleep(Number(args[1] || "1500"));
  release();
  console.log(JSON.stringify({ ok: true }));
  process.exit(0);
}

if (cmd === "library" || cmd === "history" || cmd === "playlist" || cmd === "like" || cmd === "unlike") {
  console.log(JSON.stringify({ ok: true, cmd, args: args.slice(1) }));
  if (logPath) fs.appendFileSync(logPath, `end ${cmd} ${Date.now()}\n`);
  release();
  process.exit(0);
}

if (logPath) fs.appendFileSync(logPath, `end ${cmd} ${Date.now()}\n`);
release();
console.log(JSON.stringify({ ok: true, args }));
process.exit(0);
