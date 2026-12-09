import type { BookItem } from "@personal-os/shared/books";
import { resolveClientConfig } from "../config";
import { usageError } from "../errors";
import { GROUP_HELP } from "../help";
import { createApiClient, type FetchLike } from "../http";
import { writeJson, writeLine, type OutputWriters } from "../output";
import {
  assertNoExtraPositionals,
  parseCommandArgs,
  parseNumberArg,
} from "../parse";

const VALID_BOOK_STATUSES = new Set(["read", "to_read", "all"]);

export async function runBooksCommand(
  subArgs: string[],
  writers: OutputWriters,
  fetchImpl?: FetchLike,
): Promise<void> {
  const [subcommand, ...rest] = subArgs;

  if (!subcommand) {
    throw usageError("Sottocomando books mancante.");
  }
  if (subcommand === "--help" || subcommand === "-h") {
    writeLine(GROUP_HELP.books!, writers);
    return;
  }

  if (subcommand === "list") {
    const parsed = parseCommandArgs(rest, {
      status: { type: "string" },
      q: { type: "string" },
      "min-rating": { type: "string" },
    });
    if (parsed.values.help) {
      writeLine(GROUP_HELP.books!, writers);
      return;
    }
    assertNoExtraPositionals(parsed.positionals);

    const status = parsed.values.status?.trim();
    if (status !== undefined && !VALID_BOOK_STATUSES.has(status)) {
      throw usageError(
        `Parametro --status non valido: '${status}' (attesi: read, to_read, all).`,
      );
    }
    const minRating = parseNumberArg(parsed.values["min-rating"], "--min-rating", {
      min: 1,
      max: 10,
    });

    const cfg = resolveClientConfig({ urlFlag: parsed.values.url });
    const api = createApiClient({ baseUrl: cfg.url, token: cfg.token, fetchImpl });
    const books = await api.get<BookItem[]>("/api/books", {
      status,
      q: parsed.values.q,
    });

    const filtered =
      minRating !== undefined
        ? books.filter((b) => b.rating !== null && b.rating >= minRating)
        : books;

    if (parsed.values.json) {
      writeJson(filtered, writers);
    } else if (filtered.length === 0) {
      writeLine("Nessun libro trovato.", writers);
    } else {
      for (const b of filtered) {
        const authors = b.authors.join(", ");
        const rating = b.rating !== null ? ` ★${b.rating}` : "";
        writeLine(`${b.id}\t[${b.status}] ${b.title} — ${authors}${rating}`, writers);
      }
    }
    return;
  }

  throw usageError(`Sottocomando books sconosciuto: '${subcommand}'.`);
}
