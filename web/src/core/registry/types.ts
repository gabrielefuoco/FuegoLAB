import type { ComponentType, LazyExoticComponent } from "react";
import type { AccentColor, AgentMeta, AppId } from "@personal-os/shared/apps";

export interface FrontendAppManifest {
  id: AppId;
  name: string;
  tagline: string;
  basePath: string;
  icon: ComponentType<{ className?: string }>;
  defaultAccent: AccentColor;
  agents: AgentMeta[];
  RootComponent: LazyExoticComponent<ComponentType>;
}
