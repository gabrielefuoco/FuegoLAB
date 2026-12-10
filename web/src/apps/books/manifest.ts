import { lazy } from "react";
import { BookOpen } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import type { FrontendAppManifest } from "@/core/registry/types";

export const booksManifest: FrontendAppManifest = {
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
      name: t("books.librarianName"),
      description: t("books.librarianDesc"),
    },
  ],
  RootComponent: lazy(() => import("./BooksApp")),
};
