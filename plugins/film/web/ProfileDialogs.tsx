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
import type { FilmProfileDto, FilmStremioProfilesDto, YacaProfileTipo } from "./api";
import { yacaProfileTypeLabel } from "./format";
import { ProfileIconPickerGrid } from "./ProfileIconPicker";
import {
  DEFAULT_PROFILE_ICON,
  ProfileIconGraphic,
  profileIconKey,
  type ProfileIconKey,
} from "./profileIcons";

const PROFILE_NAME_MAX = 40;

function profileDeleteLosses(): string[] {
  return [
    t("film.profileDeleteLossHistory"),
    t("film.profileDeleteLossTaste"),
    t("film.profileDeleteLossCure"),
  ];
}

export interface CreateProfileDialogProps {
  open: boolean;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (values: { nome: string; emoji?: string }) => Promise<boolean>;
}

/** Dialogo di creazione profilo-persona (nome + icona dal picker; niente emoji libere o cambio tipo). */
export function CreateProfileDialog({
  open,
  submitting,
  error,
  onClose,
  onSubmit,
}: CreateProfileDialogProps) {
  const [nome, setNome] = useState("");
  const [icon, setIcon] = useState<ProfileIconKey>(DEFAULT_PROFILE_ICON);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setNome("");
      setIcon(DEFAULT_PROFILE_ICON);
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
    const ok = await onSubmit({
      nome: trimmed,
      emoji: icon,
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
          <div className="space-y-1.5">
            <span className="block text-meta font-medium text-secondary">
              {t("film.profileIconLabel")}
            </span>
            <ProfileIconPickerGrid
              value={icon}
              disabled={submitting}
              onChange={setIcon}
            />
          </div>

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
 * `Cura`) e non si chiude cliccando fuori.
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
            <div className="flex flex-wrap items-center gap-2 py-1">
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-control bg-elevated">
                <ProfileIconGraphic
                  icon={profileIconKey(profile)}
                  className="profile-settings-icon"
                />
              </span>
              <span className="text-meta font-medium text-primary">
                {profile.name}
              </span>
              <Chip
                size="sm"
                tone={profile.tipo === "anime" ? "accent" : "neutral"}
              >
                {yacaProfileTypeLabel(profile.tipo)}
              </Chip>
              {isActive ? (
                <Chip size="sm" tone="accent">
                  {t("film.profileActive")}
                </Chip>
              ) : null}
            </div>

            <div className="border-t border-subtle pt-3 text-meta">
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

export interface DuplicateProfileDialogProps {
  profile: FilmProfileDto | null;
  stremioProfiles?: FilmStremioProfilesDto | null;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (
    profileId: string,
    values: {
      nome: string;
      ereditaSemiDa?: string;
      tipo?: YacaProfileTipo;
      emoji?: string;
      stremioProfiloDestinazione?: string;
      stremioModalita?: "append" | "overwrite";
    },
  ) => Promise<boolean>;
}

/**
 * Dialogo di duplicazione profilo-persona con eredità cronologia opzionale e,
 * solo se l'account è Stremio Supporters, clone degli addon su un sotto-profilo destinazione.
 */
export function DuplicateProfileDialog({
  profile,
  stremioProfiles = null,
  submitting,
  error,
  onClose,
  onSubmit,
}: DuplicateProfileDialogProps) {
  const [nome, setNome] = useState("");
  const [icon, setIcon] = useState<ProfileIconKey>(DEFAULT_PROFILE_ICON);
  const [inheritHistory, setInheritHistory] = useState(true);
  const [stremioDest, setStremioDest] = useState("");
  const [stremioModalita, setStremioModalita] = useState<"append" | "overwrite">(
    "append",
  );
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (profile) {
      setNome(`${profile.name} copia`.slice(0, PROFILE_NAME_MAX));
      setIcon(profileIconKey(profile));
      setInheritHistory(true);
      setStremioDest("");
      setStremioModalita("append");
      setLocalError(null);
    }
  }, [profile]);

  const supportsStremio = Boolean(
    stremioProfiles?.supportati && stremioProfiles.profili.length > 0,
  );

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
    const trimmedDest = stremioDest.trim();
    const ok = await onSubmit(profile.id, {
      nome: trimmed,
      tipo: profile.tipo,
      emoji: icon,
      ...(inheritHistory ? { ereditaSemiDa: profile.id } : {}),
      ...(supportsStremio && trimmedDest
        ? {
            stremioProfiloDestinazione: trimmedDest,
            stremioModalita,
          }
        : {}),
    });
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
      <DialogContent size="sm" data-testid="film-duplicate-profile-dialog">
        <DialogHeader>
          <div className="space-y-1">
            <DialogTitle>{t("film.profileDuplicateTitle")}</DialogTitle>
            <DialogDescription>
              {t("film.profileDuplicateSubtitle")}
            </DialogDescription>
          </div>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3" noValidate>
          <FieldInput
            name="duplicateProfileName"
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
          <div className="space-y-1.5">
            <span className="block text-meta font-medium text-secondary">
              {t("film.profileIconLabel")}
            </span>
            <ProfileIconPickerGrid
              value={icon}
              disabled={submitting}
              onChange={setIcon}
            />
          </div>

          {profile ? (
            <label className="flex cursor-pointer items-center gap-2 text-meta text-secondary">
              <input
                type="checkbox"
                checked={inheritHistory}
                disabled={submitting}
                onChange={(e) => setInheritHistory(e.target.checked)}
                className="h-4 w-4 accent-accent"
              />
              <span>
                {t("film.profileDuplicateInheritLabel", { nome: profile.name })}
              </span>
            </label>
          ) : null}

          {supportsStremio && stremioProfiles ? (
            <div className="space-y-2 border-t border-subtle pt-3">
              <label className="block space-y-1 text-micro text-secondary">
                <span>{t("film.profileDuplicateStremioDestLabel")}</span>
                <select
                  data-testid="film-duplicate-stremio-dest"
                  value={stremioDest}
                  disabled={submitting}
                  onChange={(e) => setStremioDest(e.target.value)}
                  className="w-full rounded-control border border-subtle bg-surface px-2.5 py-1.5 text-meta text-primary"
                >
                  <option value="">{t("film.profileStremioUnlinked")}</option>
                  {stremioProfiles.profili.map((sub) => (
                    <option key={sub.id} value={sub.id}>
                      {sub.nome}
                      {sub.èMaster ? ` (${t("film.profileStremioMasterTag")})` : ""}
                    </option>
                  ))}
                </select>
              </label>

              {stremioDest ? (
                <label className="block space-y-1 text-micro text-secondary">
                  <span>{t("film.profileDuplicateStremioModeLabel")}</span>
                  <select
                    data-testid="film-duplicate-stremio-mode"
                    value={stremioModalita}
                    disabled={submitting}
                    onChange={(e) =>
                      setStremioModalita(
                        e.target.value === "overwrite" ? "overwrite" : "append",
                      )
                    }
                    className="w-full rounded-control border border-subtle bg-surface px-2.5 py-1.5 text-meta text-primary"
                  >
                    <option value="append">
                      {t("film.profileDuplicateStremioModeAppend")}
                    </option>
                    <option value="overwrite">
                      {t("film.profileDuplicateStremioModeOverwrite")}
                    </option>
                  </select>
                </label>
              ) : null}
            </div>
          ) : null}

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
                ? t("film.profileDuplicateLoading")
                : t("film.profileDuplicateSubmit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
