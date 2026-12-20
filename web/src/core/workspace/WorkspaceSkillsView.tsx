import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2, Plus, RefreshCw, Sparkles } from "lucide-react";
import type { SkillDto } from "@fuegolab/shared/skills";
import { SKILL_TEMPLATE } from "@fuegolab/shared/skills";
import {
  Button,
  Chip,
  ConfirmDeleteButton,
  FieldInput,
  FieldTextarea,
  Tooltip,
  useToast,
} from "@/core/ui";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import { t } from "@/core/i18n/strings.it";
import { deleteSkill, listSkills, saveSkill, sortSkills } from "./skillsApi";
import type { SkillsTarget } from "./skillsApi";

export interface WorkspaceSkillsViewProps extends SkillsTarget {
  /** La vista è a schermo: si legge solo quando lo è. */
  active: boolean;
}

const NAME_RE = /^[a-z0-9][a-z0-9-]{1,48}$/;

/**
 * Le istruzioni di un agente, modificabili senza SSH: elenco, editor, creazione,
 * eliminazione. `description` è il campo che decide **quando** la skill viene usata:
 * il pannello la tratta come il campo importante che è.
 *
 * Vivono nella pagina «File», accanto al workspace, perché **sono file come gli altri**
 * (`skills/` dentro il workspace): da qui si vedono, si modificano e si eliminano.
 */
export function WorkspaceSkillsView({
  appId,
  agentId,
  instanceId,
  active,
}: WorkspaceSkillsViewProps) {
  const { showToast } = useToast();
  const target: SkillsTarget = { appId, agentId, instanceId };

  const [skills, setSkills] = useState<SkillDto[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<SkillDto | null>(null);
  const [draft, setDraft] = useState("");
  const [newName, setNewName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await listSkills(target);
      setSkills(sortSkills(result.skills));
      setWarnings(result.warnings);
    } catch (error) {
      showToast(error instanceof Error ? error.message : t("common.unknownError"), "error");
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appId, agentId, instanceId, showToast]);

  useEffect(() => {
    if (!active) return;
    setSelected(null);
    setNewName(null);
    setConfirming(null);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const openSkill = (skill: SkillDto) => {
    setSelected(skill);
    setDraft(skill.content);
    setNewName(null);
    setConfirming(null);
  };

  const startNew = () => {
    setSelected(null);
    setNewName("");
    setDraft("");
  };

  const createNew = (rawName: string) => {
    const name = rawName.trim().toLowerCase();
    if (!NAME_RE.test(name)) {
      showToast(t("skills.nameInvalid"), "error");
      return;
    }
    if (skills.some((skill) => skill.dirName === name)) {
      showToast(t("skills.nameTaken"), "error");
      return;
    }
    setNewName(name);
    setDraft(SKILL_TEMPLATE(name));
  };

  const handleSave = async () => {
    const name = newName ?? selected?.dirName;
    if (!name) return;
    setBusy(true);
    const result = await saveSkill(target, name, draft);
    setBusy(false);
    if (!result.ok) {
      showToast(result.message, "error");
      return;
    }
    for (const warning of result.warnings) showToast(warning, "info");
    showToast(t("skills.savedToast"), "info");
    await load();
    setNewName(null);
    setSelected({
      ...(selected ?? ({} as SkillDto)),
      dirName: name,
      name,
      content: draft,
    } as SkillDto);
  };

  const handleDelete = async (skill: SkillDto) => {
    if (confirming !== skill.dirName) {
      setConfirming(skill.dirName);
      return;
    }
    setBusy(true);
    const result = await deleteSkill(target, skill.dirName);
    setBusy(false);
    setConfirming(null);
    if (!result.ok) {
      showToast(result.message ?? t("common.unknownError"), "error");
      return;
    }
    showToast(t("skills.deletedToast"), "info");
    setSelected(null);
    setNewName(null);
    await load();
  };

  const editing = Boolean(selected || newName !== null);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <span className="px-1 text-micro tabular-nums text-muted">
          skills/ ·{" "}
          {skills.length === 1
            ? t("skills.countLabelOne")
            : t("skills.countLabel", { count: skills.length })}
        </span>
        {/* Aggiorna accanto a «Nuova»: la stessa riga di comandi, non un'icona sciolta a
            sinistra. Il bottone con testo cresce a 44px col dito (`tap-target`). */}
        <div className="ml-auto flex items-center gap-1.5">
          <Tooltip label={t("skills.refresh")} side="bottom">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void load()}
              aria-label={t("skills.refresh")}
            >
              {loading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
            </Button>
          </Tooltip>
          <Button
            size="sm"
            variant="secondary"
            onClick={startNew}
            leadingIcon={<Plus className="h-3.5 w-3.5" />}
          >
            {t("skills.new")}
          </Button>
        </div>
      </div>

      {warnings.length > 0 ? (
        <ul className="space-y-1 rounded-card bg-elevated px-3 py-2 text-micro text-secondary">
          {warnings.map((warning) => (
            <li key={warning} className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
              <span>{warning}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {!editing ? (
        <>
          {loading && skills.length === 0 ? (
            <div
              role="status"
              aria-label={t("common.loading")}
              className="divide-y divide-[var(--border-subtle)]"
            >
              {[0, 1, 2].map((i) => (
                <div key={i} className="space-y-1.5 py-3">
                  <Skeleton className="h-4 w-1/3" />
                  <Skeleton className="h-3 w-3/4" />
                </div>
              ))}
            </div>
          ) : null}
          {skills.length === 0 && !loading ? (
            <p className="px-2 py-6 text-center text-meta text-muted">
              {t("skills.empty")}
            </p>
          ) : null}
          <ul className="divide-y divide-[var(--border-subtle)]">
            {skills.map((skill) => (
              <li key={skill.dirName} className="flex items-start gap-2">
                <button
                  type="button"
                  onClick={() => openSkill(skill)}
                  className="tap-target flex min-w-0 flex-1 flex-col items-start gap-0.5 rounded-control px-2 py-2 text-left transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated/60 hover:text-accent"
                >
                  <span className="flex items-center gap-1.5 text-body text-primary">
                    <Sparkles className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                    {skill.dirName}
                    {skill.modelInvocation ? null : (
                      <Chip size="sm">{t("skills.manualOnly")}</Chip>
                    )}
                  </span>
                  <span className="line-clamp-2 text-micro text-secondary">
                    {skill.description || t("skills.missingDescription")}
                  </span>
                </button>
                <div className="py-1 pointer-coarse:py-0">
                  <ConfirmDeleteButton
                    confirming={confirming === skill.dirName}
                    onTrigger={() => void handleDelete(skill)}
                    label={t("skills.deleteAria", { name: skill.dirName })}
                    confirmLabel={t("skills.confirmDelete")}
                    confirmShortLabel={t("skills.confirmShort")}
                  />
                </div>
              </li>
            ))}
          </ul>
          <p className="px-1 pt-2 text-micro text-muted">{t("skills.hint")}</p>
        </>
      ) : (
        <>
          {newName === "" ? (
            <div className="flex items-center gap-2">
              <FieldInput
                autoFocus
                surface="surface"
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") createNew(newName);
                }}
                placeholder={t("skills.namePlaceholder")}
                aria-label={t("skills.nameLabel")}
                className="flex-1"
              />
              <Button size="sm" onClick={() => createNew(newName)}>
                {t("common.save")}
              </Button>
            </div>
          ) : (
            <p className="px-1 text-meta text-secondary">
              {t("skills.editing")} <span className="font-medium">{selected?.dirName}</span>
            </p>
          )}

          <FieldTextarea
            surface="surface"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            rows={14}
            spellCheck={false}
            aria-label={t("skills.editorLabel")}
            className="min-h-[280px] resize-y p-3 font-mono"
          />

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setSelected(null);
                setNewName(null);
              }}
            >
              {t("common.cancel")}
            </Button>
            <span className="flex-1" />
            {newName === "" ? null : (
              <Button
                size="sm"
                loading={busy}
                disabled={busy || draft.trim().length === 0}
                onClick={() => void handleSave()}
              >
                {t("common.save")}
              </Button>
            )}
          </div>

          <p className="px-1 text-micro text-muted">{t("skills.saveHint")}</p>
        </>
      )}
    </div>
  );
}
