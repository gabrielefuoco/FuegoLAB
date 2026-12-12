import fs from "node:fs";

// chiavi mancanti
{
  const p = "web/src/core/i18n/strings.it.ts";
  let s = fs.readFileSync(p, "utf8");
  if (!s.includes("artifacts: {")) {
    s = s.replace(
      `  widget: {`,
      `  artifacts: {
    title: "Artefatti",
    empty: "Nessuna pagina fissata. Chiedi un widget e fissalo con «Fissa».",
    global: "generale",
    removeAria: "Rimuovi {title}",
    openAria: "Apri {title}",
  },
  widget: {`,
    );
    fs.writeFileSync(p, s);
    console.log("strings: gruppo artifacts");
  }
}

// ArtifactsSheet: titolo e testi via t()
{
  const p = "web/src/core/artifacts/ArtifactsSheet.tsx";
  let s = fs.readFileSync(p, "utf8");
  s = s.replace(`title="Artefatti"`, `title={t("artifacts.title")}`);
  fs.writeFileSync(p, s);
  console.log("ArtifactsSheet: titolo");
}

// WorkspaceShell: etichetta del separatore
{
  const p = "web/src/core/layout/WorkspaceShell.tsx";
  let s = fs.readFileSync(p, "utf8");
  s = s.replace(`aria-label="Ridimensiona il pannello"`, `aria-label={t("common.resizePanel")}`);
  fs.writeFileSync(p, s);
  console.log("WorkspaceShell: aria-label");
}
