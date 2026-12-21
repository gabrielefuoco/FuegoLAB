import { useEffect, useState } from "react";
import { useAppearance } from "@/core/theme/ThemeProvider";
import { Button, ErrorBanner, SegmentedControl } from "@/core/ui";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/core/ui/shadcn/select";
import { AssistantBody } from "./AssistantBody";
import { hasWidget } from "./splitFences";
import { WidgetRenderer } from "./WidgetRenderer";
import { WidgetShell } from "./WidgetShell";
import { SAMPLE_WIDGETS } from "./sampleWidgets";

/**
 * Banco di prova dei widget (`/__dev/widgets`, solo in sviluppo).
 *
 * Non fa parte del prodotto: serve a guardare i widget con i token di FuegoLAB,
 * nei due temi, senza dover passare da un turno del modello. È anche il posto dove
 * incollare una spec generata per capire perché non parsa.
 */
export function WidgetDevPage() {
  const { stop, setSystemOn, setBgStop } = useAppearance();
  const dark = stop.isDark;
  /** Polarità esplicita: spegne «Segui il sistema» e sceglie lo stop del lato (0 chiaro, 5 scuro). */
  const setPolarity = (wanted: "light" | "dark") => {
    setSystemOn(false);
    setBgStop(wanted === "dark" ? 5 : 0);
  };

  // ?theme=light|dark forza il tema: serve agli screen e a verificare il ponte in entrambi.
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("theme");
    if (wanted === "light" || wanted === "dark") setPolarity(wanted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // ?sample=<id> permette di fotografare un widget preciso (utile per gli screen).
  // `#chat` oppure `?sample=chat`: la hash evita la "&" negli URL passati alla shell.
  const daHash = window.location.hash.replace(/^#/, "");
  const daQuery = new URLSearchParams(window.location.search).get("sample");
  const initial = SAMPLE_WIDGETS.find((s) => s.id === (daHash || daQuery)) ?? SAMPLE_WIDGETS[0]!;
  const [active, setActive] = useState(initial.id);
  const [spec, setSpec] = useState(initial.spec);
  const [parseError, setParseError] = useState<string | null>(null);

  const sample = SAMPLE_WIDGETS.find((s) => s.id === active);

  const selectSample = (id: string) => {
    setActive(id);
    const next = SAMPLE_WIDGETS.find((s) => s.id === id);
    if (next) setSpec(next.spec);
    setParseError(null);
  };

  return (
    <div className="min-h-[100svh] bg-canvas px-4 pb-16 pt-[max(1rem,env(safe-area-inset-top))] text-primary">
      {/* larghezza della colonna chat su desktop: lo screen deve dire la verità */}
      <div className="w-full">
        <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-micro uppercase tracking-wider text-muted">Solo sviluppo</p>
            <h1 className="text-display font-medium">Banco di prova widget</h1>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setPolarity(dark ? "light" : "dark")}
          >
            Tema {dark ? "chiaro" : "scuro"}
          </Button>
        </header>

        {/* Sopra sm: segmentato. Sotto: selettore compatto — cinque voci non stanno in 390px
            e un controllo tagliato sembra rotto, non scorrevole. */}
        <div className="mb-4 hidden sm:block">
          <SegmentedControl
            ariaLabel="Widget di esempio"
            value={active}
            onChange={(id) => {
              setActive(id);
              const next = SAMPLE_WIDGETS.find((s) => s.id === id);
              if (next) setSpec(next.spec);
              setParseError(null);
            }}
            options={SAMPLE_WIDGETS.map((s) => ({ value: s.id, label: s.title }))}
          />
        </div>
        <div className="mb-4 sm:hidden">
          <Select value={active} onValueChange={selectSample}>
            <SelectTrigger
              surface="elevated"
              className="w-full"
              aria-label="Widget di esempio"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SAMPLE_WIDGETS.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {sample ? <p className="mb-3 text-meta text-secondary">{sample.note}</p> : null}

        <section>
          {/* Gli esempi che contengono un fence passano dal percorso vero della chat:
              spezzatura testo/widget, cornice che si ritira, markdown attorno. */}
          {hasWidget(spec) ? (
            <AssistantBody text={spec} onRepair={(e) => setParseError(e)} />
          ) : (
            // Anche il banco di prova passa dalla shell: altrimenti mostra un contenimento
            // diverso da quello che l'utente vede, ed è proprio la differenza che si vuole vedere.
            <WidgetShell variant="page">
              <WidgetRenderer
                response={spec}
                onParseError={(message) => setParseError(message)}
              />
            </WidgetShell>
          )}
        </section>

        {parseError ? <ErrorBanner message={parseError} className="mt-3" /> : null}

        <label className="mt-6 block">
          <span className="text-meta font-medium text-secondary">Spec OpenUI Lang</span>
          <textarea
            value={spec}
            onChange={(e) => {
              setSpec(e.target.value);
              setParseError(null);
            }}
            rows={12}
            spellCheck={false}
            className="mt-2 w-full resize-y rounded-control bg-elevated px-4 py-3 font-mono text-meta text-primary outline-none ring-1 ring-subtle focus:ring-2 focus:ring-accent"
          />
        </label>
      </div>
    </div>
  );
}
