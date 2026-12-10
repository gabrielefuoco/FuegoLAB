import type { ComponentType, LazyExoticComponent } from "react";
import type { AccentColor, AgentMeta, AppId } from "@personal-os/shared/apps";

export type WorkspaceLayout = "focus" | "split" | "tabs";

export interface FrontendAppManifest {
  id: AppId;
  name: string;
  tagline: string;
  basePath: string;
  icon: ComponentType<{ className?: string }>;
  defaultAccent: AccentColor;
  agents: AgentMeta[];
  /** Layout di default del workspace: l utente puo sovrascriverlo col segmented. */
  workspaceLayout?: WorkspaceLayout;
  RootComponent: LazyExoticComponent<ComponentType>;
}
