import { useMemo, useState } from "react";
import {
  defineComponent,
  useIsStreaming,
  useTriggerAction,
  type ComponentRenderProps,
} from "@openuidev/react-lang";
import { openuiChatLibrary } from "@openuidev/react-ui/genui-lib";
import { Clock, Coffee, MapPin, Utensils } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Button, Chip, cn } from "@/core/ui";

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
  days?: string;
  places?: PlaceCardNode[];
}

/**
 * Costruisce gli schema Zod v4 partendo dai tipi già presenti in `openuiChatLibrary`
 * (così `web` non deve dichiarare `zod` come dipendenza diretta). L'ordine dei campi
 * definisce la firma posizionale in OpenUI Lang:
 * - `PlaceCard(name, rating, price, hours, address, note, lat, lng)`
 * - `PlacesCarousel(title, subtitle, days, places)`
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

export function buildPlacePhotoUrl(
  place: Pick<PlaceCardData, "name"> &
    Partial<Pick<PlaceCardData, "address" | "lat" | "lng">>,
): string {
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
  params.push("i=0");
  return `/api/places/photo?${params.join("&")}`;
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
  const triggerAction = useTriggerAction();
  const isStreaming = useIsStreaming();
  const [selected, setSelected] = useState<{ placeIndex: number; day: string } | null>(
    null,
  );
  const [failedPhotos, setFailedPhotos] = useState<Set<string>>(() => new Set());

  const places = useMemo(
    () => (props.places ?? []).map(readPlace).filter((p) => p.name.trim().length > 0),
    [props.places],
  );
  const days = useMemo(
    () =>
      (props.days ?? "")
        .split("|")
        .map((d) => d.trim())
        .filter(Boolean),
    [props.days],
  );

  const countLabel =
    places.length === 1
      ? t("places.countOne")
      : t("places.countMany", { count: places.length });
  const subtitleLine = formatPlacesSubtitle(props.subtitle, countLabel);

  const selectedPlace =
    selected && selected.placeIndex >= 0 && selected.placeIndex < places.length
      ? places[selected.placeIndex]!
      : null;

  const handleAskAgent = () => {
    if (!selectedPlace || !selected || isStreaming) return;
    const message = t("places.addStagePrompt", {
      name: selectedPlace.name,
      address: selectedPlace.address,
      hours: selectedPlace.hours,
      day: selected.day,
    });
    triggerAction(message);
  };

  return (
    <div className="min-w-0 w-full space-y-3">
      {/* Header */}
      <div className="space-y-1">
        {props.title ? (
          <h3 className="text-title font-medium text-primary">{props.title}</h3>
        ) : null}
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-meta text-secondary">{subtitleLine}</p>
          {places.length > 1 ? (
            <span className="text-micro text-muted min-[900px]:hidden">
              {t("places.scrollHint")}
            </span>
          ) : null}
        </div>
      </div>

      {/* Carousel mobile / griglia 2 colonne desktop */}
      {places.length === 0 ? (
        <p className="py-4 text-center text-meta text-muted">{t("places.empty")}</p>
      ) : (
        <div className="flex min-w-0 snap-x snap-mandatory gap-3 overflow-x-auto pb-2 no-scrollbar min-[900px]:grid min-[900px]:grid-cols-2 min-[900px]:overflow-visible min-[900px]:pb-0">
          {places.map((place, index) => {
            const photoUrl = buildPlacePhotoUrl(place);
            const photoKey = `${index}:${photoUrl}`;
            const photoFailed = failedPhotos.has(photoKey);
            const hasRating = place.rating > 0;
            const hasPrice = place.price.trim().length > 0;

            return (
              <article
                key={`${place.name}-${index}`}
                className="motion-card-lift flex w-[240px] shrink-0 snap-center flex-col overflow-hidden rounded-card bg-canvas shadow-soft ring-1 ring-subtle min-[900px]:w-auto"
              >
                {/* Foto 4:3 con fallback e badge voto/prezzo */}
                <div className="relative aspect-[4/3] w-full overflow-hidden bg-elevated">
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
                  {hasRating ? (
                    <span
                      aria-label={t("places.ratingAria", {
                        rating: place.rating.toFixed(1),
                      })}
                      className="absolute right-2 top-2 rounded-pill bg-surface/95 px-2 py-0.5 text-micro font-medium tabular-nums text-primary shadow-soft"
                    >
                      ★ {place.rating.toFixed(1)}
                    </span>
                  ) : null}
                  {hasPrice ? (
                    <span className="absolute bottom-2 left-2 rounded-pill bg-tooltip/85 px-2 py-0.5 text-micro font-medium text-tooltip-fg">
                      {place.price}
                    </span>
                  ) : null}
                </div>

                {/* Corpo card */}
                <div className="flex flex-1 flex-col gap-1 p-3">
                  <div className="text-body font-medium leading-snug text-primary">
                    {place.name}
                  </div>
                  {place.note ? (
                    <div className="text-meta text-secondary">{place.note}</div>
                  ) : null}
                  {place.address ? (
                    <div className="mt-1 flex items-start gap-1 text-micro text-muted">
                      <MapPin className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
                      <span className="min-w-0">{place.address}</span>
                    </div>
                  ) : null}
                  {place.hours ? (
                    <div className="flex items-start gap-1 text-micro text-muted">
                      <Clock className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
                      <span className="min-w-0">{place.hours}</span>
                    </div>
                  ) : null}

                  {days.length > 0 ? (
                    <div
                      role="group"
                      aria-label={t("places.daysAria", { name: place.name })}
                      className="mt-2 flex flex-wrap gap-1.5 pt-1"
                    >
                      {days.map((day) => {
                        const isActive =
                          selected?.placeIndex === index && selected.day === day;
                        return (
                          <Chip
                            key={day}
                            size="sm"
                            active={isActive}
                            aria-pressed={isActive}
                            onClick={() => setSelected({ placeIndex: index, day })}
                          >
                            {day}
                          </Chip>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Barra azione in fondo al widget */}
      {selectedPlace && selected ? (
        <div
          role="region"
          aria-live="polite"
          className={cn(
            "motion-rise-fast flex flex-wrap items-center justify-between gap-2 rounded-control bg-tooltip px-3 py-2.5 text-tooltip-fg shadow-lift",
          )}
        >
          <span className="min-w-0 flex-1 text-meta">
            {t("places.addBarText", {
              name: selectedPlace.name,
              day: selected.day,
            })}
          </span>
          <Button
            size="sm"
            variant="primary"
            disabled={isStreaming}
            onClick={handleAskAgent}
          >
            {t("places.askAgent")}
          </Button>
        </div>
      ) : null}

      {days.length > 0 && places.length > 0 ? (
        <p className="text-micro text-muted">{t("places.footerHint")}</p>
      ) : null}
    </div>
  );
}

export const PlacesCarousel = defineComponent({
  name: "PlacesCarousel",
  props: placesCarouselSchema as never,
  description:
    "Horizontal snap carousel (mobile) / 2-column grid (desktop) of places: PlacesCarousel(title, subtitle, days, places)",
  component: PlacesCarouselRenderer as never,
});
