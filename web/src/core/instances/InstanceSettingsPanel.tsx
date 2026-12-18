import { useEffect, useId, useMemo, useState } from "react";
import {
  Bot,
  Crown,
  Pencil,
  Plus,
  ShieldAlert,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Button, Chip, IconButton, SearchField } from "@/core/ui";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/core/ui/shadcn/dialog";
import { Input } from "@/core/ui/shadcn/input";
import { Label } from "@/core/ui/shadcn/label";
import type { InstanceAgentOption } from "./CreateInstanceDialog";
import type { InstanceDto, InstanceMemberDto, UserSummaryDto } from "./api";
import { InstanceSecretsSection } from "./InstanceSecretsSection";
import {
  useInstanceMembersQuery,
  useInstanceMutations,
  useUsersQuery,
} from "./queries";

/**
 * Il pannello dell'**istanza attiva** (ticket 176), dentro le impostazioni: nome, agenti
 * dentro, membri da aggiungere e togliere, cancella istanza.
 *
 * Il **titolare** amministra: rinomina, aggiunge/toglie agenti (almeno uno), aggiunge
 * scegliendo fra gli utenti già registrati (ricerca per nome o email), toglie membri, passa
 * il titolo, cancella l'istanza con una conferma a parole. Il **membro semplice** vede gli
 * stessi dati in sola lettura e nessun bottone di amministrazione: il server rifiuta
 * comunque (403), qui non si disegna nemmeno il comando.
 *
 * La lista delle istanze (rail compreso) resta la verità: le mutazioni stanno in
 * `useInstanceMutations` e la invalidano a ogni successo.
 *
 * I **segreti** dell'istanza (ticket 208) stanno in `InstanceSecretsSection`: li vede e li
 * scrive **solo il titolare** (le rotte rispondono 403 agli altri), quindi la sezione non si
 * disegna per un membro semplice.
 */
export interface InstanceSettingsPanelProps {
  instance: InstanceDto;
  /** Le definizioni d'agente dell'app (manifest): i candidati ad aggiungersi. */
  agents: readonly InstanceAgentOption[];
  /** L'istanza è stata cancellata: chi monta chiude il dialogo e sceglie dove andare. */
  onDeleted: (instanceId: string) => void;
}

/** Il nome leggibile di un agente dell'istanza: quello dell'istanza, o la definizione. */
export function instanceAgentLabel(
  agent: { agentId: string; name: string | null },
  definitions: readonly InstanceAgentOption[],
): string {
  const custom = agent.name?.trim();
  if (custom) return custom;
  const definition = definitions.find((option) => option.id === agent.agentId);
  return definition?.name ?? agent.agentId;
}

/**
 * Gli utenti che si possono ancora aggiungere: via chi è già membro, e con una ricerca
 * (**per nome o email**) quando c'è testo.
 */
export function filterUserChoices(
  users: readonly UserSummaryDto[],
  memberIds: ReadonlySet<string>,
  query: string,
): UserSummaryDto[] {
  const needle = query.trim().toLowerCase();
  return users.filter((user) => {
    if (memberIds.has(user.id)) return false;
    if (!needle) return true;
    return (
      user.name.toLowerCase().includes(needle) ||
      user.email.toLowerCase().includes(needle)
    );
  });
}

function messaggioErrore(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim() ? error.message : fallback;
}

const TITOLO_SEZIONE =
  "flex items-center gap-1.5 px-1 pb-1 text-micro font-medium uppercase tracking-wider text-muted";

export function InstanceSettingsPanel({
  instance,
  agents: definitions,
  onDeleted,
}: InstanceSettingsPanelProps) {
  const nameId = useId();
  const isOwner = instance.role === "owner";

  const {
    rename,
    remove: deleteInstance,
    addAgent,
    removeAgent,
    addMember,
    removeMember,
    transferOwnership,
  } = useInstanceMutations(instance.appId);

  // I membri li vede ogni membro; l'elenco degli utenti registrati si chiede solo quando
  // il picker del titolare esiste davvero.
  const membersQuery = useInstanceMembersQuery(instance.id);
  const usersQuery = useUsersQuery(isOwner);

  const [name, setName] = useState(instance.name);
  useEffect(() => {
    setName(instance.name);
  }, [instance.name]);

  const [memberSearch, setMemberSearch] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [transferTarget, setTransferTarget] = useState<InstanceMemberDto | null>(null);

  const members = membersQuery.data ?? [];
  const memberIds = useMemo(
    () => new Set(members.map((member) => member.userId)),
    [members],
  );
  const candidateMembers = useMemo(
    () => filterUserChoices(usersQuery.data ?? [], memberIds, memberSearch),
    [usersQuery.data, memberIds, memberSearch],
  );

  const orderedAgents = useMemo(
    () => [...instance.agents].sort((a, b) => a.sort - b.sort),
    [instance.agents],
  );
  const presentAgentIds = useMemo(
    () => new Set(instance.agents.map((agent) => agent.agentId)),
    [instance.agents],
  );
  const addableAgents = useMemo(
    () => definitions.filter((agent) => !presentAgentIds.has(agent.id)),
    [definitions, presentAgentIds],
  );
  const lastAgent = orderedAgents.length <= 1;

  const trimmedName = name.trim();
  const canRename =
    isOwner &&
    trimmedName.length > 0 &&
    trimmedName !== instance.name &&
    !rename.isPending;

  const submitRename = async () => {
    if (!canRename) return;
    try {
      await rename.mutateAsync({ id: instance.id, name: trimmedName });
    } catch {
      // l'errore resta sotto il campo (`rename.error`)
    }
  };

  const confirmDeleteInstance = async () => {
    try {
      await deleteInstance.mutateAsync(instance.id);
      setConfirmDelete(false);
      onDeleted(instance.id);
    } catch {
      setConfirmDelete(false);
    }
  };

  const confirmTransfer = async () => {
    const target = transferTarget;
    if (!target) return;
    try {
      await transferOwnership.mutateAsync({ id: instance.id, userId: target.userId });
      setTransferTarget(null);
    } catch {
      setTransferTarget(null);
    }
  };

  const agentsError = addAgent.error ?? removeAgent.error;
  const membersError = addMember.error ?? removeMember.error;
  const deleteError = deleteInstance.error;
  const transferError = transferOwnership.error;

  return (
    <div className="space-y-6">
      {/* ── Nome ───────────────────────────────────────────────────────────── */}
      <section className="space-y-1" aria-label={t("instanceSettings.nameTitle")}>
        <h3 className={TITOLO_SEZIONE}>
          <Pencil className="h-3.5 w-3.5" /> {t("instanceSettings.nameTitle")}
        </h3>
        {isOwner ? (
          <form
            className="flex flex-col gap-2 rounded-card bg-canvas p-3"
            onSubmit={(event) => {
              event.preventDefault();
              void submitRename();
            }}
          >
            <Label htmlFor={nameId}>{t("instanceSettings.nameLabel")}</Label>
            <div className="flex items-center gap-2">
              <Input
                id={nameId}
                surface="elevated"
                maxLength={120}
                disabled={rename.isPending}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <Button
                type="submit"
                size="sm"
                loading={rename.isPending}
                disabled={!canRename}
              >
                {t("common.save")}
              </Button>
            </div>
            {rename.error ? (
              <p role="alert" className="text-meta text-danger">
                {messaggioErrore(rename.error, t("instanceSettings.renameFailed"))}
              </p>
            ) : null}
          </form>
        ) : (
          <div className="rounded-card bg-canvas px-4 py-3">
            <p className="truncate text-body font-medium text-primary">{instance.name}</p>
          </div>
        )}
      </section>

      {/* ── Agenti ─────────────────────────────────────────────────────────── */}
      <section className="space-y-1" aria-label={t("instanceSettings.agentsTitle")}>
        <h3 className={TITOLO_SEZIONE}>
          <Bot className="h-3.5 w-3.5" /> {t("instanceSettings.agentsTitle")}
        </h3>
        <div className="overflow-hidden rounded-card bg-canvas">
          {orderedAgents.map((agent) => {
            const label = instanceAgentLabel(agent, definitions);
            return (
              <div
                key={agent.agentId}
                className="flex items-center gap-2 border-b border-subtle px-4 py-3 last:border-b-0"
              >
                <span className="min-w-0 flex-1 truncate text-body text-primary">
                  {label}
                </span>
                {isOwner ? (
                  <IconButton
                    size="sm"
                    variant="ghost"
                    disabled={lastAgent || removeAgent.isPending}
                    onClick={() =>
                      removeAgent.mutate({ id: instance.id, agentId: agent.agentId })
                    }
                    aria-label={t("instanceSettings.removeAgentAria", { name: label })}
                  >
                    <X className="h-3.5 w-3.5" />
                  </IconButton>
                ) : null}
              </div>
            );
          })}
        </div>
        {isOwner ? (
          <>
            {lastAgent ? (
              <p className="px-1 text-micro text-muted">
                {t("instanceSettings.agentsMinimum")}
              </p>
            ) : null}
            <div className="space-y-2 px-1 pt-2">
              <span className="text-meta font-medium text-secondary">
                {t("instanceSettings.addAgentLabel")}
              </span>
              {addableAgents.length > 0 ? (
                <div
                  className="flex flex-wrap gap-2"
                  role="group"
                  aria-label={t("instanceSettings.addAgentLabel")}
                >
                  {addableAgents.map((agent) => {
                    const label = agent.name ?? agent.id;
                    return (
                      <Chip
                        key={agent.id}
                        size="sm"
                        tone="accent"
                        aria-label={t("instanceSettings.addAgentAria", { name: label })}
                        onClick={() =>
                          addAgent.mutate({ id: instance.id, agentId: agent.id })
                        }
                      >
                        <Plus className="h-3.5 w-3.5" />
                        {label}
                      </Chip>
                    );
                  })}
                </div>
              ) : (
                <p className="text-micro text-muted">
                  {t("instanceSettings.allAgentsPresent")}
                </p>
              )}
              <p className="text-micro text-muted">{t("instanceSettings.agentsHint")}</p>
            </div>
          </>
        ) : null}
        {agentsError ? (
          <p role="alert" className="px-1 text-meta text-danger">
            {messaggioErrore(agentsError, t("instanceSettings.agentsUpdateFailed"))}
          </p>
        ) : null}
      </section>

      {/* ── Membri ─────────────────────────────────────────────────────────── */}
      <section className="space-y-1" aria-label={t("instanceSettings.membersTitle")}>
        <h3 className={TITOLO_SEZIONE}>
          <Users className="h-3.5 w-3.5" /> {t("instanceSettings.membersTitle")}
        </h3>

        {membersQuery.isLoading && membersQuery.data === undefined ? (
          <p role="status" className="px-1 text-meta text-muted">
            {t("instanceSettings.membersLoading")}
          </p>
        ) : membersQuery.isError && membersQuery.data === undefined ? (
          <div className="flex items-center gap-2 px-1">
            <p role="alert" className="text-meta text-danger">
              {messaggioErrore(
                membersQuery.error,
                t("instanceSettings.membersLoadError"),
              )}
            </p>
            <Button size="sm" variant="ghost" onClick={() => void membersQuery.refetch()}>
              {t("common.retry")}
            </Button>
          </div>
        ) : (
          <div className="overflow-hidden rounded-card bg-canvas">
            {members.map((member) => (
              <div
                key={member.userId}
                className="flex items-center gap-2 border-b border-subtle px-4 py-3 last:border-b-0"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-body font-medium text-primary">
                    {member.name}
                  </div>
                  <div className="truncate text-meta text-secondary">
                    {member.email}
                  </div>
                </div>
                <Chip
                  size="sm"
                  tone={member.role === "owner" ? "accent" : "neutral"}
                  className="shrink-0"
                >
                  {member.role === "owner" ? (
                    <Crown className="h-3 w-3" aria-hidden="true" />
                  ) : null}
                  {member.role === "owner"
                    ? t("instanceSettings.roleOwner")
                    : t("instanceSettings.roleMember")}
                </Chip>
                {isOwner && member.role !== "owner" ? (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t("instanceSettings.makeOwnerAria", {
                        name: member.name,
                      })}
                      onClick={() => setTransferTarget(member)}
                    >
                      {t("instanceSettings.makeOwner")}
                    </Button>
                    <IconButton
                      size="sm"
                      variant="ghost"
                      disabled={removeMember.isPending}
                      aria-label={t("instanceSettings.removeMemberAria", {
                        name: member.name,
                      })}
                      onClick={() =>
                        removeMember.mutate({
                          id: instance.id,
                          userId: member.userId,
                        })
                      }
                    >
                      <X className="h-3.5 w-3.5" />
                    </IconButton>
                  </>
                ) : null}
              </div>
            ))}
          </div>
        )}

        {isOwner ? (
          <p className="px-1 text-micro text-muted">
            {t("instanceSettings.ownerCannotLeave")}
          </p>
        ) : null}

        {isOwner ? (
          <div className="space-y-2 px-1 pt-2">
            <span className="text-meta font-medium text-secondary">
              {t("instanceSettings.addMemberLabel")}
            </span>
            <SearchField
              variant="bordered"
              value={memberSearch}
              onChange={setMemberSearch}
              placeholder={t("instanceSettings.memberSearchPlaceholder")}
              ariaLabel={t("instanceSettings.memberSearchAria")}
            />
            {usersQuery.isError && usersQuery.data === undefined ? (
              <p role="alert" className="text-meta text-danger">
                {messaggioErrore(usersQuery.error, t("instanceSettings.usersLoadError"))}
              </p>
            ) : candidateMembers.length > 0 ? (
              <ul className="overflow-hidden rounded-card bg-canvas">
                {candidateMembers.map((user) => (
                  <li
                    key={user.id}
                    className="border-b border-subtle last:border-b-0"
                  >
                    <button
                      type="button"
                      aria-label={t("instanceSettings.addMemberAria", {
                        name: user.name,
                      })}
                      disabled={addMember.isPending}
                      onClick={() =>
                        addMember.mutate({ id: instance.id, userId: user.id })
                      }
                      className="tap-target flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-elevated disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-body font-medium text-primary">
                          {user.name}
                        </span>
                        <span className="block truncate text-meta text-secondary">
                          {user.email}
                        </span>
                      </span>
                      <UserPlus
                        className="h-4 w-4 shrink-0 text-muted"
                        aria-hidden="true"
                      />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-micro text-muted">
                {usersQuery.isLoading && usersQuery.data === undefined
                  ? t("common.loading")
                  : t("instanceSettings.noUsers")}
              </p>
            )}
          </div>
        ) : null}

        {membersError || transferError ? (
          <p role="alert" className="px-1 text-meta text-danger">
            {messaggioErrore(
              membersError ?? transferError,
              membersError
                ? t("instanceSettings.membersUpdateFailed")
                : t("instanceSettings.transferFailed"),
            )}
          </p>
        ) : null}
      </section>

      {/* ── Segreti (solo titolare, ticket 208) ────────────────────────────── */}
      {isOwner ? <InstanceSecretsSection instanceId={instance.id} /> : null}

      {/* ── Cancella istanza (solo titolare) ───────────────────────────────── */}
      {isOwner ? (
        <section className="space-y-1" aria-label={t("instanceSettings.deleteTitle")}>
          <h3 className={TITOLO_SEZIONE}>
            <ShieldAlert className="h-3.5 w-3.5" /> {t("instanceSettings.deleteTitle")}
          </h3>
          <div className="flex flex-wrap items-center gap-3 rounded-card bg-canvas p-3">
            <div className="min-w-0 flex-1">
              <p className="text-body font-medium text-primary">
                {t("instanceSettings.deleteTitle")}
              </p>
              <p className="text-meta text-muted">{t("instanceSettings.deleteHint")}</p>
            </div>
            <Button
              size="sm"
              variant="danger"
              leadingIcon={<Trash2 className="h-3.5 w-3.5" />}
              onClick={() => setConfirmDelete(true)}
            >
              {t("instanceSettings.deleteAction")}
            </Button>
          </div>
          {deleteError ? (
            <p role="alert" className="px-1 text-meta text-danger">
              {messaggioErrore(deleteError, t("instanceSettings.deleteFailed"))}
            </p>
          ) : null}
        </section>
      ) : null}

      {/* Conferma di cancellazione: a parole, mai un `window.confirm`. */}
      <AlertDialog
        open={confirmDelete}
        onOpenChange={(open) => {
          if (!open && !deleteInstance.isPending) setConfirmDelete(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("instanceSettings.deleteConfirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("instanceSettings.deleteConfirmBody", { name: instance.name })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteInstance.isPending}>
              {t("common.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              loading={deleteInstance.isPending}
              onClick={() => void confirmDeleteInstance()}
            >
              {t("instanceSettings.deleteConfirmAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Passaggio del titolo: solo il titolare, con conferma. */}
      <AlertDialog
        open={transferTarget !== null}
        onOpenChange={(open) => {
          if (!open && !transferOwnership.isPending) setTransferTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("instanceSettings.transferConfirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("instanceSettings.transferConfirmBody", {
                name: transferTarget?.name ?? "",
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={transferOwnership.isPending}>
              {t("common.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              loading={transferOwnership.isPending}
              onClick={() => void confirmTransfer()}
            >
              {t("instanceSettings.transferConfirmAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
