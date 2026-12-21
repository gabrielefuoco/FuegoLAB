export {
  AppearancePanel,
  type AppearancePanelProps,
} from "./AppearancePanel";
export {
  AppWorkspace,
  type AppWorkspacePanel,
  type AppWorkspaceProps,
  type AppWorkspaceTab,
  type WorkspacePanelState,
} from "./AppWorkspace";
export { AppSidebar, type AppSidebarProps } from "./AppSidebar";
export { BrandMark } from "./BrandMark";
export { FilePage, type FilePageProps } from "./FilePage";
export {
  InstancesEmptyState,
  InstancesLoadingState,
  type InstancesEmptyStateProps,
} from "./InstancesEmptyState";
export {
  SettingsDialog,
  type SettingsDialogProps,
  type SettingsInstance,
} from "./SettingsDialog";
export {
  CHAT_MIN,
  PANEL_DEFAULT,
  PANEL_MAX,
  PANEL_MIN,
  agentBadgeLabel,
  agentInitial,
  agentRailVisible,
  agentStoreKey,
  chatTimeLabel,
  clampPanelWidth,
  dayBucket,
  groupChats,
  instanceAgents,
  instanceInitial,
  instancePhase,
  instanceRailVisible,
  instanceStoreKey,
  panelMaxWidth,
  panelSegment,
  parseShellPath,
  pickActiveAgentId,
  pickActiveInstanceId,
  readStoredAgent,
  readStoredInstance,
  resolveAgentId,
  shellPath,
  subPath,
  writeStoredAgent,
  writeStoredInstance,
  type AgentLike,
  type ChatGroup,
  type InstanceLike,
  type InstancePhase,
  type ShellRoute,
  type ShellSurface,
} from "./shell";
