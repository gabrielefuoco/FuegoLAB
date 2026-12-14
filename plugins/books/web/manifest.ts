import { lazy } from "react";
import { BookOpen } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { definePlugin } from "@fuegolab/shared/plugin-validation";
import type { FrontendAppManifest } from "@/core/registry/types";
import { booksCapabilities } from "../capabilities";

export const booksManifest: FrontendAppManifest = definePlugin({
  id: "books",
  name: t("books.appName"),
  tagline: t("books.appTagline"),
  basePath: "/books",
  icon: BookOpen,
  accent: "yellow",
  layout: "focus",
  hasPanel: true,
  frame: "core",
  agents: [
    {
      id: "librarian",
      workspace: true,
      icon: BookOpen,
      name: t("books.librarianName"),
      description: t("books.librarianDesc"),
      starters: [
        t("books.starter1"),
        t("books.starter2"),
        t("books.starter3"),
      ],
    },
  ],
  capabilities: booksCapabilities,
  RootComponent: lazy(() => import("./BooksApp")),
});
