import fs from "node:fs";

// bookHitlRenderers: riga con copertina → ListRow (leading + title + subtitle)
{
  const p = "plugins/books/web/hitl/bookHitlRenderers.tsx";
  let s = fs.readFileSync(p, "utf8");
  s = s.replace(
    `          <button
            key={alt.externalId ?? \`\${alt.title}-\${idx}\`}
            type="button"
            onClick={() => handleSelectEdition(alt)}
            className="flex w-full items-center gap-3 py-3 text-left transition-colors hover:bg-elevated"
          >
            <BookCoverThumb
              src={alt.coverUrl}
              title={alt.title}
              sizeClass="h-14 w-10"
              iconClass="h-4 w-4"
            />
            <div className="min-w-0 flex-1">
              <div className="truncate text-body font-medium text-primary">
                {alt.title}
              </div>
              <div className="truncate text-meta text-secondary">
                {alt.authors.join(", ") || t("books.unknownAuthor")}
                {alt.publishedYear ? \` · \${alt.publishedYear}\` : ""}
              </div>
              {alt.isbn13 && (
                <div className="mt-0.5 text-micro tabular-nums text-muted">
                  {t("books.isbnLabel", { isbn: alt.isbn13 })}
                </div>
              )}
            </div>
          </button>`,
    `          <ListRow
            key={alt.externalId ?? \`\${alt.title}-\${idx}\`}
            onClick={() => handleSelectEdition(alt)}
            leading={
              <BookCoverThumb
                src={alt.coverUrl}
                title={alt.title}
                sizeClass="h-14 w-10"
                iconClass="h-4 w-4"
              />
            }
            title={alt.title}
            subtitle={
              <>
                {alt.authors.join(", ") || t("books.unknownAuthor")}
                {alt.publishedYear ? \` · \${alt.publishedYear}\` : ""}
              </>
            }
          />`,
  );
  if (!s.includes("<ListRow")) throw new Error("ListRow non inserito");
  const importUi = /import \{([^}]+)\} from "@\/core\/ui";/.exec(s);
  if (importUi) s = s.replace(importUi[0], `import {${importUi[1].replace(/\s+$/, "")}, ListRow } from "@/core/ui";`);
  else s = s.replace(/import \{ t \} from "@\/core\/i18n\/strings.it";/, `import { t } from "@/core/i18n/strings.it";\nimport { ListRow } from "@/core/ui";`);
  fs.writeFileSync(p, s);
  console.log("books HITL: riga edizioni → ListRow");
}
