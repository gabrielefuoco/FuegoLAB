import fs from "node:fs";

/** Sostituisce un blocco <button …>…</button> con <IconButton …>…</IconButton>. */
function swap(file, daRiga, aRiga, nuovo) {
  const righe = fs.readFileSync(file, "utf8").split("\n");
  righe.splice(daRiga - 1, aRiga - daRiga + 1, ...nuovo.split("\n"));
  fs.writeFileSync(file, righe.join("\n"));
}

// WorkspaceSkillsSheet: refresh (h-8 w-8 rounded-full) → IconButton size="sm" variant="ghost"
swap("web/src/core/workspace/WorkspaceSkillsSheet.tsx", 139, 147,
`          <IconButton
            size="sm"
            variant="ghost"
            onClick={() => void load()}
            aria-label={t("skills.refresh")}
            title={t("skills.refresh")}
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (`);
console.log("skills refresh");
