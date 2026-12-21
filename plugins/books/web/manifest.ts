import { lazy } from "react";
import { BookOpen } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { definePlugin } from "@fuegolab/shared/plugin-validation";
import type { FrontendAppManifest } from "@/core/registry/types";
import { booksCapabilities } from "../capabilities";
import { bookHitlRenderers } from "./hitl/bookHitlRenderers";
import { useLibraryStatus } from "./useLibraryStatus";

export const booksManifest: FrontendAppManifest = definePlugin({
  id: "books",
  name: t("books.appName"),
  tagline: t("books.appTagline"),
  basePath: "/books",
  icon: BookOpen,
  category: "conoscenza",
  layout: "focus",
  hasPanel: true,
  frame: "core",
  defaultInstanceName: "La mia libreria",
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
  status: useLibraryStatus,
  // Dichiarati qui (ticket 168) perché servono anche al launcher, non solo alla chat.
  hitlRenderers: bookHitlRenderers,
  RootComponent: lazy(() => import("./BooksApp")),
});
