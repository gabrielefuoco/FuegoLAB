import fs from "node:fs";
const p = "web/src/core/workspace/WorkspaceSkillsSheet.tsx";
let s = fs.readFileSync(p, "utf8");

s = s.replace(
  `                <button
                  type="button"
                  onClick={() => createNew(newName)}
                  className="inline-flex h-8 items-center rounded-full bg-accent px-3 text-meta font-medium text-accent-fg"
                >
                  {t("common.save")}
                </button>`,
  `                <Button size="sm" onClick={() => createNew(newName)}>
                  {t("common.save")}
                </Button>`,
);

s = s.replace(
  `              <button
                type="button"
                onClick={() => {
                  setSelected(null);
                  setNewName(null);
                }}
                className="inline-flex h-8 items-center rounded-full bg-elevated px-3 text-meta text-secondary hover:text-primary"
              >
                {t("common.cancel")}
              </button>`,
  `              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setSelected(null);
                  setNewName(null);
                }}
              >
                {t("common.cancel")}
              </Button>`,
);

s = s.replace(
  `              <button
                type="button"
                disabled={busy || draft.trim().length === 0}
                onClick={() => void handleSave()}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-accent px-4 text-meta font-medium text-accent-fg disabled:opacity-40"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {t("common.save")}
              </button>`,
  `              <Button
                size="sm"
                loading={busy}
                disabled={busy || draft.trim().length === 0}
                onClick={() => void handleSave()}
              >
                {t("common.save")}
              </Button>`,
);

fs.writeFileSync(p, s);
console.log("skills: 3 bottoni");
