import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { OPENUI_SKILL_FILES } from "@fuegolab/shared/openui";
import { OPENUI_SKILL_DIRNAME, seedOpenUiSkill } from "../openuiSkill";

const dirs: string[] = [];

function workspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openui-skill-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("seedOpenUiSkill", () => {
  test("scrive la skill nel workspace, dove il loader la scopre", () => {
    const ws = workspace();
    const result = seedOpenUiSkill(ws);

    expect(result.error).toBeUndefined();
    expect(result.written).toBe(Object.keys(OPENUI_SKILL_FILES).length);

    const skillFile = path.join(ws, "skills", OPENUI_SKILL_DIRNAME, "SKILL.md");
    expect(fs.existsSync(skillFile)).toBe(true);
    // Il frontmatter è ciò che il Pi SDK legge per nome e descrizione.
    expect(fs.readFileSync(skillFile, "utf8").startsWith("---\nname: openui\n")).toBe(true);
  });

  test("è idempotente: la seconda volta non scrive niente", () => {
    const ws = workspace();
    seedOpenUiSkill(ws);
    const second = seedOpenUiSkill(ws);

    expect(second.written).toBe(0);
    expect(second.unchanged).toBe(Object.keys(OPENUI_SKILL_FILES).length);
  });

  test("aggiorna solo i file cambiati (es. dopo un aggiornamento del pacchetto)", () => {
    const ws = workspace();
    seedOpenUiSkill(ws);

    const modified = path.join(ws, "skills", OPENUI_SKILL_DIRNAME, "references/rules.md");
    fs.writeFileSync(modified, "modificato a mano");

    const third = seedOpenUiSkill(ws);
    expect(third.written).toBe(1);
    expect(fs.readFileSync(modified, "utf8")).toContain("Regole e vincoli");
  });

  test("aggiorna anche con un path relativo che contiene .. (bug Bun/Windows)", () => {
    const ws = workspace();
    seedOpenUiSkill(ws);

    // Questa era la regressione: `mkdirSync(recursive)` su un path con ".." sollevava
    // EEXIST e la skill restava quella vecchia, con solo un warning nel log.
    const relativo = path.relative(process.cwd(), ws);
    expect(relativo.startsWith("..")).toBe(true);

    const secondo = seedOpenUiSkill(relativo);
    expect(secondo.error).toBeUndefined();
    expect(secondo.written).toBe(0);
    expect(secondo.unchanged).toBe(Object.keys(OPENUI_SKILL_FILES).length);
  });

  test("senza workspace non fa niente e non lancia", () => {
    expect(seedOpenUiSkill(undefined)).toEqual({ written: 0, unchanged: 0 });
  });

  test("non tocca i file dell'utente fuori dalla cartella della skill", () => {
    const ws = workspace();
    const notes = path.join(ws, "notes");
    fs.mkdirSync(notes, { recursive: true });
    fs.writeFileSync(path.join(notes, "mia-nota.md"), "contenuto mio");

    seedOpenUiSkill(ws);

    expect(fs.readFileSync(path.join(notes, "mia-nota.md"), "utf8")).toBe("contenuto mio");
  });
});
