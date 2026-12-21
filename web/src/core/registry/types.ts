import type { ComponentType, LazyExoticComponent } from "react";
import type { PluginAgentMeta, PluginMeta } from "@fuegolab/shared/plugin";
import type { HitlRendererEntry } from "@/core/hitl/types";

export type { AppFrameMode, WorkspaceLayout } from "@fuegolab/shared/plugin";

/**
 * Manifest web di un plugin: il contratto condiviso (`PluginMeta`) più le sole parti
 * che vivono nel browser (icona, componente radice).
 *
 * Aggiungere un'app significa scrivere un oggetto così e registrarlo. La cornice
 * (header, chat, pannello, barra mobile, tablet, telefono) la rende il core; il
 * plugin dichiara agenti e contenuto del pannello.
 */
/**
 * Il pannello dichiarato da un **agente** (ticket 195): quando quell'agente è attivo il core
 * rende questo, al posto del pannello condiviso del plugin (`panel` del `RootComponent`).
 */
export interface FrontendAgentPanel {
  /** Etichetta del pannello: pillola, testata e segmento dell'URL (`/a/<agente>/<slug>`). */
  label: string;
  /** Il contenuto del pannello: un componente (tipicamente `lazy`, come la radice). */
  component: ComponentType | LazyExoticComponent<ComponentType>;
}

/**
 * Un agente con la sua icona: la **dichiara il plugin** (è lui a sapere che il coach è un
 * manubrio e la nutrizionista una foglia), il core la mostra nel rail. Senza, resta l'iniziale.
 */
export interface FrontendAgentMeta extends PluginAgentMeta {
  icon?: ComponentType<{ className?: string }>;
  /**
   * Il **pannello dell'agente** (ticket 195): cambiando agente nel rail, il pannello cambia
   * e mostra quello di chi è attivo. Senza, l'agente eredita il pannello **condiviso** del
   * plugin (quello che il `RootComponent` passa ad `AppWorkspace`: è l'eccezione, il caso
   * di Fitness e Libri). Senza né l'uno né l'altro, l'agente non ha pannello.
   */
  panel?: FrontendAgentPanel;
}

export interface FrontendAppManifest extends Omit<PluginMeta, "agents"> {
  agents: FrontendAgentMeta[];
  icon: ComponentType<{ className?: string }>;
  /**
   * La **riga di stato viva** dell'app in Home (D11, ticket T09 punto 5): un hook React, non un
   * componente. Restituisce il testo da mostrare sotto il nome (es. «12 da leggere», «3 giorni
   * fa») oppure `null` se non c'è niente da dire — e in quel caso la Home ricade sul conteggio
   * dei non letti, o non mostra alcuna riga.
   *
   * Convenzione: l'hook fa una query **leggera** (una sola rotta, già in cache React Query) e
   * non lancia mai: in errore o in caricamento torna `null`. Lo implementano i plugin in T16
   * (Libri, Viaggi, Briefing, Studio); il core lo legge con `useAppStatus(app)`.
   */
  status?: () => string | null;
  RootComponent: LazyExoticComponent<ComponentType>;
  /**
   * Le card HITL del plugin (ticket 168): il plugin le **dichiara** qui perché non servono
   * solo dentro la sua chat. Il launcher mostra le azioni in attesa di tutte le app e non
   * conosce i domini: senza questo campo dovrebbe importare i plugin uno per uno. Opzionale:
   * un'app senza proposte HITL non dichiara niente.
   */
  hitlRenderers?: Record<string, HitlRendererEntry<any>>;
}
