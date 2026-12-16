import type { ComponentType, LazyExoticComponent } from "react";
import type { AccentColor } from "@fuegolab/shared/apps";
import type { PluginAgentMeta, PluginMeta, WorkspaceLayout } from "@fuegolab/shared/plugin";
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
 * Un agente con la sua icona: la **dichiara il plugin** (è lui a sapere che il coach è un
 * manubrio e la nutrizionista una foglia), il core la mostra nel rail. Senza, resta l'iniziale.
 */
export interface FrontendAgentMeta extends PluginAgentMeta {
  icon?: ComponentType<{ className?: string }>;
}

export interface FrontendAppManifest extends Omit<PluginMeta, "agents"> {
  agents: FrontendAgentMeta[];
  icon: ComponentType<{ className?: string }>;
  accent: AccentColor;
  RootComponent: LazyExoticComponent<ComponentType>;
  /**
   * Le card HITL del plugin (ticket 168): il plugin le **dichiara** qui perché non servono
   * solo dentro la sua chat. Il launcher mostra le azioni in attesa di tutte le app e non
   * conosce i domini: senza questo campo dovrebbe importare i plugin uno per uno. Opzionale:
   * un'app senza proposte HITL non dichiara niente.
   */
  hitlRenderers?: Record<string, HitlRendererEntry<any>>;
}

export type { AccentColor };
