import { useCallback, useEffect, useState } from "react";
import { Loader2, Plus, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import type { SkillDto } from "@personal-os/shared/skills";
import { SKILL_TEMPLATE } from "@personal-os/shared/skills";
import { ResponsiveSheet, useToast } from "@/core/ui";
import { t } from "@/core/i18n/strings.it";
import { deleteSkill, listSkills, saveSkill, sortSkills } from "./skillsApi";
import type { SkillsTarget } from "./skillsApi";

export interface WorkspaceSkillsSheetProps extends SkillsTarget {
  agentName?: string;
  open: boolean;
  onClose: () => void;
}

const NAME_RE = /^[a-z0-9][a-z0-9-]{1,48}$/;

/**
 * Le istruzioni di un agente, modificabili senza SSH: elenco, editor, creazione,
 * eliminazione. `description` è il campo che decide **quando** la skill viene usata:
 * il pannello la tratta come il campo importante che è.
 */
export function WorkspaceSkillsSheet({
  appId,
  agentId,
  agentName,
  open,
  onClose,
}: WorkspaceSkillsSheetProps) {
  const { showToast } = useToast();
  const target: SkillsTarget = { appId, agentId };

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
  }, [appId, agentId, showToast]);

  useEffect(() => {
    if (!open) return;
    setSelected(null);
    setNewName(null);
    setConfirming(null);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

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
    setSelected({ ...(selected ?? ({} as SkillDto)), dirName: name, name, content: draft } as SkillDto);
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
    <ResponsiveSheet
      open={open}
      onClose={onClose}
      title={t("skills.panelTitle")}
      subtitle={agentName ? `${agentName} · ${t("skills.panelSubtitle")}` : t("skills.panelSubtitle")}
    >
      <div className="flex flex-col gap-2 p-1">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            aria-label={t("skills.refresh")}
            title={t("skills.refresh")}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
          </button>
          <span className="flex-1" />
          <button
            type="button"
            onClick={startNew}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3 text-xs font-medium text-[var(--accent)] hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" />
            {t("skills.new")}
          </button>
        </div>

        {warnings.length > 0 ? (
          <ul className="rounded-2xl bg-[var(--bg-elevated)] px-3 py-2 text-[11px] text-[var(--text-secondary)]">
            {warnings.map((warning) => (
              <li key={warning}>⚠︎ {warning}</li>
            ))}
          </ul>
        ) : null}

        {!editing ? (
          <>
            {skills.length === 0 && !loading ? (
              <p className="px-2 py-6 text-center text-xs text-[var(--text-muted)]">
                {t("skills.empty")}
              </p>
            ) : null}
            <ul className="divide-y divide-[var(--border-subtle)]">
              {skills.map((skill) => (
                <li key={skill.dirName} className="flex items-start gap-2 py-2">
                  <button
                    type="button"
                    onClick={() => openSkill(skill)}
                    className="flex min-w-0 flex-1 flex-col items-start gap-0.5 text-left"
                  >
                    <span className="flex items-center gap-1.5 text-sm text-[var(--text-primary)]">
                      <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
                      {skill.dirName}
                      {skill.modelInvocation ? null : (
                        <span className="rounded-full bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                          {t("skills.manualOnly")}
                        </span>
                      )}
                    </span>
                    <span className="line-clamp-2 text-[11px] text-[var(--text-secondary)]">
                      {skill.description || t("skills.missingDescription")}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(skill)}
                    aria-label={confirming === skill.dirName ? t("skills.confirmDelete") : t("skills.delete")}
                    title={confirming === skill.dirName ? t("skills.confirmDelete") : t("skills.delete")}
                    className={
                      confirming === skill.dirName
                        ? "inline-flex h-7 shrink-0 items-center rounded-full bg-[var(--danger-soft)] px-2 text-[11px] font-medium text-[var(--danger)]"
                        : "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--danger)]"
                    }
                  >
                    {confirming === skill.dirName ? t("skills.confirmShort") : <Trash2 className="h-3.5 w-3.5" />}
                  </button>
                </li>
              ))}
            </ul>
            <p className="px-2 pt-2 text-[11px] text-[var(--text-muted)]">{t("skills.hint")}</p>
          </>
        ) : (
          <>
            {newName === "" ? (
              <div className="flex items-center gap-2">
                <input
                  autoFocus
                  value={newName}
                  onChange={(event) => setNewName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") createNew(newName);
                  }}
                  placeholder={t("skills.namePlaceholder")}
                  aria-label={t("skills.nameLabel")}
                  className="min-w-0 flex-1 rounded-full bg-[var(--bg-elevated)] px-3 py-1.5 text-sm text-[var(--text-primary)] outline-none"
                />
                <button
                  type="button"
                  onClick={() => createNew(newName)}
                  className="inline-flex h-8 items-center rounded-full bg-[var(--accent)] px-3 text-xs font-medium text-[var(--accent-fg)]"
                >
                  {t("common.save")}
                </button>
              </div>
            ) : (
              <p className="px-1 text-xs text-[var(--text-secondary)]">
                {t("skills.editing")} <span className="font-medium">{selected?.dirName}</span>
              </p>
            )}

            <textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              rows={14}
              spellCheck={false}
              aria-label={t("skills.editorLabel")}
              className="min-h-[280px] w-full resize-y rounded-2xl bg-[var(--bg-elevated)] p-3 font-mono text-[12px] leading-relaxed text-[var(--text-primary)] outline-none"
            />

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelected(null);
                  setNewName(null);
                }}
                className="inline-flex h-8 items-center rounded-full bg-[var(--bg-elevated)] px-3 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                {t("common.cancel")}
              </button>
              <span className="flex-1" />
              {newName === "" ? null : (
              <button
                type="button"
                disabled={busy || draft.trim().length === 0}
                onClick={() => void handleSave()}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-xs font-medium text-[var(--accent-fg)] disabled:opacity-40"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {t("common.save")}
              </button>
              )}
            </div>

            <p className="px-1 text-[11px] text-[var(--text-muted)]">{t("skills.saveHint")}</p>
          </>
        )}
      </div>
    </ResponsiveSheet>
  );
}
