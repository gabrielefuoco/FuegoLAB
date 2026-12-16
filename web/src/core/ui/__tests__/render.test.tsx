import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Button } from "../Button";
import { Chip } from "../Chip";
import { IconButton } from "../IconButton";
import { ListRow } from "../ListRow";
import { ResponsiveSheet } from "../ResponsiveSheet";
import { SegmentedControl } from "../SegmentedControl";
import { Input, Textarea } from "../shadcn/input";
import { Label } from "../shadcn/label";
import { Select, SelectTrigger, SelectValue } from "../shadcn/select";
import { Switch } from "../shadcn/switch";
import { Toast } from "../Toast";
import { Tooltip } from "../Tooltip";

/**
 * Contratto dei primitivi, verificato sul markup.
 *
 * Non serve un DOM: `renderToStaticMarkup` produce l'HTML vero dei componenti, e le regole che
 * ci siamo dati (DESIGN.md → «Regole dei componenti UI») si leggono lì. È il pezzo che mancava
 * quando ogni difetto veniva trovato guardando uno screenshot: qui le regole sono asserzioni, e
 * una regressione si vede in un test invece che fra un mese.
 *
 * Copre il *markup*: classi dei token, ruoli, attributi di stato. Non copre il comportamento
 * (focus trap, click): per quello serve un DOM, ed è un altro lavoro.
 */
const render = (node: React.ReactElement) => renderToStaticMarkup(node);

describe("Button", () => {
  test("porta i token: pillola, tap-target, altezza della taglia", () => {
    const html = render(<Button>Salva</Button>);
    expect(html).toContain("rounded-pill");
    expect(html).toContain("tap-target");
    expect(html).toContain("text-body");
    expect(html).toContain("Salva");
  });

  test("è un bottone, non un div, e il type predefinito non invia form", () => {
    expect(render(<Button>Ciao</Button>)).toContain('type="button"');
  });

  test("disabled e loading producono uno stato disabilitato", () => {
    expect(render(<Button disabled>Ciao</Button>)).toContain("disabled");
    const caricamento = render(<Button loading>Ciao</Button>);
    expect(caricamento).toContain("disabled");
    expect(caricamento).toContain("animate-spin");
  });

  test("le taglie usano i token tipografici, mai `text-xs`/`text-sm`", () => {
    for (const size of ["sm", "md", "lg"] as const) {
      const html = render(<Button size={size}>x</Button>);
      expect(html).not.toContain("text-xs");
      expect(html).not.toContain("text-sm");
    }
  });
});

describe("IconButton", () => {
  test("è quadrato e comodo col dito", () => {
    const html = render(<IconButton aria-label="Chiudi">×</IconButton>);
    expect(html).toContain("tap-target");
    expect(html).toContain("tap-target-square");
    expect(html).toContain('aria-label="Chiudi"');
  });
});

describe("Chip", () => {
  test("senza onClick è un badge: span, non bottone", () => {
    const html = render(<Chip>generale</Chip>);
    expect(html.startsWith("<span")).toBe(true);
    expect(html).not.toContain("tap-target");
  });

  test("con onClick è un bottone e prende il bersaglio comodo", () => {
    const html = render(<Chip onClick={() => {}}>Tutti</Chip>);
    expect(html.startsWith("<button")).toBe(true);
    expect(html).toContain("tap-target");
  });

  test("il tono si passa per prop, non come classi", () => {
    const html = render(<Chip tone="accent">x</Chip>);
    expect(html).toContain("bg-accent-soft");
    expect(html).not.toContain("bg-elevated");
  });
});

describe("ListRow", () => {
  test("senza onClick è un contenitore, non un bottone", () => {
    const html = render(<ListRow title="Titolo" subtitle="Sotto" />);
    expect(html.startsWith("<div")).toBe(true);
    expect(html).toContain("Titolo");
    expect(html).toContain("Sotto");
  });

  test("con onClick è un bottone, quindi raggiungibile da tastiera", () => {
    const html = render(<ListRow title="Apri" onClick={() => {}} />);
    expect(html.startsWith("<button")).toBe(true);
    expect(html).toContain('type="button"');
  });
});

describe("SegmentedControl", () => {
  test("tabs per viste alternative: ruolo e stato sul selezionato", () => {
    const html = render(
      <SegmentedControl
        options={[
          { value: "a", label: "Uno" },
          { value: "b", label: "Due" },
        ]}
        value="a"
        onChange={() => {}}
        ariaLabel="Viste"
      />,
    );
    expect(html).toContain('role="tablist"');
    expect(html).toContain('role="tab"');
    expect(html).toContain('aria-selected="true"');
  });

  test("collapseInactive: il nome resta accessibile, il testo no", () => {
    const html = render(
      <SegmentedControl
        options={[
          { value: "a", label: "Recenti", icon: () => <svg /> },
          { value: "b", label: "Archiviate", icon: () => <svg />, count: 12 },
        ]}
        value="a"
        onChange={() => {}}
        ariaLabel="Cronologia"
        collapseInactive
      />,
    );
    // L'attivo porta l'etichetta; l'altro solo l'icona, col nome nell'aria-label.
    expect(html).toContain(">Recenti<");
    expect(html).not.toContain(">Archiviate<");
    expect(html).toContain('aria-label="Archiviate (12)"');
    expect(html).toContain('title="Archiviate (12)"');
  });

  test("collapseInactive non svuota un segmento senza icona", () => {
    const html = render(
      <SegmentedControl
        options={[
          { value: "a", label: "Sistema" },
          { value: "b", label: "Scuro" },
        ]}
        value="a"
        onChange={() => {}}
        collapseInactive
      />,
    );
    expect(html).toContain(">Scuro<");
  });

  test("collapseInactive senza fullWidth riserva larghezza sulla voce attiva", () => {
    const html = render(
      <SegmentedControl
        options={[
          { value: "chat", label: "Chat", icon: () => <svg /> },
          { value: "panel", label: "Libreria", icon: () => <svg /> },
          { value: "file", label: "File", icon: () => <svg /> },
        ]}
        value="chat"
        onChange={() => {}}
        collapseInactive
      />,
    );
    expect(html).toContain("min-width:8ch");
  });

  test("collapseInactive con fullWidth non forza min-width e contiene la label", () => {
    const html = render(
      <SegmentedControl
        options={[
          { value: "a", label: "Recenti", icon: () => <svg /> },
          { value: "b", label: "Archiviate", icon: () => <svg />, count: 12 },
          { value: "c", label: "Cerca", icon: () => <svg /> },
        ]}
        value="b"
        onChange={() => {}}
        collapseInactive
        fullWidth
      />,
    );
    expect(html).not.toContain("min-width:");
    expect(html).toContain("min-w-0");
    expect(html).toContain("truncate");
  });

  test("pillola superfici: larghezza riservata costante su tutte le voci e nessun rounded-full", () => {
    const opzioni = [
      { value: "chat", label: "Chat", icon: () => <svg /> },
      { value: "panel", label: "Libreria", icon: () => <svg /> },
      { value: "file", label: "File", icon: () => <svg /> },
    ];
    for (const active of ["chat", "panel", "file"] as const) {
      const html = render(
        <SegmentedControl
          ariaLabel="Superficie"
          semantics="tabs"
          collapseInactive
          size="sm"
          options={opzioni}
          value={active}
          onChange={() => {}}
        />,
      );
      expect(html).toContain("min-width:8ch");
      expect(html).not.toContain("rounded-full");
    }
  });
});

describe("Tooltip", () => {
  test("è un popup con il nome dell'azione, e non un secondo nome accessibile", () => {
    const html = render(
      <Tooltip label="Apri le conversazioni">
        <button type="button" aria-label="Apri le conversazioni">
          <svg />
        </button>
      </Tooltip>,
    );
    expect(html).toContain('role="tooltip"');
    expect(html).toContain("Apri le conversazioni");
    // Ripetere l'`aria-label` in un `aria-describedby` sarebbe rumore: il popup è `aria-hidden`.
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain("aria-describedby");
  });

  test("compare su hover con i token del tema, non con colori suoi", () => {
    const html = render(
      <Tooltip label="Impostazioni">
        <button type="button" aria-label="Impostazioni">
          x
        </button>
      </Tooltip>,
    );
    expect(html).toContain("bg-tooltip");
    expect(html).toContain("text-tooltip-fg");
    expect(html).toContain("group-hover/tt:opacity-100");
    expect(html).toContain("group-focus-within/tt:opacity-100");
    // `pointer-events-none`: il popup non deve rubare il puntatore al bottone.
    expect(html).toContain("pointer-events-none");
  });
});

describe("ResponsiveSheet", () => {
  test("chiusa non produce markup", () => {
    expect(
      render(
        <ResponsiveSheet open={false} onClose={() => {}} title="No">
          <p>x</p>
        </ResponsiveSheet>,
      ),
    ).toBe("");
  });

  test("aperta è un dialogo modale con il titolo come nome accessibile", () => {
    const html = render(
      <ResponsiveSheet open onClose={() => {}} title="Artefatti">
        <p>contenuto</p>
      </ResponsiveSheet>,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-label="Artefatti"');
  });
});

describe("nessun raggio primitivo nei primitivi", () => {
  test("il markup non contiene rounded-md/lg/xl/2xl", () => {
    const html = [
      render(<Button>x</Button>),
      render(<IconButton aria-label="x">x</IconButton>),
      render(<Chip onClick={() => {}}>x</Chip>),
      render(<ListRow title="x" onClick={() => {}} />),
      render(
        <ResponsiveSheet open onClose={() => {}} title="x">
          <p>x</p>
        </ResponsiveSheet>,
      ),
      render(<Input placeholder="x" />),
      render(<Textarea placeholder="x" />),
      render(<Label>x</Label>),
      render(
        <Select value="a">
          <SelectTrigger aria-label="x">
            <SelectValue />
          </SelectTrigger>
        </Select>,
      ),
      render(<Switch aria-label="x" />),
      render(<Toast message="x" onDismiss={() => {}} />),
    ].join("");
    for (const classe of [
      "rounded-md",
      "rounded-lg",
      "rounded-xl",
      "rounded-2xl",
      "rounded-full",
    ]) {
      // Un primitivo al posto di un token: la regressione si vede qui, non fra un mese.
      expect(html.includes(classe)).toBe(false);
    }
  });
});
