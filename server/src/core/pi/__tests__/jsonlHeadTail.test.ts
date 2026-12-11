import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import {
  JSONL_HEAD_BYTES,
  SessionStorageError,
  validateJsonlFile,
} from "../sessionHost";

const MARK = "pi/sessionHost — JSONL head+tail";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-jsonl-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const HEADER = `${JSON.stringify({ type: "session", id: "sess-1" })}\n`;

function entry(text: string): string {
  return `${JSON.stringify({ type: "message", role: "assistant", content: text })}\n`;
}

/** Un JSONL valido da `megabytes` MB, scritto in blocchi da 1 MB (veloce anche su NTFS). */
function writeBigJsonl(filePath: string, megabytes: number): void {
  const block = entry("x".repeat(1000)).repeat(1000); // ~1 MB, righe da ~1 KB
  const fd = fs.openSync(filePath, "w");
  try {
    fs.writeSync(fd, HEADER);
    for (let i = 0; i < megabytes; i += 1) fs.writeSync(fd, block);
    fs.writeSync(fd, entry("ultima riga, integra."));
  } finally {
    fs.closeSync(fd);
  }
}

describe(`${MARK}`, () => {
  test("un JSONL da 50 MB si valida in meno di 100 ms (testa + coda, non tutto il file)", () => {
    const dir = tempDir();
    const filePath = path.join(dir, "sess-1.jsonl");
    writeBigJsonl(filePath, 50);
    const size = fs.statSync(filePath).size;
    expect(size).toBeGreaterThan(40 * 1024 * 1024);

    const started = performance.now();
    validateJsonlFile(filePath);
    const elapsed = performance.now() - started;
    console.log(
      `[${MARK}] ${(size / 1024 / 1024).toFixed(1)} MB validati in ${elapsed.toFixed(1)} ms`,
    );
    expect(elapsed).toBeLessThan(100);
  });

  test("la coda tagliata a metà riga non produce falsi errori", () => {
    const dir = tempDir();
    const filePath = path.join(dir, "sess-1.jsonl");
    writeBigJsonl(filePath, 2);
    // 2 MB garantiscono che size - 64 KB cada a metà di una riga.
    expect(fs.statSync(filePath).size).toBeGreaterThan(JSONL_HEAD_BYTES * 3);
    expect(() => validateJsonlFile(filePath)).not.toThrow();
  });

  test("header corrotto o mancante → SessionStorageError", () => {
    const dir = tempDir();
    const bad = path.join(dir, "bad.jsonl");
    fs.writeFileSync(bad, "{non-json}\n");
    expect(() => validateJsonlFile(bad)).toThrow(SessionStorageError);

    const notHeader = path.join(dir, "not-header.jsonl");
    fs.writeFileSync(notHeader, `${entry("ciao")}${entry("mondo")}`);
    expect(() => validateJsonlFile(notHeader)).toThrow(/header sessione/);

    const empty = path.join(dir, "empty.jsonl");
    fs.writeFileSync(empty, "");
    expect(() => validateJsonlFile(empty)).toThrow(SessionStorageError);
  });

  test("ultima riga corrotta (crash durante la scrittura) → SessionStorageError", () => {
    const dir = tempDir();
    const filePath = path.join(dir, "tail.jsonl");
    fs.writeFileSync(filePath, `${HEADER}${entry("ok")}${entry("ok")}{"troncato":`);
    expect(() => validateJsonlFile(filePath)).toThrow(/coda/);
  });

  test("una riga corrotta a metà file NON viene letta: si paga 128 KB, non 50 MB", () => {
    const dir = tempDir();
    const filePath = path.join(dir, "middle.jsonl");
    writeBigJsonl(filePath, 3);
    const broken = fs.openSync(filePath, "r+");
    try {
      fs.writeSync(broken, "{rotto}", 1024 * 1024); // 1 MB dentro il file
    } finally {
      fs.closeSync(broken);
    }
    expect(() => validateJsonlFile(filePath)).not.toThrow();
  });

  test("file di una sola riga (header senza newline finale) valido", () => {
    const dir = tempDir();
    const filePath = path.join(dir, "single.jsonl");
    fs.writeFileSync(filePath, JSON.stringify({ type: "session", id: "s" }));
    expect(() => validateJsonlFile(filePath)).not.toThrow();
  });
});
