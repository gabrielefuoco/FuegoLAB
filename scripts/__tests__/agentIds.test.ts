// I manifest web importano React/Radix: senza un `document` già registrato, React DOM
// resta inizializzato senza DOM e gli effetti (e il polling) delle suite successive non
// partono più. Stesso rimedio di `commandPalette.test.tsx`.
import "../../web/src/core/ui/__tests__/dom";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, test } from "bun:test";
import { REPO_ROOT, discoverPlugins } from "../gen-plugin-registry";

/**
 * Gli agenti di un'app sono dichiarati **due volte**: nel manifest web di ogni plugin e
 * nella definizione server (`defineBackendApp({ agents })`). Il server è l'unico che conta
 * davvero: `POST /api/apps/<app>/chats` valida `agentId` contro `appDef.agents` e risponde
 * `VALIDATION` se l'id non c'è.
 *
 * Un id presente **solo** nel manifest è quindi un bottone che non funziona: il rail degli
 * agenti (ticket 158) lo disegna, l'utente lo preme, la chat non nasce. Questo test
 * confronta i due elenchi per **ogni** plugin scoperto, così il caso non arriva a schermo.
 *
 * Non si può provare con una POST vera qui: buona parte dei plugin apre servizi e un DB al
 * momento della richiesta. L'uguaglianza degli insiemi è la stessa condizione che quella
 * validazione esprime.
 */
describe("agenti: manifest web ↔ definizione server", () => {
  const plugin = discoverPlugins().filter((found) => found.hasWeb && found.hasServer);

  test("ci sono plugin da controllare (il test non passa per vuoto)", () => {
    expect(plugin.length).toBeGreaterThan(0);
  });

  for (const found of plugin) {
    test(`${found.dirName}: gli stessi id, nello stesso ordine logico`, async () => {
      const web = (await import(
        pathToFileURL(path.join(REPO_ROOT, "plugins", found.dirName, "web", "index.ts")).href
      )) as { default?: { id?: string; agents?: Array<{ id?: string }> } };
      const server = (await import(
        pathToFileURL(path.join(REPO_ROOT, "plugins", found.dirName, "server", "index.ts")).href
      )) as { default?: { id?: string; agents?: Record<string, unknown> } };

      const manifest = web.default;
      const app = server.default;
      if (!manifest?.agents || !app?.agents) {
        throw new Error(
          `plugins/${found.dirName}: serve un manifest web con \`agents\` e una definizione server con \`agents\``,
        );
      }

      expect(manifest.id).toBe(app.id);
      const dalManifest = manifest.agents.map((agent) => agent.id).sort();
      const dalServer = Object.keys(app.agents).sort();
      // Un id solo nel manifest = `POST /chats` → 400 VALIDATION; uno solo nel server =
      // un agente che nessuno può scegliere.
      expect(dalManifest).toEqual(dalServer);
    });
  }
});
