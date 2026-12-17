import { Hono } from "hono";
import { Type } from "typebox";
import type { AppEnv } from "../auth/types";
import { defineRoute } from "../http/defineRoute";
import {
  createLinkPreviewFetcher,
  type LinkPreviewFetcher,
  type LinkPreviewFetcherOptions,
} from "./fetcher";

export interface LinkPreviewRoutesDeps extends LinkPreviewFetcherOptions {
  fetcher?: LinkPreviewFetcher;
}

const LinkPreviewQuery = Type.Object({
  url: Type.String({ minLength: 1, maxLength: 2048 }),
});

/**
 * `GET /api/link-preview?url=…` — anteprima OpenGraph di un link nudo.
 *
 * Protetta come le altre rotte del Core (sta nel router `api` autenticato). La risposta
 * è sempre `200 { preview }` quando l'URL è valido: se il sito non risponde, è privato o
 * non ha OpenGraph, `preview` è `null` e il client lascia il link com'era.
 */
export function createLinkPreviewRoutes(
  deps: LinkPreviewRoutesDeps = {},
): Hono<AppEnv> {
  const router = new Hono<AppEnv>();
  const fetcher = deps.fetcher ?? createLinkPreviewFetcher(deps);

  defineRoute(router, {
    method: "get",
    path: "/link-preview",
    query: LinkPreviewQuery,
    handler: async ({ query }) => {
      const preview = await fetcher.fetchPreview(query.url);
      return { preview };
    },
  });

  return router;
}
