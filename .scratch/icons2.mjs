import fs from "node:fs";

// AppWorkspace: due icone che sono esattamente IconButton size="sm"
{
  const p = "web/src/core/layout/AppWorkspace.tsx";
  let s = fs.readFileSync(p, "utf8");
  s = s.replace(
    `            <button
              type="button"
              onClick={state.toggleFullscreen}
              aria-pressed={state.fullscreen}
              title={
                state.fullscreen
                  ? t("common.shrinkHint")
                  : t("common.expandHint")
              }
              aria-label={
                state.fullscreen ? t("common.shrink") : t("common.expand")
              }
              className="flex h-8 w-8 items-center justify-center rounded-full bg-elevated text-secondary transition-colors hover:text-primary"
            >
              {state.fullscreen ? (
                <Minimize2 className="h-4 w-4" />
              ) : (
                <Maximize2 className="h-4 w-4" />
              )}
            </button>`,
    `            <IconButton
              size="sm"
              variant="secondary"
              onClick={state.toggleFullscreen}
              aria-pressed={state.fullscreen}
              title={state.fullscreen ? t("common.shrinkHint") : t("common.expandHint")}
              aria-label={state.fullscreen ? t("common.shrink") : t("common.expand")}
            >
              {state.fullscreen ? (
                <Minimize2 className="h-4 w-4" />
              ) : (
                <Maximize2 className="h-4 w-4" />
              )}
            </IconButton>`,
  );
  s = s.replace(
    `          <button
            type="button"
            onClick={state.close}
            aria-label={t("common.close")}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-elevated text-secondary transition-colors hover:text-primary"
          >
            <X className="h-4 w-4" />
          </button>`,
    `          <IconButton
            size="sm"
            variant="secondary"
            onClick={state.close}
            aria-label={t("common.close")}
          >
            <X className="h-4 w-4" />
          </IconButton>`,
  );
  s = s.replace(`import { Chip } from "@/core/ui";`, `import { Chip, IconButton } from "@/core/ui";`);
  fs.writeFileSync(p, s);
  console.log("AppWorkspace: 2 icone");
}
