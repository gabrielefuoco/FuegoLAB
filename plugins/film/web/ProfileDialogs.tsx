import { useEffect, useState, type FormEvent } from "react";
import { AlertTriangle } from "lucide-react";
import { Button, Chip, ErrorBanner, FieldInput } from "@/core/ui";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/core/ui/shadcn/dialog";
import { t } from "@/core/i18n/strings.it";
import type { FilmProfileDto, YacaProfileTipo } from "./api";

const PROFILE_NAME_MAX = 40;
const PROFILE_EMOJI_MAX = 8;

function tipoLabel(tipo: YacaProfileTipo): string {
  if (tipo === "anime") return t("film.profileTypeAnime");
  if (tipo === "bambini") return t("film.profileTypeBambini");
  return t("film.profileTypeGenerale");
}

function profileDeleteLosses(): string[] {
  return [
    t("film.profileDeleteLossHistory"),
    t("film.profileDeleteLossTaste"),
    t("film.profileDeleteLossCure"),
    t("film.profileDeleteLossSnapshots"),
  ];
}

export interface CreateProfileDialogProps {
  open: boolean;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (values: { nome: string; emoji?: string }) => Promise<boolean>;
}

/** Dialogo di creazione profilo-persona (solo nome ed emoji opzionale; niente cambio tipo). */
export function CreateProfileDialog({
  open,
  submitting,
  error,
  onClose,
  onSubmit,
}: CreateProfileDialogProps) {
  const [nome, setNome] = useState("");
  const [emoji, setEmoji] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setNome("");
      setEmoji("");
      setLocalError(null);
    }
  }, [open]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    const trimmed = nome.trim();
    if (!trimmed) {
      setLocalError(t("film.profileNameRequiredError"));
      return;
    }
    if (trimmed.length > PROFILE_NAME_MAX) {
      setLocalError(t("film.profileNameMaxLengthError"));
      return;
    }
    setLocalError(null);
    const trimmedEmoji = emoji.trim().slice(0, PROFILE_EMOJI_MAX);
    const ok = await onSubmit({
      nome: trimmed,
      ...(trimmedEmoji ? { emoji: trimmedEmoji } : {}),
    });
    if (ok) onClose();
  };

  const displayError = localError ?? error;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !submitting) onClose();
      }}
    >
      <DialogContent size="sm" data-testid="film-create-profile-dialog">
        <DialogHeader>
          <div className="space-y-1">
            <DialogTitle>{t("film.profileCreateTitle")}</DialogTitle>
            <DialogDescription>
              {t("film.profileCreateSubtitle")}
            </DialogDescription>
          </div>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3" noValidate>
          <FieldInput
            name="profileName"
            label={t("film.profileNameLabel")}
            placeholder={t("film.profileNamePlaceholder")}
            value={nome}
            maxLength={PROFILE_NAME_MAX + 5}
            disabled={submitting}
            autoFocus
            onChange={(e) => {
              setNome(e.target.value);
              if (localError) setLocalError(null);
            }}
          />
          <FieldInput
            name="profileEmoji"
            label={t("film.profileEmojiLabel")}
            placeholder={t("film.profileEmojiPlaceholder")}
            value={emoji}
            maxLength={PROFILE_EMOJI_MAX}
            disabled={submitting}
            onChange={(e) => setEmoji(e.target.value)}
          />

          {displayError ? <ErrorBanner message={displayError} /> : null}

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={submitting}
              onClick={onClose}
            >
              {t("film.profileCancel")}
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={submitting}
            >
              {submitting
                ? t("film.profileCreateLoading")
                : t("film.profileCreateSubmit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface RenameProfileDialogProps {
  profile: FilmProfileDto | null;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (profileId: string, nome: string) => Promise<boolean>;
}

/** Dialogo di rinomina profilo-persona (solo nome; il tipo si cambia solo su YACA). */
export function RenameProfileDialog({
  profile,
  submitting,
  error,
  onClose,
  onSubmit,
}: RenameProfileDialogProps) {
  const [nome, setNome] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (profile) {
      setNome(profile.name);
      setLocalError(null);
    }
  }, [profile]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!profile || submitting) return;
    const trimmed = nome.trim();
    if (!trimmed) {
      setLocalError(t("film.profileNameRequiredError"));
      return;
    }
    if (trimmed.length > PROFILE_NAME_MAX) {
      setLocalError(t("film.profileNameMaxLengthError"));
      return;
    }
    setLocalError(null);
    const ok = await onSubmit(profile.id, trimmed);
    if (ok) onClose();
  };

  const displayError = localError ?? error;

  return (
    <Dialog
      open={profile !== null}
      onOpenChange={(next) => {
        if (!next && !submitting) onClose();
      }}
    >
      <DialogContent size="sm" data-testid="film-rename-profile-dialog">
        <DialogHeader>
          <div className="space-y-1">
            <DialogTitle>{t("film.profileRenameTitle")}</DialogTitle>
            <DialogDescription>
              {t("film.profileRenameSubtitle")}
            </DialogDescription>
          </div>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3" noValidate>
          <FieldInput
            name="renameProfileName"
            label={t("film.profileNameLabel")}
            value={nome}
            maxLength={PROFILE_NAME_MAX + 5}
            disabled={submitting}
            autoFocus
            onChange={(e) => {
              setNome(e.target.value);
              if (localError) setLocalError(null);
            }}
          />

          {displayError ? <ErrorBanner message={displayError} /> : null}

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={submitting}
              onClick={onClose}
            >
              {t("film.profileCancel")}
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={submitting}
            >
              {submitting
                ? t("film.profileRenameLoading")
                : t("film.profileRenameSubmit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface DeleteProfileDialogProps {
  profile: FilmProfileDto | null;
  isActive: boolean;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (profileId: string) => Promise<boolean>;
}

/**
 * Dialogo di conferma seria per l'eliminazione di un profilo-persona.
 * Elenca esplicitamente i dati YACA che vengono rimossi (`WatchHistory`, `TasteProfile`,
 * `Cura`, `Istantanea`) e non si chiude cliccando fuori.
 */
export function DeleteProfileDialog({
  profile,
  isActive,
  submitting,
  error,
  onClose,
  onConfirm,
}: DeleteProfileDialogProps) {
  const handleConfirm = async () => {
    if (!profile || submitting) return;
    const ok = await onConfirm(profile.id);
    if (ok) onClose();
  };

  return (
    <AlertDialog
      open={profile !== null}
      onOpenChange={(next) => {
        if (!next && !submitting) onClose();
      }}
    >
      <AlertDialogContent data-testid="film-delete-profile-dialog">
        <AlertDialogHeader>
          <div className="flex items-center gap-2">
            <AlertTriangle
              className="h-4 w-4 shrink-0 text-danger"
              aria-hidden="true"
            />
            <AlertDialogTitle>{t("film.profileDeleteTitle")}</AlertDialogTitle>
          </div>
          {profile ? (
            <AlertDialogDescription>
              {t("film.profileDeleteWarning", { nome: profile.name })}
            </AlertDialogDescription>
          ) : null}
        </AlertDialogHeader>

        {profile ? (
          <div className="mt-3 space-y-3">
            <div className="flex flex-wrap items-center gap-2 rounded-control border border-subtle bg-elevated px-3 py-2">
              {profile.emoji ? (
                <span aria-hidden="true" className="text-body">
                  {profile.emoji}
                </span>
              ) : null}
              <span className="text-meta font-medium text-primary">
                {profile.name}
              </span>
              <Chip
                size="sm"
                tone={profile.tipo === "anime" ? "accent" : "neutral"}
              >
                {tipoLabel(profile.tipo)}
              </Chip>
              {isActive ? (
                <Chip size="sm" tone="accent">
                  {t("film.profileActive")}
                </Chip>
              ) : null}
            </div>

            <div className="rounded-control border border-subtle bg-canvas px-3 py-2.5 text-meta">
              <p className="mb-1.5 font-medium text-primary">
                {t("film.profileDeleteLossesIntro")}
              </p>
              <ul className="list-disc space-y-1 pl-5 text-secondary">
                {profileDeleteLosses().map((loss) => (
                  <li key={loss}>{loss}</li>
                ))}
              </ul>
            </div>

            {isActive ? (
              <p className="text-micro text-secondary">
                {t("film.profileDeleteActiveNote")}
              </p>
            ) : null}

            {error ? <ErrorBanner message={error} /> : null}
          </div>
        ) : null}

        <AlertDialogFooter>
          <AlertDialogCancel disabled={submitting} onClick={onClose}>
            {t("film.profileCancel")}
          </AlertDialogCancel>
          <AlertDialogAction
            loading={submitting}
            onClick={() => void handleConfirm()}
          >
            {submitting
              ? t("film.profileDeleteLoading")
              : t("film.profileDeleteConfirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
