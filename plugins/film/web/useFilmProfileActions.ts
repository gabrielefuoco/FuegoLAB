import { useCallback, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { t } from "@/core/i18n/strings.it";
import {
  deleteFilmProfile,
  filmKeys,
  patchRenameFilmProfile,
  postActivateFilmProfile,
  postCreateFilmProfile,
  type FilmProfileDto,
  type FilmProfilesDto,
  type FilmStatusDto,
} from "./api";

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
  const keys = filmKeys(userId, instanceId);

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

  const invalidateAllProfileScoped = useCallback(
    () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.status }),
        queryClient.invalidateQueries({ queryKey: keys.profiles }),
        queryClient.invalidateQueries({ queryKey: keys.state }),
        queryClient.invalidateQueries({ queryKey: keys.rows }),
        queryClient.invalidateQueries({ queryKey: keys.cure }),
        queryClient.invalidateQueries({ queryKey: keys.snapshots }),
        queryClient.invalidateQueries({ queryKey: keys.explore }),
        queryClient.invalidateQueries({ queryKey: keys.install }),
      ]),
    [keys, queryClient],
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
      await invalidateAllProfileScoped();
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
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: keys.status }),
          queryClient.invalidateQueries({ queryKey: keys.profiles }),
        ]);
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
    [instanceId, keys.profiles, keys.status, queryClient, syncProfilesCache],
  );

  const handleRenameProfile = useCallback(
    async (profileId: string, nome: string): Promise<boolean> => {
      setRenameProfilePending(true);
      setRenameProfileError(null);
      setProfileNotice(null);
      try {
        const result = await patchRenameFilmProfile(instanceId, profileId, {
          nome,
        });
        syncProfilesCache(result.profiles, result.activeProfileId);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: keys.status }),
          queryClient.invalidateQueries({ queryKey: keys.profiles }),
          queryClient.invalidateQueries({ queryKey: keys.state }),
        ]);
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
    [
      instanceId,
      keys.profiles,
      keys.state,
      keys.status,
      queryClient,
      syncProfilesCache,
    ],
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
        await invalidateAllProfileScoped();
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
      invalidateAllProfileScoped,
      onActiveProfileChanging,
      syncProfilesCache,
    ],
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
    activateMutation,
    handleCreateProfile,
    handleRenameProfile,
    handleDeleteProfile,
  };
}
