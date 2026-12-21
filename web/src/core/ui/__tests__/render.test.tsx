import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { Button } from "../Button";
import { Chip } from "../Chip";
import { ConfirmDeleteButton } from "../ConfirmDeleteButton";
import { CopyButton } from "../CopyButton";
import { IconButton } from "../IconButton";
import { ListRow } from "../ListRow";
import { ResponsiveSheet } from "../ResponsiveSheet";
import { SearchField } from "../SearchField";
import { SegmentedControl } from "../SegmentedControl";
import { Skeleton } from "../shadcn/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../shadcn/table";
import { Input, Textarea } from "../shadcn/input";
import { Label } from "../shadcn/label";
import { Select, SelectTrigger, SelectValue } from "../shadcn/select";
import { Switch } from "../shadcn/switch";
import { ErrorBanner, QueryRetryState } from "../StatusState";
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
  test("porta i token: control, tap-target, altezza della taglia", () => {
    const html = render(<Button>Salva</Button>);
    expect(html).toContain("rounded-control");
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
    // L'attivo porta l'etichetta; l'altro solo l'icona, col nome nell'aria-label (e niente title nativo).
    expect(html).toContain(">Recenti<");
    expect(html).not.toContain(">Archiviate<");
    expect(html).toContain('aria-label="Archiviate (12)"');
    expect(html).not.toContain("title=");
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
  test("non aggiunge wrapper extra né attributi title nativi sul trigger", () => {
    const html = render(
      <Tooltip label="Apri le conversazioni">
        <button type="button" aria-label="Apri le conversazioni">
          <svg />
        </button>
      </Tooltip>,
    );
    expect(html.startsWith("<button")).toBe(true);
    expect(html).toContain('aria-label="Apri le conversazioni"');
    expect(html).not.toContain("title=");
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
});

describe("nessun raggio primitivo nei primitivi", () => {
  test("il markup non contiene rounded-md/lg/xl/2xl", () => {
    const html = [
      render(<Button>x</Button>),
      render(<IconButton aria-label="x">x</IconButton>),
      render(<Chip onClick={() => {}}>x</Chip>),
      render(<ListRow title="x" onClick={() => {}} />),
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
      render(
        <ConfirmDeleteButton
          confirming={false}
          onTrigger={() => {}}
          label="Elimina"
          confirmLabel="Conferma"
        />,
      ),
      render(
        <ConfirmDeleteButton
          confirming
          onTrigger={() => {}}
          label="Elimina"
          confirmLabel="Conferma"
        />,
      ),
      render(
        <SearchField
          value="prova"
          onChange={() => {}}
          placeholder="Cerca"
          ariaLabel="Cerca"
        />,
      ),
      render(<ErrorBanner message="Errore" onDismiss={() => {}} />),
      render(<QueryRetryState message="Errore" onRetry={() => {}} />),
      render(<CopyButton text="ciao" />),
      render(<Skeleton className="h-4 w-20" />),
      render(
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Col</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell>Val</TableCell>
            </TableRow>
          </TableBody>
        </Table>,
      ),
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

describe("Nuovi primitivi (ConfirmDeleteButton, SearchField, StatusState, Skeleton, Table)", () => {
  test("ConfirmDeleteButton porta tap-target e mostra la pillola nel secondo tempo", () => {
    const idle = render(
      <ConfirmDeleteButton
        confirming={false}
        onTrigger={() => {}}
        label="Elimina file"
        confirmLabel="Conferma eliminazione"
      />,
    );
    expect(idle).toContain("tap-target");
    expect(idle).toContain('aria-label="Elimina file"');

    const confirm = render(
      <ConfirmDeleteButton
        confirming
        onTrigger={() => {}}
        label="Elimina file"
        confirmLabel="Conferma eliminazione"
      />,
    );
    expect(confirm).toContain("bg-danger-soft");
    expect(confirm).toContain("Elimina?");
    expect(confirm).toContain('aria-label="Conferma eliminazione"');
  });

  test("SearchField nasconde il clear a testo vuoto e lo espone con aria-label quando valorizzato", () => {
    const vuoto = render(
      <SearchField
        value=""
        onChange={() => {}}
        placeholder="Cerca..."
        ariaLabel="Campo ricerca"
      />,
    );
    expect(vuoto).not.toContain('aria-label="Pulisci ricerca"');

    const pieno = render(
      <SearchField
        value="solaris"
        onChange={() => {}}
        placeholder="Cerca..."
        ariaLabel="Campo ricerca"
        clearAriaLabel="Pulisci ricerca"
      />,
    );
    expect(pieno).toContain('aria-label="Pulisci ricerca"');
    expect(pieno).toContain("tap-target");
  });

  test("ErrorBanner, QueryRetryState, Skeleton e Table rispettano semantica e token", () => {
    const banner = render(<ErrorBanner message="Credenziali errate" />);
    expect(banner).toContain('role="alert"');
    expect(banner).toContain("bg-danger-soft");

    const retry = render(
      <QueryRetryState message="Impossibile caricare" onRetry={() => {}} />,
    );
    expect(retry).toContain('role="alert"');
    expect(retry).toContain("Riprova");
    expect(retry).toContain("tap-target");

    const sk = render(<Skeleton className="h-4 w-10" />);
    expect(sk).toContain('aria-hidden="true"');
    expect(sk).toContain("animate-pulse");

    const tbl = render(
      <Table aria-label="Ingredienti">
        <TableHeader>
          <TableRow>
            <TableHead>Nome</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>Avena</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(tbl).toContain("<table");
    expect(tbl).toContain("<th");
    expect(tbl).toContain("<td");
  });
});

describe("Fondamenta del movimento", () => {
  test("tokens.css dichiara i token di moto e prefers-reduced-motion", () => {
    const tokensPath = fileURLToPath(new URL("../../theme/tokens.css", import.meta.url));
    const css = fs.readFileSync(tokensPath, "utf8");
    for (const token of [
      "--motion-fast:",
      "--motion-base:",
      "--motion-slow:",
      "--ease-out:",
      "--ease-in:",
      "@media (prefers-reduced-motion: reduce)",
    ]) {
      expect(css).toContain(token);
    }
  });

  test("Button in loading senza leadingIcon mantiene la larghezza del testo", () => {
    const html = render(<Button loading>Salva</Button>);
    expect(html).toContain("animate-spin");
    expect(html).toContain("opacity-0");
    expect(html).toContain("Salva");
  });
});
