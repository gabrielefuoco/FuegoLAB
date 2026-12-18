import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ANON_USER,
  instancesKeys,
  useCurrentUserId,
  volatileQueryOptions,
} from "@/core/data";
import {
  addInstanceAgent,
  addInstanceMember,
  createInstance,
  deleteInstance,
  deleteInstanceSecret,
  fetchInstanceMembers,
  fetchInstanceSecrets,
  fetchInstances,
  fetchUsers,
  patchInstance,
  putInstanceSecret,
  removeInstanceAgent,
  removeInstanceMember,
  type InstanceDto,
  type InstanceMemberDto,
  type InstanceSecretDto,
  type UserSummaryDto,
} from "./api";

/**
 * Le istanze su React Query: **una** sorgente, la stessa per rail, selettore degli agenti e
 * fase vuota. Creare un'istanza invalida la chiave (e la aggiunge subito alla lista, così
 * il rail non aspetta il refetch per mostrarla).
 *
 * Ticket 176: qui stanno anche i membri di un'istanza, gli utenti registrati (per la scelta
 * di chi aggiungere) e le mutazioni del **titolare** — rinomina, agenti, membri, passa il
 * titolo, cancella. Ogni mutazione aggiorna la cache con la risposta del server e invalida
 * la lista delle istanze: è quella che muove il rail.
 */

/** Le istanze dell'app. Non parte senza sessione: la chiave è dell'anonimo finché non c'è. */
export function useInstancesQuery(appId: string) {
  const userId = useCurrentUserId();
  return useQuery<InstanceDto[]>({
    queryKey: instancesKeys.byApp(userId, appId),
    queryFn: () => fetchInstances(appId),
    ...volatileQueryOptions,
    enabled: userId !== ANON_USER,
  });
}

export function useCreateInstance(appId: string) {
  const queryClient = useQueryClient();
  const userId = useCurrentUserId();
  const key = instancesKeys.byApp(userId, appId);

  return useMutation({
    mutationFn: (input: { name: string; agentIds: string[] }) =>
      createInstance({ appId, ...input }),
    onSuccess: (created) => {
      queryClient.setQueryData<InstanceDto[]>(key, (prev) => {
        const list = prev ?? [];
        return list.some((instance) => instance.id === created.id)
          ? list
          : [...list, created];
      });
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });
}

/** I membri di un'istanza: li vede ogni membro (il titolare ha i bottoni, gli altri no). */
export function useInstanceMembersQuery(instanceId: string | null) {
  const userId = useCurrentUserId();
  return useQuery<InstanceMemberDto[]>({
    queryKey: instancesKeys.members(userId, instanceId ?? ""),
    queryFn: () => fetchInstanceMembers(instanceId!),
    ...volatileQueryOptions,
    enabled: userId !== ANON_USER && Boolean(instanceId),
  });
}

/**
 * Gli utenti registrati sul server, da cui il titolare sceglie chi aggiungere. Si chiede
 * solo quando serve davvero (il picker del titolare): un membro semplice non ha motivo di
 * scaricare l'elenco di tutte le persone.
 */
export function useUsersQuery(enabled = true) {
  const userId = useCurrentUserId();
  return useQuery<UserSummaryDto[]>({
    queryKey: instancesKeys.users(userId),
    queryFn: fetchUsers,
    ...volatileQueryOptions,
    enabled: enabled && userId !== ANON_USER,
  });
}

/** Il titolare in cima, poi per nome ed email: lo stesso ordine del server. */
function sortMembers(members: InstanceMemberDto[]): InstanceMemberDto[] {
  return [...members].sort((a, b) => {
    const owner = (a.role === "owner" ? 0 : 1) - (b.role === "owner" ? 0 : 1);
    if (owner !== 0) return owner;
    return a.name.localeCompare(b.name) || a.email.localeCompare(b.email);
  });
}

/**
 * Le mutazioni del **titolare** (ticket 176): rinomina, aggiungi/togli agente,
 * aggiungi/togli membro, passa il titolo, cancella l'istanza.
 *
 * Aggiornano subito la cache con la risposta del server (il rail e il pannello non
 * aspettano il refetch) e invalidano la lista delle istanze, che resta la verità.
 */
export function useInstanceMutations(appId: string) {
  const queryClient = useQueryClient();
  const userId = useCurrentUserId();
  const listKey = instancesKeys.byApp(userId, appId);
  const membersKey = (instanceId: string) =>
    instancesKeys.members(userId, instanceId);

  const replaceInstance = (updated: InstanceDto) =>
    queryClient.setQueryData<InstanceDto[]>(listKey, (prev) =>
      prev ? prev.map((item) => (item.id === updated.id ? updated : item)) : prev,
    );
  const invalidaLista = () => {
    void queryClient.invalidateQueries({ queryKey: listKey });
  };

  const rename = useMutation({
    mutationFn: (input: { id: string; name: string }) =>
      patchInstance(input.id, { name: input.name }),
    onSuccess: (updated) => {
      replaceInstance(updated);
      invalidaLista();
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) => deleteInstance(id),
    onSuccess: (_data, id) => {
      queryClient.setQueryData<InstanceDto[]>(listKey, (prev) =>
        prev ? prev.filter((item) => item.id !== id) : prev,
      );
      queryClient.removeQueries({ queryKey: instancesKeys.members(userId, id) });
      invalidaLista();
    },
  });

  const addAgent = useMutation({
    mutationFn: (input: { id: string; agentId: string }) =>
      addInstanceAgent(input.id, input.agentId),
    onSuccess: (agents, input) => {
      queryClient.setQueryData<InstanceDto[]>(listKey, (prev) =>
        prev?.map((item) => (item.id === input.id ? { ...item, agents } : item)),
      );
      invalidaLista();
    },
  });

  const removeAgent = useMutation({
    mutationFn: (input: { id: string; agentId: string }) =>
      removeInstanceAgent(input.id, input.agentId),
    onSuccess: (agents, input) => {
      queryClient.setQueryData<InstanceDto[]>(listKey, (prev) =>
        prev?.map((item) => (item.id === input.id ? { ...item, agents } : item)),
      );
      invalidaLista();
    },
  });

  const addMember = useMutation({
    mutationFn: (input: { id: string; userId: string }) =>
      addInstanceMember(input.id, input.userId),
    onSuccess: (member, input) => {
      queryClient.setQueryData<InstanceMemberDto[]>(
        membersKey(input.id),
        (prev) => {
          const list = prev ?? [];
          const next = list.some((entry) => entry.userId === member.userId)
            ? list.map((entry) =>
                entry.userId === member.userId ? member : entry,
              )
            : [...list, member];
          return sortMembers(next);
        },
      );
      void queryClient.invalidateQueries({ queryKey: membersKey(input.id) });
    },
  });

  const removeMember = useMutation({
    mutationFn: (input: { id: string; userId: string }) =>
      removeInstanceMember(input.id, input.userId),
    onSuccess: (_data, input) => {
      queryClient.setQueryData<InstanceMemberDto[]>(
        membersKey(input.id),
        (prev) =>
          prev ? prev.filter((entry) => entry.userId !== input.userId) : prev,
      );
      void queryClient.invalidateQueries({ queryKey: membersKey(input.id) });
    },
  });

  const transferOwnership = useMutation({
    mutationFn: (input: { id: string; userId: string }) =>
      patchInstance(input.id, { ownerId: input.userId }),
    onSuccess: (updated) => {
      // Il server risponde con l'istanza vista da chi ha passato il titolo: `role: "member"`.
      replaceInstance(updated);
      invalidaLista();
      void queryClient.invalidateQueries({
        queryKey: membersKey(updated.id),
      });
      // Chi ha passato il titolo non è più titolare: i segreti non si rileggono (e non
      // restano in cache addosso a chi non può più vederli).
      queryClient.removeQueries({
        queryKey: instancesKeys.secrets(userId, updated.id),
      });
    },
  });

  return {
    rename,
    remove,
    addAgent,
    removeAgent,
    addMember,
    removeMember,
    transferOwnership,
  };
}

/**
 * I **segreti** di un'istanza (ticket 208): li vede e li scrive **solo il titolare** — la
 * rotta risponde 403 a chi non lo è, quindi la query si accende solo per lui.
 */
export function useInstanceSecretsQuery(
  instanceId: string | null,
  enabled = true,
) {
  const userId = useCurrentUserId();
  return useQuery<InstanceSecretDto[]>({
    queryKey: instancesKeys.secrets(userId, instanceId ?? ""),
    queryFn: () => fetchInstanceSecrets(instanceId!),
    ...volatileQueryOptions,
    enabled: enabled && userId !== ANON_USER && Boolean(instanceId),
  });
}

/**
 * Scrivere e azzerare un segreto (ticket 208). Il server risponde con la voce aggiornata
 * (chiave, `set`, data) e **mai** con il valore: la cache si aggiorna con quella, senza
 * rileggere niente.
 */
export function useInstanceSecretMutations(instanceId: string) {
  const queryClient = useQueryClient();
  const userId = useCurrentUserId();
  const key = instancesKeys.secrets(userId, instanceId);

  const replace = (entry: InstanceSecretDto) => {
    queryClient.setQueryData<InstanceSecretDto[]>(key, (prev) =>
      prev
        ? prev.map((item) => (item.key === entry.key ? entry : item))
        : prev,
    );
  };

  const save = useMutation({
    mutationFn: (input: { key: string; value: string }) =>
      putInstanceSecret(instanceId, input.key, input.value),
    onSuccess: replace,
  });

  const remove = useMutation({
    mutationFn: (secretKey: string) =>
      deleteInstanceSecret(instanceId, secretKey),
    onSuccess: replace,
  });

  return { save, remove };
}
