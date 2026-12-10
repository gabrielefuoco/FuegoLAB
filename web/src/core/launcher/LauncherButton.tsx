import { LayoutGrid } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { t } from "@/core/i18n/strings.it";
import { IconButton, type IconButtonProps } from "@/core/ui";

export interface LauncherButtonProps
  extends Omit<IconButtonProps, "children" | "onClick"> {
  label?: string;
}

export function LauncherButton({
  label = t("launcher.backToLauncher"),
  variant = "ghost",
  size = "md",
  ...rest
}: LauncherButtonProps) {
  const navigate = useNavigate();

  return (
    <IconButton
      variant={variant}
      size={size}
      onClick={() => navigate("/")}
      aria-label={label}
      title={label}
      {...rest}
    >
      <LayoutGrid className="h-4 w-4" />
    </IconButton>
  );
}
