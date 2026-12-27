import { useCallback, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { t } from "@/core/i18n/strings.it";
import {
  deleteFilmProfile,
  filmKeys,
  invalidateFilmQueries,
  patchFilmProfile,
  postActivateFilmProfile,
  postCreateFilmProfile,
  postDuplicateFilmProfile,
  putLinkFilmProfileStremio,
  type FilmProfileDto,
  type FilmProfilesDto,
  type FilmStremioProfilesDto,
  type FilmStatusDto,
  type YacaProfileTipo,
} from "./api";
import type { ProfileIconKey } from "./profileIcons";

export interface UseFilmProfileActionsOptions {
  instanceId: string;
  userId: string;
  activeProfileId: string | null;
  onActiveProfileChanging: () => void;
}

/**
 * Raccoglie stato dei dialoghi e mutazioni CRUD sui profili-persona YACA
 * (attiva, crea, rinomina, elimina) mantenendo sincronizzate le query di cache.
 */
export function useFilmProfileActions({
  instanceId,
  userId,
  activeProfileId,
  onActiveProfileChanging,
}: UseFilmProfileActionsOptions) {
  const queryClient = useQueryClient();
  const keys = useMemo(() => filmKeys(userId, instanceId), [userId, instanceId]);

  const [switchError, setSwitchError] = useState<string | null>(null);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [createProfileError, setCreateProfileError] = useState<string | null>(null);
  const [createProfilePending, setCreateProfilePending] = useState(false);
  const [renamingProfile, setRenamingProfile] = useState<FilmProfileDto | null>(null);
  const [renameProfileError, setRenameProfileError] = useState<string | null>(null);
  const [renameProfilePending, setRenameProfilePending] = useState(false);
  const [deletingProfile, setDeletingProfile] = useState<FilmProfileDto | null>(null);
  const [deleteProfileError, setDeleteProfileError] = useState<string | null>(null);
  const [deleteProfilePending, setDeleteProfilePending] = useState(false);
  const [duplicatingProfile, setDuplicatingProfile] = useState<FilmProfileDto | null>(null);
  const [duplicateProfileError, setDuplicateProfileError] = useState<string | null>(null);
  const [duplicateProfilePending, setDuplicateProfilePending] = useState(false);
  const [linkingProfileId, setLinkingProfileId] = useState<string | null>(null);
  const [linkStremioError, setLinkStremioError] = useState<string | null>(null);
  const [iconPickerProfile, setIconPickerProfile] = useState<FilmProfileDto | null>(null);
  const [iconUpdateError, setIconUpdateError] = useState<string | null>(null);
  const [iconUpdatePending, setIconUpdatePending] = useState(false);

  const syncProfilesCache = useCallback(
    (profiles: FilmProfileDto[], nextActiveProfileId: string | null) => {
      queryClient.setQueryData<FilmProfilesDto>(keys.profiles, {
        profiles,
        activeProfileId: nextActiveProfileId,
      });
      queryClient.setQueryData<FilmStatusDto>(keys.status, (prev) =>
        prev
          ? {
              ...prev,
              profiles,
              activeProfileId: nextActiveProfileId,
            }
          : prev,
      );
    },
    [keys.profiles, keys.status, queryClient],
  );

  const activateMutation = useMutation({
    mutationFn: (profileId: string) =>
      postActivateFilmProfile(instanceId, profileId),
    onMutate: () => {
      setSwitchError(null);
      setProfileNotice(null);
      onActiveProfileChanging();
    },
    onSuccess: async (updated) => {
      syncProfilesCache(updated.profiles, updated.activeProfileId);
      await invalidateFilmQueries(queryClient, keys);
    },
    onError: (err) => {
      setSwitchError(
        err instanceof Error ? err.message : t("film.profileSwitchError"),
      );
    },
  });

  const handleCreateProfile = useCallback(
    async (values: { nome: string; emoji?: string }): Promise<boolean> => {
      setCreateProfilePending(true);
      setCreateProfileError(null);
      setProfileNotice(null);
      try {
        const result = await postCreateFilmProfile(instanceId, values);
        syncProfilesCache(result.profiles, result.activeProfileId);
        setProfileNotice(
          t("film.profileCreatedNotice", {
            nome: result.profilo?.name ?? values.nome,
          }),
        );
        void invalidateFilmQueries(queryClient, keys);
        return true;
      } catch (err) {
        setCreateProfileError(
          err instanceof Error ? err.message : t("film.profileCreateError"),
        );
        return false;
      } finally {
        setCreateProfilePending(false);
      }
    },
    [instanceId, keys, queryClient, syncProfilesCache],
  );

  const handleRenameProfile = useCallback(
    async (profileId: string, nome: string): Promise<boolean> => {
      setRenameProfilePending(true);
      setRenameProfileError(null);
      setProfileNotice(null);
      try {
        const result = await patchFilmProfile(instanceId, profileId, {
          nome,
        });
        syncProfilesCache(result.profiles, result.activeProfileId);
        void invalidateFilmQueries(queryClient, keys);
        return true;
      } catch (err) {
        setRenameProfileError(
          err instanceof Error ? err.message : t("film.profileRenameError"),
        );
        return false;
      } finally {
        setRenameProfilePending(false);
      }
    },
    [instanceId, keys, queryClient, syncProfilesCache],
  );

  const handleSetProfileIcon = useCallback(
    async (profileId: string, iconKey: ProfileIconKey): Promise<boolean> => {
      const targetName =
        iconPickerProfile?.id === profileId
          ? iconPickerProfile.name
          : ((queryClient.getQueryData<FilmStatusDto>(keys.status)?.profiles ??
              queryClient.getQueryData<FilmProfilesDto>(keys.profiles)?.profiles)?.find(
              (p) => p.id === profileId,
            )?.name ?? profileId);
      setIconUpdatePending(true);
      setIconUpdateError(null);
      setProfileNotice(null);
      try {
        const result = await patchFilmProfile(instanceId, profileId, {
          emoji: iconKey,
        });
        syncProfilesCache(result.profiles, result.activeProfileId);
        setProfileNotice(
          t("film.profileIconUpdatedNotice", { nome: targetName }),
        );
        void invalidateFilmQueries(queryClient, keys);
        return true;
      } catch (err) {
        setIconUpdateError(
          err instanceof Error ? err.message : t("film.profileIconError"),
        );
        return false;
      } finally {
        setIconUpdatePending(false);
      }
    },
    [iconPickerProfile, instanceId, keys, queryClient, syncProfilesCache],
  );

  const handleDeleteProfile = useCallback(
    async (profileId: string): Promise<boolean> => {
      const targetName =
        deletingProfile?.id === profileId ? deletingProfile.name : profileId;
      const wasActive =
        activeProfileId !== null
          ? profileId === activeProfileId
          : Boolean(deletingProfile?.attivo);
      setDeleteProfilePending(true);
      setDeleteProfileError(null);
      setProfileNotice(null);
      try {
        const result = await deleteFilmProfile(instanceId, profileId);
        if (wasActive) onActiveProfileChanging();
        syncProfilesCache(result.profiles, result.activeProfileId);
        setProfileNotice(t("film.profileDeletedNotice", { nome: targetName }));
        void invalidateFilmQueries(queryClient, keys);
        return true;
      } catch (err) {
        setDeleteProfileError(
          err instanceof Error ? err.message : t("film.profileDeleteError"),
        );
        return false;
      } finally {
        setDeleteProfilePending(false);
      }
    },
    [
      activeProfileId,
      deletingProfile,
      instanceId,
      keys,
      onActiveProfileChanging,
      queryClient,
      syncProfilesCache,
    ],
  );

  const handleLinkStremio = useCallback(
    async (profileId: string, stremioProfiloId: string | null) => {
      setLinkingProfileId(profileId);
      setLinkStremioError(null);
      setProfileNotice(null);
      try {
        const result = await putLinkFilmProfileStremio(
          instanceId,
          profileId,
          stremioProfiloId,
        );
        queryClient.setQueryData<FilmStremioProfilesDto>(
          keys.stremioProfiles,
          (prev) => {
            if (!prev) return prev;
            if (result.collegamenti) {
              return { ...prev, collegamenti: result.collegamenti };
            }
            const rest = prev.collegamenti.filter(
              (link) => link.profileId !== profileId,
            );
            return {
              ...prev,
              collegamenti: stremioProfiloId
                ? [...rest, { profileId, stremioProfiloId }]
                : rest,
            };
          },
        );
        const profileName =
          queryClient
            .getQueryData<FilmStatusDto>(keys.status)
            ?.profiles.find((p) => p.id === profileId)?.name ??
          queryClient
            .getQueryData<FilmProfilesDto>(keys.profiles)
            ?.profiles.find((p) => p.id === profileId)?.name ??
          profileId;
        setProfileNotice(t("film.profileStremioLinkedNotice", { nome: profileName }));
        await invalidateFilmQueries(queryClient, keys);
      } catch (err) {
        setLinkStremioError(
          err instanceof Error ? err.message : t("film.profileStremioLinkError"),
        );
      } finally {
        setLinkingProfileId(null);
      }
    },
    [instanceId, keys, queryClient],
  );

  const handleDuplicateProfile = useCallback(
    async (
      profileId: string,
      values: {
        nome: string;
        ereditaSemiDa?: string;
        tipo?: YacaProfileTipo;
        emoji?: string;
        stremioProfiloDestinazione?: string;
        stremioModalita?: "append" | "overwrite";
      },
    ): Promise<boolean> => {
      setDuplicateProfilePending(true);
      setDuplicateProfileError(null);
      setProfileNotice(null);
      try {
        const result = await postDuplicateFilmProfile(instanceId, profileId, values);
        syncProfilesCache(result.profiles, result.activeProfileId);
        const createdName = result.profilo?.name ?? values.nome;
        if (
          result.stremioAddon.supportati &&
          result.stremioAddon.copiati !== undefined &&
          result.stremioAddon.totale !== undefined
        ) {
          setProfileNotice(
            t("film.profileDuplicatedWithAddonsNotice", {
              nome: createdName,
              copiati: result.stremioAddon.copiati,
              totale: result.stremioAddon.totale,
            }),
          );
        } else if (values.stremioProfiloDestinazione && !result.stremioAddon.supportati) {
          setProfileNotice(
            t("film.profileDuplicatedFreeAddonsNotice", { nome: createdName }),
          );
        } else {
          setProfileNotice(t("film.profileDuplicatedNotice", { nome: createdName }));
        }
        void invalidateFilmQueries(queryClient, keys);
        return true;
      } catch (err) {
        setDuplicateProfileError(
          err instanceof Error ? err.message : t("film.profileDuplicateError"),
        );
        return false;
      } finally {
        setDuplicateProfilePending(false);
      }
    },
    [instanceId, keys, queryClient, syncProfilesCache],
  );

  return {
    switchError,
    setSwitchError,
    profileNotice,
    createDialogOpen,
    setCreateDialogOpen,
    createProfileError,
    setCreateProfileError,
    createProfilePending,
    renamingProfile,
    setRenamingProfile,
    renameProfileError,
    setRenameProfileError,
    renameProfilePending,
    deletingProfile,
    setDeletingProfile,
    deleteProfileError,
    setDeleteProfileError,
    deleteProfilePending,
    duplicatingProfile,
    setDuplicatingProfile,
    duplicateProfileError,
    setDuplicateProfileError,
    duplicateProfilePending,
    linkingProfileId,
    linkStremioError,
    iconPickerProfile,
    setIconPickerProfile,
    iconUpdateError,
    setIconUpdateError,
    iconUpdatePending,
    activateMutation,
    handleCreateProfile,
    handleRenameProfile,
    handleSetProfileIcon,
    handleDeleteProfile,
    handleDuplicateProfile,
    handleLinkStremio,
  };
}
