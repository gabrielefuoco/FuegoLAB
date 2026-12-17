import fs from "node:fs";
import path from "node:path";
import type { Database } from "bun:sqlite";
import { safeResolveUnder } from "../pi/paths";

/**
 * Gli artefatti di prima del ticket 182 erano **spec di widget** fissate in tabella
 * (`user_id`, `app_id`, `scope`, `library`, `spec`, `pinned_at`). Adesso un artefatto è un
 * **documento** del workspace: questo passo le converte — un file markdown per riga, con la
 * fence `openui-lang` dentro, nel workspace dell'istanza — e registra il file in `artifacts`.
 *
 * Gira subito dopo `migrate()` (stessa sequenza di `migrateWorkspacesToInstances`, ticket
 * 170): il migrator SQL non scrive file su disco. La migration 0020 parcheggia le vecchie
 * righe in `artifacts_legacy`; qui si drenano e la tabella parcheggiata sparisce quando non
 * resta niente da convertire.
 *
 * **Niente va perso**: una riga senza un'istanza a cui appartenere resta in
 * `artifacts_legacy` (e si riprova al prossimo avvio). È idempotente: il path di ogni
 * documento è deterministico (`widgets/<titolo>-<id8>.md`) e l'inserimento è un
 * `ON CONFLICT DO NOTHING` su `(instance_id, path)`.
 */

export interface LegacyArtifactMigrationReport {
  /** Righe convertite in documento + riga in `artifacts`. */
  migrated: number;
  /** Righe che non si sono potute convertire (nessuna istanza): restano parcheggiate. */
  skipped: number;
  /** Istanze toccate. */
  instances: number;
}

interface LegacyArtifactRow {
  id: string;
  user_id: string;
  app_id: string;
  chat_id: string | null;
  title: string;
  spec: string;
  pinned_at: number;
  updated_at: number;
}

function tableExists(sqlite: Database, name: string): boolean {
  const row = sqlite
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(name) as { name?: string } | null;
  return Boolean(row?.name);
}

/** Lo slug del nome file: minuscole, lettere/numeri/trattini, niente sorprese su disco. */
export function slugifyArtifactTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "artefatto";
}

/** `widgets/<titolo>-<id8>.md`: stabile fra un avvio e l'altro (riprova idempotente). */
export function legacyArtifactPath(row: { id: string; title: string }): string {
  return `widgets/${slugifyArtifactTitle(row.title)}-${row.id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8)}.md`;
}

/** Il documento markdown: frontmatter minimo, titolo, e la spec nella fence `openui-lang`. */
export function legacyArtifactDocument(row: {
  title: string;
  spec: string;
  pinned_at: number;
}): string {
  const date = new Date(row.pinned_at).toISOString().slice(0, 10);
  const title = JSON.stringify(row.title);
  return [
    "---",
    `title: ${title}`,
    `date: ${date}`,
    "---",
    "",
    `# ${row.title}`,
    "",
    "```openui-lang",
    row.spec,
    "```",
    "",
  ].join("\n");
}

/**
 * L'istanza a cui apparteneva la riga: quella della chat che l'ha generata, altrimenti
 * l'istanza di default dell'utente per quell'app, altrimenti la prima istanza dell'app di
 * cui l'utente è titolare (o membro). `null` = non c'è un posto dove metterlo.
 */
function resolveLegacyInstance(
  sqlite: Database,
  row: Pick<LegacyArtifactRow, "app_id" | "user_id" | "chat_id">,
): string | null {
  const exists = (instanceId: string | null | undefined): string | null => {
    if (!instanceId) return null;
    const found = sqlite
      .query("SELECT id FROM instances WHERE id = ?")
      .get(instanceId) as { id?: string } | null;
    return found?.id ?? null;
  };

  if (row.chat_id) {
    const chat = sqlite
      .query("SELECT instance_id FROM chat_sessions WHERE id = ?")
      .get(row.chat_id) as { instance_id?: string | null } | null;
    const fromChat = exists(chat?.instance_id);
    if (fromChat) return fromChat;
  }

  const byDefaultId = exists(`inst-${row.app_id}-${row.user_id}`);
  if (byDefaultId) return byDefaultId;

  const owned = sqlite
    .query(
      `SELECT i.id AS id FROM instances i
       JOIN instance_members m ON m.instance_id = i.id AND m.user_id = ? AND m.role = 'owner'
       WHERE i.app_id = ?
       ORDER BY i.created_at ASC, i.id ASC LIMIT 1`,
    )
    .get(row.user_id, row.app_id) as { id?: string } | null;
  if (owned?.id) return owned.id;

  const member = sqlite
    .query(
      `SELECT i.id AS id FROM instances i
       JOIN instance_members m ON m.instance_id = i.id AND m.user_id = ?
       WHERE i.app_id = ?
       ORDER BY i.created_at ASC, i.id ASC LIMIT 1`,
    )
    .get(row.user_id, row.app_id) as { id?: string } | null;
  return member?.id ?? null;
}

export function migrateLegacyArtifacts(
  sqlite: Database,
  dataDir: string,
  log: (message: string) => void = () => {},
): LegacyArtifactMigrationReport {
  const report: LegacyArtifactMigrationReport = { migrated: 0, skipped: 0, instances: 0 };
  if (!tableExists(sqlite, "artifacts_legacy")) return report;
  if (!tableExists(sqlite, "instances") || !tableExists(sqlite, "artifacts")) return report;

  const rows = sqlite
    .query(
      `SELECT id, user_id, app_id, chat_id, title, spec, pinned_at, updated_at
       FROM artifacts_legacy ORDER BY pinned_at ASC, id ASC`,
    )
    .all() as LegacyArtifactRow[];

  const touched = new Set<string>();
  const deleteLegacy = sqlite.query("DELETE FROM artifacts_legacy WHERE id = ?");
  const insertArtifact = sqlite.query(
    `INSERT INTO artifacts
       (id, instance_id, app_id, path, kind, title, created_by_kind, created_by, chat_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'md', ?, 'user', ?, ?, ?, ?)
     ON CONFLICT (instance_id, path) DO NOTHING`,
  );

  let failed = false;
  for (const row of rows) {
    const instanceId = resolveLegacyInstance(sqlite, row);
    if (!instanceId) {
      report.skipped += 1;
      continue;
    }

    const relative = legacyArtifactPath(row);
    let absolute: string;
    try {
      absolute = safeResolveUnder(
        safeResolveUnder(path.resolve(dataDir), "workspaces"),
        instanceId,
        ...relative.split("/"),
      );
    } catch {
      report.skipped += 1;
      continue;
    }

    try {
      fs.mkdirSync(path.dirname(absolute), { recursive: true });
      fs.writeFileSync(absolute, legacyArtifactDocument(row), "utf8");
      insertArtifact.run(
        row.id,
        instanceId,
        row.app_id,
        relative,
        row.title,
        row.user_id,
        row.chat_id,
        row.pinned_at,
        row.updated_at,
      );
      deleteLegacy.run(row.id);
      report.migrated += 1;
      touched.add(instanceId);
    } catch (error) {
      failed = true;
      report.skipped += 1;
      log(
        `[artifacts] riga ${row.id} non convertita: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  report.instances = touched.size;
  if (report.migrated > 0) {
    log(
      `[artifacts] ${report.migrated} artefatti (spec di widget) convertiti in documenti in ${report.instances} istanze.`,
    );
  }

  // La tabella parcheggiata sparisce solo quando è vuota: se una riga non ha trovato
  // un'istanza (o un errore l'ha lasciata indietro) si riprova al prossimo avvio.
  if (!failed) {
    const left = sqlite
      .query("SELECT COUNT(*) AS count FROM artifacts_legacy")
      .get() as { count?: number } | null;
    if ((left?.count ?? 0) === 0) {
      sqlite.exec("DROP TABLE `artifacts_legacy`");
    }
  }

  return report;
}
