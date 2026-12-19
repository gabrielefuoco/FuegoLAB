import { openuiChatLibrary } from "@openuidev/react-ui/genui-lib";
import type { ComponentRenderProps } from "@openuidev/react-lang";
import { useFormName, useIsStreaming, useTriggerAction } from "@openuidev/react-lang";
import { AlertCircle, Check, ChevronRight, Info, TriangleAlert } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { cn } from "@/core/ui/cn";
import { PlaceCard, PlacesCarousel } from "./PlacesCarousel";

/**
 * **Override mirati** sulla libreria di OpenUI.
 *
 * Regola: si sovrascrive solo il `component`, mai lo schema. Lo schema resta lo stesso
 * oggetto (spread di quello originale), quindi il contratto per il modello non cambia,
 * `library.json` non cambia, e il prompt non va rigenerato. Il giorno in cui un override
 * non basta più, si passa al componente scritto a mano.
 *
 * Tre casi, tutti nati dagli screen:
 * 1. i grafici erano alti 400px+ dentro una chat → altezza di default e tetto;
 * 2. le card KPI erano ~145px per un numero → `top` a sinistra, metrica a destra;
 * 3. il `Callout` usava la barra colorata sul lato sinistro, che il craft floor rifiuta.
 */

/** Altezza: i grafici in chat non devono mangiarsi il messaggio. */
const CHART_HEIGHT_DEFAULT = 220;
const CHART_HEIGHT_MAX = 280;

type ChartProps = { height?: number } & Record<string, unknown>;

/**
 * Non riscrive il grafico: chiama il renderer originale con l'altezza corretta.
 * `component` è una funzione `({ props, renderNode })` → nodo.
 */
function clampHeight<C extends { component: unknown }>(def: C): C {
  const original = def.component as (ctx: ComponentRenderProps<ChartProps>) => unknown;
  return {
    ...def,
    component: (ctx: ComponentRenderProps<ChartProps>) => {
      const height = Number(ctx.props.height ?? CHART_HEIGHT_DEFAULT);
      const clamped = Number.isFinite(height)
        ? Math.min(Math.max(height, 140), CHART_HEIGHT_MAX)
        : CHART_HEIGHT_DEFAULT;
      return original({ ...ctx, props: { ...ctx.props, height: clamped } });
    },
  } as C;
}

// ── Callout senza barra laterale ────────────────────────────────────────────────

const CALLOUT_TONES = {
  success: { icon: Check, className: "bg-success-soft text-success" },
  error: { icon: AlertCircle, className: "bg-danger-soft text-danger" },
  danger: { icon: AlertCircle, className: "bg-danger-soft text-danger" },
  alert: { icon: TriangleAlert, className: "bg-warning-soft text-warning" },
  warning: { icon: TriangleAlert, className: "bg-warning-soft text-warning" },
  info: { icon: Info, className: "bg-info-soft text-info" },
} as const;

type CalloutVariant = keyof typeof CALLOUT_TONES;

function CalloutOverride({
  props,
  renderNode,
}: ComponentRenderProps<{ variant?: string; title?: string; description?: string; visible?: boolean }>) {
  // `visible` è una $variable: se è falsa il callout non c'è (nessun box vuoto).
  if (props.visible === false) return null;

  const tone = CALLOUT_TONES[(props.variant as CalloutVariant) ?? "info"] ?? CALLOUT_TONES.info;
  const Icon = tone.icon;

  return (
    <div className={cn("flex items-start gap-2 rounded-control px-3 py-3", tone.className)}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div className="min-w-0 space-y-0.5">
        {props.title ? <p className="text-meta font-medium">{props.title}</p> : null}
        {props.description ? (
          <p className="text-meta opacity-90">{renderNode(props.description)}</p>
        ) : null}
      </div>
    </div>
  );
}

// ── Card KPI dense ─────────────────────────────────────────────────────────────

/**
 * ATTENZIONE (trappola documentata): `OverviewCardItem` **non disegna niente**.
 * `OverviewCardBlock` legge le props degli item e le passa a un componente interno, quindi
 * sovrascrivere l item non ha alcun effetto. Il layout lo possiede il blocco: si sovrascrive
 * quello.
 *
 * Da verticale (icona, titolo, sottotitolo, metrica — ~145px per un numero) a una riga:
 * descrizione a sinistra, metrica a destra. Su mobile resta una colonna, su schermo largo
 * due colonne.
 */
interface OverviewItemNode {
  props: {
    id?: string;
    top?: unknown;
    bottom?: { props?: { value?: unknown } } & Record<string, unknown>;
  };
}

function OverviewCardBlockOverride({
  props,
  renderNode,
}: ComponentRenderProps<{ items?: OverviewItemNode[]; layout?: string; gap?: number; action?: unknown }>) {
  const triggerAction = useTriggerAction();
  const formName = useFormName();
  const isStreaming = useIsStreaming();

  const items = props.items ?? [];
  const carousel = props.layout === "carousel";
  const clickable = Boolean(props.action) && !isStreaming;

  return (
    <div
      className={cn(
        carousel
          ? "flex gap-2 overflow-x-auto pb-1"
          : /* Il numero di colonne lo decide **lo spazio che c'è**, non la larghezza della finestra:
               con il pannello laterale aperto la colonna della chat si stringe e `lg:grid-cols-3`
               scattava lo stesso, schiacciando «Da leggere» su due righe. Con `flex-wrap` e una
               base di 15rem le card si dispongono a 3, a 2 o a 1 secondo il contenitore. */
            "flex flex-wrap gap-2 [&>*]:min-w-0 [&>*]:flex-1 [&>*]:basis-[15rem]",
      )}
    >
      {items.map((item, index) => {
        const { id, top, bottom } = item.props;
        const value = bottom?.props?.value;
        const label = typeof value === "string" || typeof value === "number" ? String(value) : "";
        return (
          <div
            key={id ?? index}
            className={cn(
              // Etichetta sopra, metrica sotto: **sempre**. Con due card su tre che andavano a
              // capo e una no, la fila di KPI sembrava sbagliata invece che adattiva. Una KPI su
              // due righe è una forma, non un incidente, e regge a ogni larghezza di colonna.
              "flex flex-col gap-0.5 rounded-control bg-elevated/60 px-3 py-3",
              carousel && "min-w-[220px] shrink-0",
              clickable && "cursor-pointer transition-colors hover:bg-elevated/70",
            )}
            {...(clickable
              ? {
                  role: "button" as const,
                  tabIndex: 0,
                  onClick: () => triggerAction(label || `KPI ${index + 1}`, formName, props.action as never),
                  onKeyDown: (event: React.KeyboardEvent) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    triggerAction(label || `KPI ${index + 1}`, formName, props.action as never);
                  },
                }
              : {})}
          >
            {/* `overflow-hidden`: a larghezze strette il sottotitolo di `IconText` usciva dal
                proprio riquadro. Meglio tagliato con l'ellissi che sovrapposto. */}
            <div className="min-w-0 overflow-hidden">{top ? renderNode(top) : null}</div>
            {bottom ? <div className="tabular-nums">{renderNode(bottom)}</div> : null}
          </div>
        );
      })}
    </div>
  );
}

// ── Follow-up: etichetta italiana, righe cliccabili ────────────────────────────

/**
 * Il loro `FollowUpBlock` rende un contenitore interno che stampa **"Related Queries"**:
 * testo inglese, hardcoded, dentro un prodotto italiano. Non è personalizzabile, quindi
 * qui il blocco è riscritto — è di 20 righe e usa lo stesso schema.
 */
function FollowUpBlockOverride({
  props,
}: ComponentRenderProps<{ items?: Array<{ props?: { text?: unknown } }> }>) {
  const triggerAction = useTriggerAction();
  const items = props.items ?? [];
  if (items.length === 0) return null;

  return (
    <div className="space-y-1">
      <p className="text-micro font-medium text-muted">{t("widget.followUpLabel")}</p>
      <div className="flex flex-col">
        {items.map((item, index) => {
          const text = String(item?.props?.text ?? "");
          if (!text) return null;
          return (
            <button
              key={index}
              type="button"
              onClick={() => triggerAction(text)}
              className="flex items-center justify-between gap-2 border-t border-subtle py-2 text-left text-meta text-secondary transition-colors hover:text-primary"
            >
              <span className="min-w-0">{text}</span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ── Icona come stringa: tolleranza ───────────────────────────────────────────────

/**
 * Il modello sbaglia ricorrentemente questo: `IconText("book-open", …)` invece di
 * `IconText(Icon("book-open", "text"), …)`. La regola nella skill lo riduce ma non lo
 * elimina (misurato: 1 volta su 8 dopo la regola).
 *
 * Invece di lasciare il widget rotto — e un `null-required` a cascata su `OverviewCardItem`
 * — qui la stringa diventa il nodo `Icon` che il renderer sa già disegnare. Il contratto
 * per il modello non cambia: si accetta qualcosa in più, non si chiede qualcosa in meno.
 */
function conIconaCoerente(props: Record<string, unknown>): Record<string, unknown> {
  const icona = props.icon;
  if (typeof icona !== "string" || !icona.trim()) return props;
  return {
    ...props,
    icon: {
      type: "element",
      typeName: "Icon",
      partial: false,
      props: { name: icona, category: "text" },
    },
  };
}

function conIconaTollerante<C extends { component: unknown }>(def: C): C {
  const originale = def.component as (ctx: { props: Record<string, unknown> }) => unknown;
  return {
    ...def,
    component: (ctx: { props: Record<string, unknown> }) =>
      originale({ ...ctx, props: conIconaCoerente(ctx.props) }),
  } as C;
}

/**
 * La libreria della superficie chat: quella di OpenUI con i tre override sopra.
 * **Modulo scope**: una sola istanza, altrimenti il renderer riparsa da capo a ogni render.
 */
export const chatLibrary = openuiChatLibrary.extend({
  components: {
    add: [
      PlaceCard,
      { component: PlacesCarousel, slots: ["Card"] },
    ] as never,
    override: [
      clampHeight(openuiChatLibrary.components.BarChart as never),
      clampHeight(openuiChatLibrary.components.LineChart as never),
      clampHeight(openuiChatLibrary.components.AreaChart as never),
      clampHeight(openuiChatLibrary.components.HorizontalBarChart as never),
      clampHeight(openuiChatLibrary.components.PieChart as never),
      clampHeight(openuiChatLibrary.components.RadarChart as never),
      clampHeight(openuiChatLibrary.components.RadialChart as never),
      clampHeight(openuiChatLibrary.components.ScatterChart as never),
      {
        ...openuiChatLibrary.components.Callout!,
        component: CalloutOverride,
      },
      // `TextCallout` è il doppione che il modello sceglie metà delle volte: ha la barra
      // laterale che il craft floor rifiuta. Il vocabolario non lo offre più (vedi
      // gen-openui-artifacts), ma il renderer lo conosce ancora: i messaggi già salvati
      // che lo usano devono continuare a disegnarsi, con lo stesso aspetto.
      {
        ...openuiChatLibrary.components.TextCallout!,
        component: CalloutOverride,
      },
      {
        ...openuiChatLibrary.components.OverviewCardBlock!,
        component: OverviewCardBlockOverride,
      },
      {
        ...openuiChatLibrary.components.FollowUpBlock!,
        component: FollowUpBlockOverride,
      },
      conIconaTollerante(openuiChatLibrary.components.IconText as never),
      conIconaTollerante(openuiChatLibrary.components.ImageText as never),
      conIconaTollerante(openuiChatLibrary.components.ImageTextLarge as never),
    ] as never,
  },
});
