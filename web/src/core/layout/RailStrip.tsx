import { House, PanelLeftOpen, Plus, Settings } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { UnreadBadge, useUnreadBadges } from "@/core/notifications";
import { IconButton, Tooltip, cn } from "@/core/ui";
import { agentInitial, instanceInitial } from "./shell";
import type { AgentLike, InstanceLike } from "./shell";
import { BrandMark } from "./BrandMark";

export interface RailStripProps {
  /** Gli agenti del manifest; vuoto o uno solo = nessun bottone agente. */
  agents?: readonly AgentLike[];
  activeAgentId?: string | null;
  onSelectAgent?: (agentId: string) => void;
  /**
   * Le istanze dell'app (ticket 175): compaiono solo quando il livello istanza esiste
   * (più d'una, o un'app senza istanza di default). Stanno **sopra** gli agenti, nella
   * stessa striscia da 56 px: due rail affiancati costavano 56 px in più a ogni schermo.
   */
  instances?: readonly InstanceLike[];
  activeInstanceId?: string | null;
  onSelectInstance?: (instanceId: string) => void;
  /** Il «+» in fondo all'elenco delle istanze: apre la creazione. */
  onNewInstance?: () => void;
  onLauncher: () => void;
  onSettings: () => void;
  onNewChat: () => void;
  /** Apre/chiude la cronologia. Comando suo, con la sua icona, in tutte e due le forme. */
  onToggleHistory: () => void;
  /** `true` = la colonna della cronologia è visibile accanto. */
  historyOpen: boolean;
  /** `aria-label` del `<nav>`: cambia con la forma (rail agenti / cronologia). */
  ariaLabel: string;
  className?: string;
}

/**
 * La striscia da 56 px: **una sola** per il rail degli agenti e per la colonna chiusa di
 * un'app a un agente.
 *
 * Prima erano due componenti con lo stesso compito e inventari diversi: il rail aveva il
 * marchio, il toggle e gli agenti **senza** «nuova chat»; la striscia chiusa aveva il marchio, il
 * toggle, «nuova chat» e le impostazioni **senza** agenti; e il passo verticale differiva di 4 px
 * (`pt-1` sul gruppo agenti). La regola che le unifica è quella già scritta in DESIGN: *ciò che
 * non dipende dall'agente sta nella striscia; ciò che dipende dall'agente sta nella colonna* —
 * e «nuova chat» non cambia significato cambiando agente, quindi sta in tutte e due.
 *
 * Ordine: marchio (apre la cronologia quando è chiusa) · nuova chat (solo da chiusa) ·
 * [agenti] · spazio · casa (→ Launcher) · impostazioni. Ogni bottone è un `IconButton md`
 * (36×36) con il suo popup: stessa scatola, stesso nome.
 */
export function RailStrip({
  agents = [],
  activeAgentId = null,
  onSelectAgent,
  instances = [],
  activeInstanceId = null,
  onSelectInstance,
  onNewInstance,
  onLauncher,
  onSettings,
  onNewChat,
  onToggleHistory,
  historyOpen,
  ariaLabel,
  className,
}: RailStripProps) {
  const badges = useUnreadBadges();
  return (
    <nav
      aria-label={ariaLabel}
      className={cn(
        // `h-full`: da sola (colonna chiusa di un'app a un agente) il padre è un `<aside>` alto
        // tutto, ma senza altezza esplicita il `flex-1` degli agenti non spinge niente e casa e
        // impostazioni restavano appiccicate in cima.
        "relative z-[var(--z-floating)] flex h-full w-14 shrink-0 flex-col items-center gap-1 bg-surface py-3",
        className,
      )}
    >
      {/*
       * Il marchio, primo elemento in entrambe le forme. Da **chiusa** è il comando che apre la
       * colonna: ci passi sopra e diventa l'icona «apri». Da **aperta** non ha nessuna funzione
       * (è l'insegna della striscia, come in testata alla colonna): chiudere è il
       * `PanelLeftClose` della testata, che c'è sia con un agente solo sia col rail.
       */}
      {historyOpen ? (
        <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center">
          <BrandMark className="h-9 w-9" />
        </span>
      ) : (
        <Tooltip label={t("shell.expandAria")}>
          <IconButton
            size="md"
            variant="ghost"
            onClick={onToggleHistory}
            aria-label={t("shell.expandAria")}
            className="group/brand relative hover:bg-elevated pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:after:inset-0"
          >
            <BrandMark className="h-9 w-9 transition-opacity group-hover/brand:opacity-0" />
            <PanelLeftOpen
              aria-hidden="true"
              className="absolute h-4 w-4 opacity-0 transition-opacity group-hover/brand:opacity-100"
            />
          </IconButton>
        </Tooltip>
      )}

      {/*
       * «Nuova chat» sta nella striscia **solo a colonna chiusa**: aperta, il comando è il
       * bottone grande in cima alla lista — averlo in due posti nella stessa schermata era un
       * doppione (visto a schermo: due «+» a 40 px di distanza).
       */}
      {!historyOpen ? (
        <Tooltip label={t("shell.newChat")}>
          <IconButton
            size="md"
            variant="soft"
            onClick={onNewChat}
            aria-label={t("shell.newChat")}
            className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:after:inset-0"
          >
            <Plus className="h-4 w-4" />
          </IconButton>
        </Tooltip>
      ) : null}

      {/*
       * Niente `overflow` qui: un contenitore scorrevole taglia **anche** in orizzontale, e i
       * popup delle icone uscivano mozzati. Gli agenti di un manifest sono pochi per disegno
       * (uno per dominio): se un giorno fossero troppi, il problema è il manifest, non il rail.
       */}
      <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-1">
        {instances.length > 0 ? (
          <div
            role="group"
            aria-label={t("shell.instancesAria")}
            className="flex w-full flex-col items-center gap-1"
          >
            {instances.map((instance) => {
              const attiva = instance.id === activeInstanceId;
              const nonLette = badges.byInstanceId[instance.id] ?? 0;
              return (
                <Tooltip key={instance.id} label={instance.name}>
                  <IconButton
                    size="md"
                    variant={attiva ? "accent" : "ghost"}
                    onClick={() => onSelectInstance?.(instance.id)}
                    aria-pressed={attiva}
                    aria-label={
                      nonLette > 0
                        ? `${t("shell.openInstance", { name: instance.name })}, ${t("notifications.badgeAria", { count: nonLette })}`
                        : t("shell.openInstance", { name: instance.name })
                    }
                    className={cn(
                      "relative text-meta font-semibold uppercase pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:after:inset-0",
                      !attiva && "hover:bg-elevated",
                    )}
                  >
                    <span aria-hidden="true">{instanceInitial(instance.name)}</span>
                    <UnreadBadge
                      count={nonLette}
                      className="absolute -right-0.5 -top-0.5"
                    />
                  </IconButton>
                </Tooltip>
              );
            })}
            {onNewInstance ? (
              <Tooltip label={t("shell.newInstance")}>
                <IconButton
                  size="md"
                  variant="ghost"
                  onClick={onNewInstance}
                  aria-label={t("shell.newInstance")}
                  className="hover:bg-elevated pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:after:inset-0"
                >
                  <Plus className="h-4 w-4" />
                </IconButton>
              </Tooltip>
            ) : null}
          </div>
        ) : null}

        {instances.length > 0 && agents.length > 0 ? (
          <span aria-hidden="true" className="my-0.5 h-px w-6 bg-subtle" />
        ) : null}

        {agents.map((agent) => {
          const attivo = agent.id === activeAgentId;
          const etichetta = [agent.name ?? agent.id, agent.badgeLabel]
            .filter((parte, indice, tutte) => Boolean(parte) && tutte.indexOf(parte) === indice)
            .join(" · ");
          return (
            <Tooltip key={agent.id} label={etichetta}>
              <IconButton
                size="md"
                variant={attivo ? "accent" : "ghost"}
                onClick={() => onSelectAgent?.(agent.id)}
                aria-pressed={attivo}
                aria-label={t("shell.selectAgent", { name: agent.name ?? agent.id })}
                className={cn(
                  "text-meta font-semibold uppercase pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:after:inset-0",
                  !attivo && "hover:bg-elevated",
                )}
              >
                {/*
                 * L'icona del dominio, se il plugin la dichiara (manubrio, foglia…): una «C» e
                 * una «N» in due cerchi dicono chi è solo passandoci sopra. Senza icona resta
                 * l'iniziale — un avatar da inventare a 36 px non si legge.
                 */}
                {agent.icon ? (
                  <agent.icon className="h-4 w-4" />
                ) : (
                  <span aria-hidden="true">{agentInitial(agent)}</span>
                )}
              </IconButton>
            </Tooltip>
          );
        })}
      </div>

      {/* In fondo: casa (→ Launcher) e, **sotto**, le impostazioni. La casa non sta in cima:
          in cima c'è il marchio, che apre la cronologia. */}
      <div className="flex flex-col items-center gap-1">
        <Tooltip label={t("launcher.backToLauncher")}>
          <IconButton
            size="md"
            variant="ghost"
            onClick={onLauncher}
            aria-label={
              badges.total > 0
                ? `${t("launcher.backToLauncher")}, ${t("notifications.badgeAria", { count: badges.total })}`
                : t("launcher.backToLauncher")
            }
            className="relative hover:bg-elevated pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:after:inset-0"
          >
            <House className="h-4 w-4" />
            <UnreadBadge
              count={badges.total}
              className="absolute -right-0.5 -top-0.5"
            />
          </IconButton>
        </Tooltip>
        <Tooltip label={t("shell.settings")}>
          <IconButton
            size="md"
            variant="ghost"
            onClick={onSettings}
            aria-label={t("shell.settings")}
            className="hover:bg-elevated pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:after:inset-0"
          >
            <Settings className="h-4 w-4" />
          </IconButton>
        </Tooltip>
      </div>
    </nav>
  );
}
