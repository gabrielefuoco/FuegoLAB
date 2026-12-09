import { lazy } from "react";
import { BookOpen } from "lucide-react";
import type { FrontendAppManifest } from "@/core/registry/types";

export const booksManifest: FrontendAppManifest = {
  id: "books",
  name: "Libri",
  tagline: "Cronologia letture e consigli",
  basePath: "/books",
  icon: BookOpen,
  defaultAccent: "yellow",
  agents: [
    {
      id: "librarian",
      name: "Libraio",
      description: "Registra letture e suggerisce nuovi titoli",
    },
  ],
  RootComponent: lazy(() => import("./BooksApp")),
};
