import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { db as defaultDb, useLegacyDefaultDb } from "@core/db/client";
import { normalizeUrl } from "../feedParser";
import { briefingSources } from "../schema";
import type { BriefingSourceKind, BriefingSourceTier } from "../types";

/**
 * Seed delle 41 fonti esistenti della skill `rss-feed` nel plugin Briefing (ticket 184).
 *
 * Mappatura decisa nel ticket:
 * - `youtube_xml` → `youtube`; `reddit_rss` / `direct_rss` → `rss`;
 * - `lead` (o `priority: true`) → `important`; `watch` e `normal` → `normal`;
 * - la categoria resta l'etichetta libera della fonte (se c'è).
 *
 * Idempotente: la coppia (istanza, url) è unica, quindi rieseguire il seed salta le
 * fonti già presenti. Le fonti di ogni utente finiscono nella sua istanza di default
 * «Il mio briefing» (`inst-briefing-<userId>`), creata qui se manca (i DB esistenti non
 * hanno la riga: il catalogo delle istanze di default del core non conosce ancora
 * `briefing`).
 */

export const DEFAULT_BRIEFING_INSTANCE_NAME = "Il mio briefing";
export const DEFAULT_BRIEFING_APP_ID = "briefing";
export const DEFAULT_BRIEFING_AGENT_ID = "curator";

export type BriefingSeedDatabase = typeof defaultDb;

/** Voce di `~/.agents/skills/rss-feed/feeds.json`. */
export interface SkillFeedEntry {
  id?: string;
  name?: string;
  url?: string;
  category?: string;
  type?: string;
  priority?: boolean | number | string | null;
  active?: boolean;
  added_at?: string;
}

export interface MappedSkillFeed {
  feedId: string | null;
  name: string;
  url: string;
  kind: BriefingSourceKind;
  tier: BriefingSourceTier;
  category: string | null;
  active: boolean;
  addedAt: Date;
}

export interface ImportBriefingFeedsOptions {
  instanceId: string;
  feeds: readonly SkillFeedEntry[];
  now?: Date;
}

export interface ImportBriefingFeedsSummary {
  total: number;
  imported: number;
  skipped: number;
}

export interface SeedBriefingSourcesResult {
  feedsPath: string;
  totalFeeds: number;
  instances: Array<{
    instanceId: string;
    userId?: string;
    imported: number;
    skipped: number;
  }>;
}

export function defaultFeedsPath(): string {
  const override = process.env.BRIEFING_FEEDS_PATH?.trim();
  if (override) return path.resolve(override);
  return path.join(os.homedir(), ".agents", "skills", "rss-feed", "feeds.json");
}

/** Legge il file `feeds.json` della skill e verifica che sia un elenco. */
export function readFeedsFile(feedsPath: string): SkillFeedEntry[] {
  const raw = fs.readFileSync(feedsPath, "utf8");
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error(`[briefing seed] ${feedsPath} non contiene un array di fonti`);
  }
  return parsed as SkillFeedEntry[];
}

/** `lead` / `true` → `important`; `watch`, `normal` e `false` → `normal`. */
export function feedTierOf(
  priority: SkillFeedEntry["priority"],
): BriefingSourceTier {
  if (priority === true || priority === 1) return "important";
  if (typeof priority === "string") {
    const normalized = priority.trim().toLowerCase();
    if (normalized === "lead" || normalized === "true" || normalized === "1") {
      return "important";
    }
  }
  return "normal";
}

export function feedKindOf(entry: SkillFeedEntry): BriefingSourceKind {
  const type = (entry.type ?? "").trim().toLowerCase();
  if (type === "youtube_xml") return "youtube";
  if (type === "reddit_rss" || type === "direct_rss") return "rss";
  // Difensivo: un feed XML di canale YouTube è riconoscibile anche dall'URL.
  if (
    typeof entry.url === "string" &&
    /youtube\.com\/(?:feeds\/videos\.xml|@)/i.test(entry.url)
  ) {
    return "youtube";
  }
  return "rss";
}

/** Converte una voce della skill nella riga del Briefing (o `null` se l'URL non è valido). */
export function mapSkillFeed(
  entry: SkillFeedEntry,
  options: { now?: Date } = {},
): MappedSkillFeed | null {
  const url = normalizeUrl(entry.url);
  if (!url) return null;

  const rawName = typeof entry.name === "string" ? entry.name.trim() : "";
  const name = rawName || url;
  const category =
    typeof entry.category === "string" && entry.category.trim().length > 0
      ? entry.category.trim()
      : null;

  let addedAt = options.now ?? new Date();
  if (typeof entry.added_at === "string") {
    const parsed = new Date(entry.added_at);
    if (Number.isFinite(parsed.getTime())) addedAt = parsed;
  }

  return {
    feedId: typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : null,
    name,
    url,
    kind: feedKindOf(entry),
    tier: feedTierOf(entry.priority),
    category,
    active: entry.active !== false,
    addedAt,
  };
}

function findExistingSource(
  db: BriefingSeedDatabase,
  instanceId: string,
  url: string,
): boolean {
  return Boolean(
    db
      .select({ id: briefingSources.id })
      .from(briefingSources)
      .where(
        and(
          eq(briefingSources.instanceId, instanceId),
          eq(briefingSources.url, url),
        ),
      )
      .get(),
  );
}

export function importBriefingFeeds(
  db: BriefingSeedDatabase,
  options: ImportBriefingFeedsOptions,
): ImportBriefingFeedsSummary {
  let imported = 0;
  let skipped = 0;

  db.transaction((tx) => {
    for (const entry of options.feeds) {
      const mapped = mapSkillFeed(entry, {
        ...(options.now ? { now: options.now } : {}),
      });
      if (!mapped) {
        skipped += 1;
        continue;
      }
      if (findExistingSource(tx as unknown as BriefingSeedDatabase, options.instanceId, mapped.url)) {
        skipped += 1;
        continue;
      }
      const inserted = tx
        .insert(briefingSources)
        .values({
          id: crypto.randomUUID(),
          instanceId: options.instanceId,
          name: mapped.name,
          url: mapped.url,
          kind: mapped.kind,
          tier: mapped.tier,
          category: mapped.category,
          active: mapped.active,
          addedAt: mapped.addedAt,
          lastFetchAt: null,
          etag: null,
          lastModified: null,
        })
        .onConflictDoNothing()
        .returning({ id: briefingSources.id })
        .get();
      if (inserted) imported += 1;
      else skipped += 1;
    }
  });

  return { total: options.feeds.length, imported, skipped };
}

/**
 * Crea (se manca) l'istanza di default «Il mio briefing» dell'utente, con il Curatore
 * come agente e l'utente come titolare. Idempotente. Le tabelle sono del Core e qui si
 * scrivono solo con SQL parametrizzato (il seed gira fuori dal core, sul DB legacy).
 */
export function ensureDefaultBriefingInstance(
  db: BriefingSeedDatabase,
  params: { userId: string; now?: Date },
): string {
  const instanceId = `inst-briefing-${params.userId}`;
  const now = params.now ?? new Date();
  db.run(sql`
    INSERT INTO instances (id, app_id, name, created_at)
    VALUES (${instanceId}, ${DEFAULT_BRIEFING_APP_ID}, ${DEFAULT_BRIEFING_INSTANCE_NAME}, ${now.getTime()})
    ON CONFLICT (id) DO NOTHING
  `);
  db.run(sql`
    INSERT INTO instance_agents (instance_id, agent_id, name, sort)
    VALUES (${instanceId}, ${DEFAULT_BRIEFING_AGENT_ID}, NULL, 0)
    ON CONFLICT DO NOTHING
  `);
  db.run(sql`
    INSERT INTO instance_members (instance_id, user_id, role)
    VALUES (${instanceId}, ${params.userId}, 'owner')
    ON CONFLICT DO NOTHING
  `);
  return instanceId;
}

export interface SeedBriefingOptions {
  feeds: readonly SkillFeedEntry[];
  /** Se presente, importa in questa istanza già esistente (nessuna istanza creata). */
  instanceId?: string;
  /** Limita la creazione delle istanze di default a questo utente. */
  userId?: string;
  now?: Date;
}

/**
 * Importa le fonti in una istanza esplicita oppure, per ogni utente del DB, nella sua
 * istanza di default «Il mio briefing».
 */
export function seedBriefingSources(
  db: BriefingSeedDatabase,
  options: SeedBriefingOptions,
): SeedBriefingSourcesResult {
  const now = options.now ?? new Date();
  const instances: SeedBriefingSourcesResult["instances"] = [];

  if (options.instanceId) {
    const summary = importBriefingFeeds(db, {
      instanceId: options.instanceId,
      feeds: options.feeds,
      now,
    });
    instances.push({
      instanceId: options.instanceId,
      imported: summary.imported,
      skipped: summary.skipped,
    });
    return { feedsPath: "", totalFeeds: options.feeds.length, instances };
  }

  const users = options.userId
    ? [{ id: options.userId }]
    : db.all<{ id: string }>(sql`SELECT id FROM user ORDER BY id`);

  for (const user of users) {
    const instanceId = ensureDefaultBriefingInstance(db, {
      userId: user.id,
      now,
    });
    const summary = importBriefingFeeds(db, {
      instanceId,
      feeds: options.feeds,
      now,
    });
    instances.push({
      instanceId,
      userId: user.id,
      imported: summary.imported,
      skipped: summary.skipped,
    });
  }

  return { feedsPath: "", totalFeeds: options.feeds.length, instances };
}

function parseCliArgs(argv: string[]): {
  feedsPath: string;
  instanceId?: string;
  userId?: string;
} {
  let feedsPath = defaultFeedsPath();
  let instanceId: string | undefined;
  let userId: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === undefined) continue;
    if (arg === "--feeds") {
      feedsPath = path.resolve(argv[i + 1] ?? "");
      i += 1;
    } else if (arg.startsWith("--feeds=")) {
      feedsPath = path.resolve(arg.slice("--feeds=".length));
    } else if (arg === "--instance") {
      instanceId = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--instance=")) {
      instanceId = arg.slice("--instance=".length);
    } else if (arg === "--user") {
      userId = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--user=")) {
      userId = arg.slice("--user=".length);
    }
  }
  return {
    feedsPath,
    ...(instanceId ? { instanceId } : {}),
    ...(userId ? { userId } : {}),
  };
}

if (import.meta.main) {
  const args = parseCliArgs(process.argv.slice(2));
  if (!fs.existsSync(args.feedsPath)) {
    console.error(`[briefing seed] File fonti non trovato: ${args.feedsPath}`);
    process.exit(1);
  }
  const feeds = readFeedsFile(args.feedsPath);
  const handle = useLegacyDefaultDb();
  const result = seedBriefingSources(handle.db, {
    feeds,
    ...(args.instanceId ? { instanceId: args.instanceId } : {}),
    ...(args.userId ? { userId: args.userId } : {}),
  });

  if (result.instances.length === 0) {
    console.warn(
      "[briefing seed] Nessun utente nel DB: nessuna istanza «Il mio briefing» creata. " +
        "Usa --instance <id> per un'istanza esistente.",
    );
  } else {
    for (const entry of result.instances) {
      console.log(
        `[briefing seed] ${entry.instanceId}: importate ${entry.imported}/${result.totalFeeds} fonti` +
          ` (già presenti o scartate: ${entry.skipped})`,
      );
    }
  }
}
