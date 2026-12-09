import type { ComponentType } from "react";
import type { PendingAction } from "@personal-os/shared/hitl";

export interface HitlCardBodyProps<TPayload = unknown> {
  action: PendingAction<TPayload>;
  draft: TPayload;
  onDraftChange: (patch: Partial<TPayload>) => void;
  disabled: boolean;
}

export interface HitlRendererEntry<TPayload = unknown> {
  getHeader: (draft: TPayload) => {
    label: string;
    tone: "accent" | "neutral" | "danger";
  };
  CardBody: ComponentType<HitlCardBodyProps<TPayload>>;
  ReceiptRow: ComponentType<{
    action: PendingAction<TPayload>;
    onQuickEdit?: () => void;
  }>;
}
