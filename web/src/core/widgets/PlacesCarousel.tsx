import { useEffect, useMemo, useRef, useState } from "react";
import { defineComponent, type ComponentRenderProps } from "@openuidev/react-lang";
import { openuiChatLibrary } from "@openuidev/react-ui/genui-lib";
import { Clock, Coffee, ExternalLink, MapPin, MessageSquarePlus, Utensils } from "lucide-react";
import { requestArtifactDraft } from "@/core/artifacts/chatDraft";
import { t } from "@/core/i18n/strings.it";
import { PhotoViewer, cn, type PhotoViewerItem } from "@/core/ui";

export interface PlaceCardData {
  name: string;
  rating: number;
  price: string;
  hours: string;
  address: string;
  note: string;
  lat: number;
  lng: number;
}

interface PlaceCardNode {
  props?: Partial<PlaceCardData>;
}

export interface PlacesCarouselProps {
  title?: string;
  subtitle?: string;
  /** Terzo argomento posizionale storico (oggi stringa vuota da T15): mantenuto nello schema Zod e ignorato in UI. */
  days?: string;
  places?: PlaceCardNode[];
}

/**
 * Costruisce gli schema Zod v4 partendo dai tipi già presenti in `openuiChatLibrary`
 * (così `web` non deve dichiarare `zod` come dipendenza diretta). L'ordine dei campi
 * definisce la firma posizionale in OpenUI Lang:
 * - `PlaceCard(name, rating, price, hours, address, note, lat, lng)`
 * - `PlacesCarousel(title, subtitle, days, places)` — `days` resta stringa (vuota) per compatibilità con T15 e messaggi salvati.
 */
function buildPlaceSchemas() {
  const inputProps = openuiChatLibrary.components.Input!.props as unknown as {
    shape: { name: unknown };
    pick: (keys: Record<string, true>) => {
      extend: (shape: Record<string, unknown>) => unknown;
    };
  };
  const sliderProps = openuiChatLibrary.components.Slider!.props as unknown as {
    shape: { min: unknown };
  };
  const strSchema = inputProps.shape.name;
  const numSchema = sliderProps.shape.min;
  const emptyObj = inputProps.pick({});

  const placeCardSchema = emptyObj.extend({
    name: strSchema,
    rating: numSchema,
    price: strSchema,
    hours: strSchema,
    address: strSchema,
    note: strSchema,
    lat: numSchema,
    lng: numSchema,
  });

  return { strSchema, emptyObj, placeCardSchema };
}

const { emptyObj, strSchema, placeCardSchema } = buildPlaceSchemas();

export const PlaceCard = defineComponent({
  name: "PlaceCard",
  props: placeCardSchema as never,
  description:
    "Single place card: PlaceCard(name, rating, price, hours, address, note, lat, lng)",
  component: () => null,
});

const placesCarouselSchema = emptyObj.extend({
  title: strSchema,
  subtitle: strSchema,
  days: strSchema,
  places: (PlaceCard.ref as unknown as { array: () => unknown }).array(),
});

const MAX_PLACE_PHOTOS = 10;

function buildPlacePhotoParams(
  place: Pick<PlaceCardData, "name"> &
    Partial<Pick<PlaceCardData, "address" | "lat" | "lng">>,
): string[] {
  const params = [`name=${encodeURIComponent(place.name.trim())}`];
  const address = place.address?.trim();
  if (address) {
    params.push(`address=${encodeURIComponent(address)}`);
  }
  if (
    typeof place.lat === "number" &&
    Number.isFinite(place.lat) &&
    typeof place.lng === "number" &&
    Number.isFinite(place.lng) &&
    !(place.lat === 0 && place.lng === 0)
  ) {
    params.push(`lat=${encodeURIComponent(String(place.lat))}`);
    params.push(`lng=${encodeURIComponent(String(place.lng))}`);
  }
  return params;
}

export function buildPlacePhotoUrl(
  place: Pick<PlaceCardData, "name"> &
    Partial<Pick<PlaceCardData, "address" | "lat" | "lng">>,
): string {
  return `/api/places/photo?${buildPlacePhotoParams(place).join("&")}&i=0`;
}

export function buildPlacePhotosListUrl(
  place: Pick<PlaceCardData, "name"> &
    Partial<Pick<PlaceCardData, "address" | "lat" | "lng">>,
  limit = MAX_PLACE_PHOTOS,
): string {
  return `/api/places/photos?${buildPlacePhotoParams(place).join("&")}&limit=${limit}`;
}

export function buildPlaceMapsUrl(
  place: Pick<PlaceCardData, "name" | "address">,
): string {
  const name = place.name.trim();
  const address = place.address.trim();
  let query = name;
  if (name && address) {
    const nameLower = name.toLowerCase();
    const addressLower = address.toLowerCase();
    if (addressLower.includes(nameLower)) {
      query = address;
    } else if (nameLower.includes(addressLower)) {
      query = name;
    } else {
      query = `${name}, ${address}`;
    }
  } else if (address) {
    query = address;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

export function buildPlaceMentionPrompt(
  place: Pick<PlaceCardData, "name" | "address">,
): string {
  const name = place.name.trim();
  const address = place.address.trim();
  if (address) {
    return t("places.mentionPrompt", { name, address });
  }
  return t("places.mentionPromptNoAddress", { name });
}

function parsePlacePhotos(payload: unknown, placeName: string): PhotoViewerItem[] {
  if (!payload || typeof payload !== "object") return [];
  const rawList = (payload as { photos?: unknown }).photos;
  if (!Array.isArray(rawList)) return [];
  const items: PhotoViewerItem[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const rawUrl = (item as { url?: unknown }).url;
    if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) continue;
    const rawLarge = (item as { largeUrl?: unknown }).largeUrl;
    const largeUrl =
      typeof rawLarge === "string" && rawLarge.trim().length > 0
        ? rawLarge
        : rawUrl;
    items.push({
      url: rawUrl,
      largeUrl,
      alt: t("places.photoAlt", { name: placeName, index: items.length + 1 }),
    });
    if (items.length >= MAX_PLACE_PHOTOS) break;
  }
  return items;
}

function readPlace(node: PlaceCardNode | undefined): PlaceCardData {
  const p = node?.props;
  return {
    name: typeof p?.name === "string" ? p.name : "",
    rating: typeof p?.rating === "number" && Number.isFinite(p.rating) ? p.rating : 0,
    price: typeof p?.price === "string" ? p.price : "",
    hours: typeof p?.hours === "string" ? p.hours : "",
    address: typeof p?.address === "string" ? p.address : "",
    note: typeof p?.note === "string" ? p.note : "",
    lat: typeof p?.lat === "number" && Number.isFinite(p.lat) ? p.lat : 0,
    lng: typeof p?.lng === "number" && Number.isFinite(p.lng) ? p.lng : 0,
  };
}

const SUBTITLE_COUNT_RE =
  /\b\d+\s+(?:post[io]|luogh[io]|risultat[io]|local[ei]|tapp[ae])\b/i;

function formatPlacesSubtitle(
  subtitle: string | undefined,
  countLabel: string,
): string {
  const trimmed = subtitle?.trim() ?? "";
  if (trimmed && SUBTITLE_COUNT_RE.test(trimmed)) {
    return trimmed;
  }
  return [trimmed, countLabel].filter(Boolean).join(" · ");
}

function PlaceFallbackIcon({ place }: { place: PlaceCardData }) {
  const text = `${place.name} ${place.note}`.toLowerCase();
  if (/colazion|caff|coffee|bar|pasticc|forno|boulanger|bakery|croissant|brunch/.test(text)) {
    return <Coffee className="h-7 w-7" aria-hidden />;
  }
  if (/ristorant|trattori|osteria|bistrot|pizzer|pranzo|cena|ramen|sushi/.test(text)) {
    return <Utensils className="h-7 w-7" aria-hidden />;
  }
  return <MapPin className="h-7 w-7" aria-hidden />;
}

export function PlacesCarouselRenderer({
  props,
}: ComponentRenderProps<PlacesCarouselProps>) {
  const [failedPhotos, setFailedPhotos] = useState<Set<string>>(() => new Set());
  const [loadingPlaceIndex, setLoadingPlaceIndex] = useState<number | null>(null);
  const [viewer, setViewer] = useState<{
    title: string;
    photos: PhotoViewerItem[];
  } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const places = useMemo(
    () => (props.places ?? []).map(readPlace).filter((p) => p.name.trim().length > 0),
    [props.places],
  );

  const countLabel =
    places.length === 1
      ? t("places.countOne")
      : t("places.countMany", { count: places.length });
  const subtitleLine = formatPlacesSubtitle(props.subtitle, countLabel);

  const handleOpenPhotos = async (
    placeIndex: number,
    place: PlaceCardData,
    trigger: HTMLButtonElement,
  ) => {
    if (loadingPlaceIndex !== null) return;
    lastTriggerRef.current = trigger;
    setLoadingPlaceIndex(placeIndex);

    const controller = new AbortController();
    abortRef.current = controller;
    const listUrl = buildPlacePhotosListUrl(place, MAX_PLACE_PHOTOS);
    const fallbackUrl = buildPlacePhotoUrl(place);
    const fallbackItems: PhotoViewerItem[] = [
      {
        url: fallbackUrl,
        alt: t("places.photoAlt", { name: place.name, index: 1 }),
      },
    ];

    try {
      const res = await fetch(listUrl, {
        method: "GET",
        credentials: "include",
        headers: { accept: "application/json" },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      let items: PhotoViewerItem[] = [];
      if (res.ok) {
        const payload = await res.json();
        if (controller.signal.aborted) return;
        items = parsePlacePhotos(payload, place.name);
      }
      setViewer({
        title: place.name,
        photos: items.length > 0 ? items : fallbackItems,
      });
    } catch {
      if (controller.signal.aborted) return;
      setViewer({
        title: place.name,
        photos: fallbackItems,
      });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setLoadingPlaceIndex(null);
    }
  };

  const handleCloseViewer = () => {
    setViewer(null);
    const trigger = lastTriggerRef.current;
    if (trigger) {
      queueMicrotask(() => {
        if (trigger.isConnected) {
          trigger.focus();
        }
      });
    }
  };

  const handleMentionInChat = (place: PlaceCardData) => {
    requestArtifactDraft(buildPlaceMentionPrompt(place));
  };

  return (
    <div
      data-places-carousel-container="true"
      className="@container min-w-0 w-full space-y-3"
    >
      {/* Header */}
      <div className="space-y-1">
        {props.title ? (
          <h3 className="text-title font-medium text-primary">{props.title}</h3>
        ) : null}
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-meta text-secondary">{subtitleLine}</p>
          {places.length > 1 ? (
            <span className="text-micro text-muted @[560px]:hidden">
              {t("places.scrollHint")}
            </span>
          ) : null}
        </div>
      </div>

      {/* Carousel <560px / griglia 2-3-4 colonne su container query */}
      {places.length === 0 ? (
        <p className="py-4 text-center text-meta text-muted">{t("places.empty")}</p>
      ) : (
        <div
          data-places-grid="true"
          className="flex min-w-0 snap-x snap-mandatory gap-3 overflow-x-auto pb-2 no-scrollbar @[560px]:grid @[560px]:grid-cols-2 @[560px]:overflow-visible @[560px]:pb-0 @[760px]:grid-cols-3 @[1200px]:grid-cols-4"
        >
          {places.map((place, index) => {
            const photoUrl = buildPlacePhotoUrl(place);
            const photoKey = `${index}:${photoUrl}`;
            const photoFailed = failedPhotos.has(photoKey);
            const hasRating = place.rating > 0;
            const hasPrice = place.price.trim().length > 0;
            const isLoadingPhotos = loadingPlaceIndex === index;
            const mapsHref = buildPlaceMapsUrl(place);

            return (
              <article
                key={`${place.name}-${index}`}
                className="motion-card-lift flex w-[240px] shrink-0 snap-center flex-col overflow-hidden rounded-card bg-surface shadow-soft ring-1 ring-subtle @[560px]:w-auto"
              >
                {/* Foto 4:3 cliccabile con fallback e badge voto/prezzo */}
                <div className="relative aspect-[4/3] w-full overflow-hidden bg-elevated">
                  <button
                    type="button"
                    onClick={(event) =>
                      void handleOpenPhotos(index, place, event.currentTarget)
                    }
                    aria-label={t("places.openPhotosAria", { name: place.name })}
                    aria-busy={isLoadingPhotos || undefined}
                    className={cn(
                      "tap-target block h-full w-full cursor-pointer overflow-hidden transition-opacity duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:opacity-95",
                      isLoadingPhotos && "cursor-wait opacity-75",
                    )}
                  >
                    {photoFailed ? (
                      <div
                        data-place-photo-fallback="true"
                        className="flex h-full w-full items-center justify-center bg-elevated text-muted"
                        aria-hidden="true"
                      >
                        <PlaceFallbackIcon place={place} />
                      </div>
                    ) : (
                      <img
                        src={photoUrl}
                        alt={place.name}
                        loading="lazy"
                        onError={() =>
                          setFailedPhotos((prev) => {
                            const next = new Set(prev);
                            next.add(photoKey);
                            return next;
                          })
                        }
                        className="h-full w-full object-cover"
                      />
                    )}
                  </button>
                  {hasRating ? (
                    <span
                      aria-label={t("places.ratingAria", {
                        rating: place.rating.toFixed(1),
                      })}
                      className="pointer-events-none absolute right-2 top-2 rounded-badge bg-surface/95 px-2 py-0.5 text-data font-medium tabular-nums text-primary shadow-soft"
                    >
                      ★ {place.rating.toFixed(1)}
                    </span>
                  ) : null}
                  {hasPrice ? (
                    <span className="pointer-events-none absolute bottom-2 left-2 rounded-badge bg-tooltip/85 px-2 py-0.5 text-data font-medium text-tooltip-fg">
                      {place.price}
                    </span>
                  ) : null}
                </div>

                {/* Corpo card */}
                <div className="flex flex-1 flex-col gap-1 p-3">
                  <button
                    type="button"
                    onClick={(event) =>
                      void handleOpenPhotos(index, place, event.currentTarget)
                    }
                    aria-label={t("places.openPhotosAria", { name: place.name })}
                    aria-busy={isLoadingPhotos || undefined}
                    className={cn(
                      "tap-target cursor-pointer break-words rounded-control text-left text-title font-medium text-primary transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:text-accent-ink",
                      isLoadingPhotos && "cursor-wait opacity-75",
                    )}
                  >
                    {place.name}
                  </button>
                  {place.note ? (
                    <div className="break-words text-meta text-secondary">{place.note}</div>
                  ) : null}
                  {place.address ? (
                    <div className="mt-1 flex items-start gap-1 text-micro text-muted">
                      <MapPin className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
                      <span className="min-w-0 break-words">{place.address}</span>
                    </div>
                  ) : null}
                  {place.hours ? (
                    <div className="flex items-start gap-1 text-micro text-muted">
                      <Clock className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
                      <span className="min-w-0 break-words">{place.hours}</span>
                    </div>
                  ) : null}

                  {/* Azioni card: Maps ↗ e Menziona in chat (senza invio automatico) */}
                  <div className="mt-auto flex items-center justify-between gap-2 border-t border-subtle pt-2">
                    <a
                      href={mapsHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="tap-target group/maps inline-flex items-center gap-1 rounded-control text-micro font-medium text-secondary transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:text-accent-ink"
                    >
                      <span>{t("places.openMaps")}</span>
                      <ExternalLink
                        className="h-3 w-3 text-muted transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] group-hover/maps:text-accent-ink"
                        aria-hidden="true"
                      />
                    </a>
                    <button
                      type="button"
                      onClick={() => handleMentionInChat(place)}
                      className="tap-target inline-flex cursor-pointer items-center gap-1 rounded-control text-micro font-medium text-secondary transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:text-accent-ink"
                    >
                      <MessageSquarePlus className="h-3 w-3 text-muted" aria-hidden="true" />
                      <span>{t("places.mentionInChat")}</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <PhotoViewer
        open={viewer !== null && viewer.photos.length > 0}
        onClose={handleCloseViewer}
        photos={viewer?.photos ?? []}
        initialIndex={0}
        title={viewer?.title}
      />
    </div>
  );
}

export const PlacesCarousel = defineComponent({
  name: "PlacesCarousel",
  props: placesCarouselSchema as never,
  description:
    "Horizontal snap carousel (<560px) / responsive 2-3-4 column grid of places: PlacesCarousel(title, subtitle, days, places)",
  component: PlacesCarouselRenderer as never,
});
