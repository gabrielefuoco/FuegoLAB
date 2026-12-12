import fs from "node:fs";
const p = "web/src/core/workspace/WorkspaceFilesSheet.tsx";
let s = fs.readFileSync(p, "utf8");

s = s.replace(
  `            <button
              type="button"
              onClick={goUp}
              className="inline-flex h-8 items-center gap-1 rounded-full bg-elevated px-2.5 text-meta text-secondary hover:text-primary"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              {t("files.up")}
            </button>`,
  `            <Button
              size="sm"
              variant="secondary"
              onClick={goUp}
              leadingIcon={<ArrowLeft className="h-3.5 w-3.5" />}
            >
              {t("files.up")}
            </Button>`,
);

s = s.replace(
  `          <button
            type="button"
            onClick={() => {
              void load(path);
              void refreshUsage();
            }}
            aria-label={t("files.refresh")}
            title={t("files.refresh")}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-elevated text-secondary hover:text-primary"
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
          </button>`,
  `          <IconButton
            size="sm"
            variant="ghost"
            onClick={() => {
              void load(path);
              void refreshUsage();
            }}
            aria-label={t("files.refresh")}
            title={t("files.refresh")}
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
          </IconButton>`,
);

s = s.replace(
  `          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-accent-soft px-3 text-meta font-medium text-accent hover:opacity-90"
          >
            <Upload className="h-3.5 w-3.5" />
            {t("files.upload")}
          </button>`,
  `          <Button
            size="sm"
            variant="secondary"
            onClick={() => inputRef.current?.click()}
            leadingIcon={<Upload className="h-3.5 w-3.5" />}
          >
            {t("files.upload")}
          </Button>`,
);

fs.writeFileSync(p, s);
console.log("files: 3 bottoni");
