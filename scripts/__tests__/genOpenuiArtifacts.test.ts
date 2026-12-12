import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { buildArtifacts } from "../gen-openui-artifacts";

/**
 * Allineamento degli artefatti OpenUI (stessa regola del registry dei plugin).
 *
 * Gli artefatti sono **committati** perché il server non deve importare React né generare
 * prompt a runtime: qui si rigenerano in memoria e si confrontano coi file su disco.
 * Se qualcuno cambia libreria, esempi o opzioni senza rigenerare, il test lo dice.
 *
 * Le guardie sui limiti non sono decorative: il prompt è passato da 36.000 caratteri a
 * 272 spostando tutto in una skill, e questo vantaggio va difeso da regressioni silenziose.
 */
const REPO_ROOT = path.resolve(import.meta.dir, "..", "..");
// Gli artefatti stanno in `shared/src/` perché `@fuegolab/shared/*` mappa lì.
const OUT = path.join(REPO_ROOT, "shared", "src", "openui");
const files = buildArtifacts();

describe("artefatti OpenUI", () => {
  for (const [relativo, contenuto] of Object.entries(files)) {
    test(`${relativo} è allineato alla libreria`, () => {
      const suDisco = fs.readFileSync(path.join(OUT, relativo), "utf8");
      expect(
        suDisco,
        `${relativo} non corrisponde alla libreria: esegui \`bun run openui:gen\` e committa.`,
      ).toBe(contenuto);
    });
  }

  test("non resta il vecchio prompt piatto", () => {
    expect(fs.existsSync(path.join(OUT, "chat.prompt.ts"))).toBe(false);
  });

  test("lo schema contiene tutto: valida anche i messaggi già salvati", () => {
    const schema = JSON.parse(files["chat.json-schema.json"]!) as {
      properties?: Record<string, unknown>;
    };
    const nomi = Object.keys(schema.properties ?? {});
    expect(nomi.length).toBe(84);
    // `TextCallout` è fuori dal vocabolario ma dentro il contratto: una chat vecchia che
    // lo usa deve continuare a essere valida.
    expect(nomi).toContain("TextCallout");
  });

  test("il vocabolario non offre il doppione del callout", () => {
    const content = files["skill/references/callout.md"]!;
    expect(content).toContain("Callout(");
    expect(content).not.toContain("TextCallout");
  });

  test("ogni componente del vocabolario ha la sua riga di firma, in un solo file", () => {
    const vocabolario = Object.keys(
      JSON.parse(files["chat.spec.json"]!).components as Record<string, unknown>,
    );
    expect(vocabolario.length).toBe(83);

    const guide = Object.entries(files)
      .filter(([rel]) => rel.startsWith("skill/references/") && !rel.endsWith("index.md"))
      .flatMap(([rel, contenuto]) =>
        [...contenuto.matchAll(/^([A-Z][A-Za-z0-9]*)\s*\(/gm)].map((m) => ({
          nome: m[1]!,
          file: rel.replace("skill/references/", ""),
        })),
      );

    for (const nome of vocabolario) {
      const dove = guide.filter((g) => g.nome === nome);
      expect(dove.length, `${nome}: ${dove.length} guide (deve essere esattamente 1)`).toBe(1);
    }
  });

  test("l'indice mappa ogni componente al suo file", () => {
    const indice = files["skill/references/index.md"]!;
    const vocabolario = Object.keys(
      JSON.parse(files["chat.spec.json"]!).components as Record<string, unknown>,
    );
    for (const nome of vocabolario) {
      expect(indice, `${nome} manca dall'indice`).toContain(`| \`${nome}\` |`);
    }
  });

  test("le guide sono piccole: ognuna si legge da sola", () => {
    // Le guide per compito, non il contratto: `verification.md` è una checklist da leggere
    // tutta insieme prima di consegnare un widget complesso, e sta fuori dal preset minimo.
    const contratto = ["index.md", "verification.md", "examples.md", "rules.md", "actions.md", "inline-mode.md", "functions.md"];
    const guide = Object.entries(files).filter(
      ([rel]) => rel.startsWith("skill/references/") && !contratto.some((c) => rel.endsWith(c)),
    );
    expect(guide.length).toBeGreaterThan(15);
    for (const [rel, contenuto] of guide) {
      expect(contenuto.length, `${rel} è lunga: non si può leggere a pezzi`).toBeLessThan(2600);
    }
  });

  test("il preambolo nel system prompt resta sotto i 600 caratteri", () => {
    const valore = /WIDGET_PREAMBLE = "(.*)";/s.exec(files["preamble.ts"]!)?.[1] ?? "";
    expect(valore.length).toBeGreaterThan(0);
    expect(valore.length).toBeLessThan(600);
  });

  test("SKILL.md ha il frontmatter che il loader del Pi SDK si aspetta", () => {
    const skill = files["skill/SKILL.md"]!;
    // Il nome è `widget`: `openui` collideva con la skill personale dell'utente.
    expect(skill.startsWith("---\nname: widget\n")).toBe(true);
    expect(skill).toContain("\ndescription: ");
    expect(skill).toContain("## Minimal syntax");
    // La soglia difende il vantaggio vero: `SKILL.md` si legge **intero** a ogni widget, le
    // firme stanno nelle reference. Con `Query()` accesa e la regola sui dati freschi cresce
    // di ~1.100 caratteri: resta una lettura sola.
    expect(skill.length).toBeLessThan(5000);
  });

  test("la skill spiega Query() ma non le scritture: nessuna Mutation", () => {
    const tutto = Object.values(files).join("\n");
    expect(files["skill/references/query.md"]).toContain("Query(");
    // Il plugin non dichiara `actions`: un `Mutation()` non avrebbe nessuno da chiamare.
    expect(tutto).not.toContain("Mutation — Write Operations");
    expect(files["skill/references/query.md"]!.length).toBeLessThan(1500);
    // I nomi delle query sono del plugin, non della skill globale: qui non compaiono.
    expect(tutto).not.toContain('"library"');
  });

  test("le rotte frequenti stanno in SKILL.md, il resto nell'indice", () => {
    const skill = files["skill/SKILL.md"]!;
    // Le guide che si usano spesso devono essere raggiungibili senza un grep.
    for (const file of ["tela.md", "kpi.md", "tabella.md", "grafico-cartesiano.md", "form.md"]) {
      expect(skill, `${file} non è nella tabella di routing`).toContain(`references/${file}`);
    }
    // Le altre si trovano dall'indice, che è citato esplicitamente.
    expect(skill).toContain("references/index.md");
    expect(files["skill/references/index.md"]!.length).toBeGreaterThan(1000);
  });

  test("ogni reference resta leggibile in un colpo (sotto 8k caratteri)", () => {
    for (const [relativo, contenuto] of Object.entries(files)) {
      if (!relativo.startsWith("skill/references/")) continue;
      expect(contenuto.length, `${relativo} è troppo lungo per una lettura sola`).toBeLessThan(
        8000,
      );
    }
  });

  test("contiene il contratto testo/widget e la verifica finale", () => {
    expect(files["skill/references/inline-mode.md"]).toBeDefined();
    expect(files["skill/references/verification.md"]).toBeDefined();
    expect(files["skill/references/verification.md"]!.length).toBeGreaterThan(1000);
    // La regola che ci siamo dati: nessun dato inventato, e niente Query in questa fase.
    const tutto = Object.values(files).join("\n");
    expect(tutto).not.toContain("realistic/plausible");
    expect(files["skill/SKILL.md"]).toContain("Never invent data");
  });
});
