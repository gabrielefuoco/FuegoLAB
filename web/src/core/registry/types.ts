import type { ComponentType, LazyExoticComponent } from "react";
import type { AccentColor } from "@personal-os/shared/apps";
import type { PluginMeta, WorkspaceLayout } from "@personal-os/shared/plugin";

export type { AppFrameMode, WorkspaceLayout } from "@personal-os/shared/plugin";

/**
 * Manifest web di un plugin: il contratto condiviso (`PluginMeta`) più le sole parti
 * che vivono nel browser (icona, componente radice).
 *
 * Aggiungere un'app significa scrivere un oggetto così e registrarlo. La cornice
 * (header, chat, pannello, barra mobile, tablet, telefono) la rende il core; il
 * plugin dichiara agenti e contenuto del pannello.
 */
export interface FrontendAppManifest extends PluginMeta {
  icon: ComponentType<{ className?: string }>;
  accent: AccentColor;
  RootComponent: LazyExoticComponent<ComponentType>;
}

export type { AccentColor };
