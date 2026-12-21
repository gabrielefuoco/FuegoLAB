import * as bunTest from "bun:test";
import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import "./dom";
import { act, useLayoutEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";

// Se un test precedente (es. genOpenuiArtifacts) importa @openuidev/react-ui prima che
// `dom.ts` registri `document`, Radix congela `useLayoutEffect` a no-op all'import del modulo.
// Risolvendo sia CJS che ESM (`dist/index.mjs`) ripristiniamo `useLayoutEffect` per Radix.
const reqDialog = createRequire(import.meta.resolve("@radix-ui/react-dialog"));
const uleDir = fs.realpathSync(
  path.dirname(reqDialog.resolve("@radix-ui/react-use-layout-effect/package.json")),
);
const mockModule = (
  bunTest as unknown as {
    mock?: { module: (id: string, factory: () => unknown) => void };
  }
).mock?.module;
mockModule?.(path.join(uleDir, "dist", "index.mjs"), () => ({ useLayoutEffect }));
mockModule?.(path.join(uleDir, "dist", "index.js"), () => ({ useLayoutEffect }));

const {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} = await import("../shadcn/dialog");
const { Input, Textarea } = await import("../shadcn/input");
const { Label } = await import("../shadcn/label");
const {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} = await import("../shadcn/select");
const { Switch } = await import("../shadcn/switch");
const { ResponsiveSheet } = await import("../ResponsiveSheet");
const { SegmentedControl } = await import("../SegmentedControl");
const { Toast, ToastProvider, useToast } = await import("../Toast");
const { Tooltip, TooltipProvider } = await import("../Tooltip");

/**
 * Comportamento reale delle ricette shadcn e di Toast nel DOM (`happy-dom`).
 *
 * Verifica ciò che il test di markup non può vedere: cambio valore di `Select` da tastiera e
 * click, chiusura con `Esc` + ritorno del focus al trigger per `Dialog`/`AlertDialog`, toggle di
 * `Switch`, `role="alert"` + pausa del timer su hover/focus per `Toast`.
 */

// Polyfill minimi richiesti da Radix UI in happy-dom (PointerCapture / scrollIntoView).
if (typeof Element !== "undefined") {
  const proto = Element.prototype as unknown as Record<string, unknown>;
  if (typeof proto.hasPointerCapture !== "function") {
    proto.hasPointerCapture = () => false;
  }
  if (typeof proto.setPointerCapture !== "function") {
    proto.setPointerCapture = () => {};
  }
  if (typeof proto.releasePointerCapture !== "function") {
    proto.releasePointerCapture = () => {};
  }
  if (typeof proto.scrollIntoView !== "function") {
    proto.scrollIntoView = () => {};
  }
}

let radice: Root | null = null;
let contenitore: HTMLElement | null = null;

function monta(nodo: React.ReactNode) {
  contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  act(() => radice!.render(nodo));
  return contenitore;
}

afterEach(() => {
  act(() => radice?.unmount());
  contenitore?.remove();
  radice = null;
  contenitore = null;
  document.body.innerHTML = "";
});

const attesa = (ms: number) =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

const clicca = (el: Element) => {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
};

const premiTasto = (target: EventTarget, key: string) => {
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  });
};

describe("Select", () => {
  test("cambia valore aprendo la tendina e selezionando con le frecce e Invio", async () => {
    const cambiati: string[] = [];

    function Esempio() {
      const [val, setVal] = useState("a");
      return (
        <Select
          value={val}
          onValueChange={(next) => {
            setVal(next);
            cambiati.push(next);
          }}
        >
          <SelectTrigger aria-label="Scegli voce">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="a">Uno</SelectItem>
            <SelectItem value="b">Due</SelectItem>
            <SelectItem value="c">Tre</SelectItem>
          </SelectContent>
        </Select>
      );
    }

    const host = monta(<Esempio />);
    const trigger = host.querySelector('[role="combobox"]') as HTMLButtonElement;
    expect(trigger.textContent).toContain("Uno");

    act(() => trigger.focus());
    premiTasto(trigger, "Enter");
    await attesa(50);

    const listbox = document.body.querySelector('[role="listbox"]');
    expect(listbox).not.toBeNull();
    const opzioni = [...document.body.querySelectorAll('[role="option"]')];
    expect(opzioni).toHaveLength(3);

    // Su Radix Select, ArrowDown dentro la listbox porta al prossimo elemento e Enter conferma.
    if (!listbox!.contains(document.activeElement)) {
      act(() => (opzioni[0] as HTMLElement).focus());
    }
    premiTasto(document.activeElement ?? listbox!, "ArrowDown");
    await attesa(50);
    premiTasto(document.activeElement ?? listbox!, "Enter");
    await attesa(50);

    expect(cambiati).toEqual(["b"]);
    expect(trigger.textContent).toContain("Due");
  });
});

describe("Dialog e AlertDialog", () => {
  test("Esc chiude il Dialog e restituisce il focus al trigger", async () => {
    function Esempio() {
      return (
        <Dialog>
          <DialogTrigger asChild>
            <button type="button">Apri impostazioni</button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <div>
                <DialogTitle>Impostazioni</DialogTitle>
                <DialogDescription>Preferenze</DialogDescription>
              </div>
            </DialogHeader>
            <button type="button">Interno</button>
          </DialogContent>
        </Dialog>
      );
    }

    const host = monta(<Esempio />);
    const trigger = host.querySelector("button")!;
    act(() => trigger.focus());
    clicca(trigger);
    await attesa(50);

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.contains(document.activeElement)).toBe(true);

    premiTasto(document.activeElement ?? dialog!, "Escape");
    await attesa(50);

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  test("Dialog controllato senza DialogTrigger chiude con Esc e restituisce il focus", async () => {
    function Controllato() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Apri controllato
          </button>
          <Dialog
            open={open}
            onOpenChange={(next) => {
              if (!next) setOpen(false);
            }}
          >
            <DialogContent>
              <DialogHeader>
                <div>
                  <DialogTitle>Impostazioni</DialogTitle>
                  <DialogDescription>Dettagli</DialogDescription>
                </div>
              </DialogHeader>
              <button type="button">Azione</button>
            </DialogContent>
          </Dialog>
        </>
      );
    }

    const host = monta(<Controllato />);
    const trigger = host.querySelector("button")!;
    act(() => trigger.focus());
    clicca(trigger);
    await attesa(50);

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();

    premiTasto(document.activeElement ?? dialog!, "Escape");
    await attesa(50);

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  test("AlertDialog espone role=alertdialog e si chiude con Esc tornando al trigger", async () => {
    let confermato = 0;

    function Esempio() {
      const [open, setOpen] = useState(false);
      return (
        <AlertDialog open={open} onOpenChange={setOpen}>
          <AlertDialogTrigger asChild>
            <button type="button">Elimina</button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Conferma</AlertDialogTitle>
              <AlertDialogDescription>Sei sicuro?</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Annulla</AlertDialogCancel>
              <AlertDialogAction onClick={() => (confermato += 1)}>
                Elimina davvero
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      );
    }

    const host = monta(<Esempio />);
    const trigger = host.querySelector("button")!;
    act(() => trigger.focus());
    clicca(trigger);
    await attesa(50);

    const alertDialog = document.body.querySelector('[role="alertdialog"]');
    expect(alertDialog).not.toBeNull();

    premiTasto(document.activeElement ?? alertDialog!, "Escape");
    await attesa(50);

    expect(document.body.querySelector('[role="alertdialog"]')).toBeNull();
    expect(confermato).toBe(0);
    expect(document.activeElement).toBe(trigger);
  });
});

describe("Switch", () => {
  test("cambia stato da false a true al click e usa token senza rounded-full", () => {
    const stati: boolean[] = [];

    function Esempio() {
      const [attivo, setAttivo] = useState(false);
      return (
        <Switch
          aria-label="Stato routine"
          checked={attivo}
          onCheckedChange={(next) => {
            setAttivo(next);
            stati.push(next);
          }}
        />
      );
    }

    const host = monta(<Esempio />);
    const interruttore = host.querySelector('[role="switch"]') as HTMLButtonElement;
    expect(interruttore.getAttribute("aria-checked")).toBe("false");
    expect(interruttore.className).toContain("rounded-control");
    expect(interruttore.className).not.toContain("rounded-pill");
    expect(interruttore.className).not.toContain("rounded-full");

    clicca(interruttore);
    expect(interruttore.getAttribute("aria-checked")).toBe("true");
    expect(stati).toEqual([true]);
  });
});

describe("Input, Textarea e Label", () => {
  test("associano etichetta e campo e usano solo raggi dai token", () => {
    const host = monta(
      <div>
        <Label htmlFor="campo-nome">Nome</Label>
        <Input id="campo-nome" placeholder="Test" />
        <Textarea aria-label="Note" />
      </div>,
    );
    const label = host.querySelector("label")!;
    const input = host.querySelector("input")!;
    const textarea = host.querySelector("textarea")!;
    expect(label.getAttribute("for")).toBe("campo-nome");
    expect(input.className).toContain("rounded-control");
    expect(textarea.className).toContain("rounded-control");
  });
});

describe("Toast", () => {
  test("usa role=alert per gli errori, role=status per info e tap-target sulla X", () => {
    const host = monta(
      <>
        <Toast message="Errore grave" tone="error" onDismiss={() => {}} />
        <Toast message="Fatto" tone="info" onDismiss={() => {}} />
      </>,
    );
    const alert = host.querySelector('[role="alert"]');
    const status = host.querySelector('[role="status"]');
    expect(alert?.textContent).toContain("Errore grave");
    expect(status?.textContent).toContain("Fatto");
    const closeBtn = alert!.querySelector("button")!;
    expect(closeBtn.className).toContain("tap-target");
  });

  test("mette in pausa il timer su hover e riprende all'uscita", async () => {
    function Trigger() {
      const { showToast } = useToast();
      return (
        <button type="button" onClick={() => showToast("Avviso", "info", 50)}>
          Mostra
        </button>
      );
    }

    const host = monta(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );

    clicca(host.querySelector("button")!);
    const toast = document.body.querySelector('[role="status"]')!;
    const wrapper = toast.parentElement!;

    // Entra col puntatore: il timer si ferma anche oltre i 50 ms.
    act(() => {
      wrapper.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });
    await attesa(90);
    expect(document.body.querySelector('[role="status"]')).not.toBeNull();

    // Esce col puntatore: il timer riprende e chiude la notifica.
    act(() => {
      wrapper.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
    });
    await attesa(90);
    expect(document.body.querySelector('[role="status"]')).toBeNull();
  });

  test("mette in pausa il timer su focus e riprende al blur", async () => {
    function Trigger() {
      const { showToast } = useToast();
      return (
        <button type="button" onClick={() => showToast("Errore", "error", 50)}>
          Mostra
        </button>
      );
    }

    const host = monta(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );

    clicca(host.querySelector("button")!);
    const alert = document.body.querySelector('[role="alert"]')!;
    const closeBtn = alert.querySelector("button") as HTMLButtonElement;

    act(() => {
      closeBtn.focus();
      closeBtn.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });
    await attesa(90);
    expect(document.body.querySelector('[role="alert"]')).not.toBeNull();

    act(() => {
      closeBtn.blur();
      closeBtn.dispatchEvent(
        new FocusEvent("focusout", { bubbles: true, relatedTarget: null }),
      );
    });
    await attesa(90);
    expect(document.body.querySelector('[role="alert"]')).toBeNull();
  });
});

describe("Tooltip (Radix Portal)", () => {
  test("si apre su focus in Portal con i token del tema e si chiude con Esc e blur", async () => {
    const host = monta(
      <TooltipProvider>
        <div style={{ overflow: "hidden" }}>
          <Tooltip label="Apri le conversazioni" side="right">
            <button type="button" aria-label="Apri le conversazioni">
              Apri
            </button>
          </Tooltip>
        </div>
      </TooltipProvider>,
    );

    const trigger = host.querySelector("button")!;
    expect(document.body.querySelector('[role="tooltip"]')).toBeNull();

    act(() => {
      trigger.focus();
    });
    await attesa(20);

    const tooltip = document.body.querySelector('[role="tooltip"]') as HTMLElement | null;
    expect(tooltip).not.toBeNull();
    expect(tooltip!.textContent).toBe("Apri le conversazioni");
    // Il Portal lo disegna su document.body, fuori dal contenitore con overflow: hidden.
    expect(host.contains(tooltip)).toBe(false);
    expect(tooltip!.className).toContain("bg-tooltip");
    expect(tooltip!.className).toContain("text-tooltip-fg");
    expect(tooltip!.className).toContain("pointer-events-none");

    premiTasto(trigger, "Escape");
    await attesa(20);
    expect(document.body.querySelector('[role="tooltip"]')).toBeNull();

    act(() => {
      trigger.blur();
      trigger.focus();
    });
    await attesa(20);
    expect(document.body.querySelector('[role="tooltip"]')).not.toBeNull();

    act(() => {
      trigger.blur();
    });
    await attesa(20);
    expect(document.body.querySelector('[role="tooltip"]')).toBeNull();
  });
});

describe("ResponsiveSheet (Dialog Radix)", () => {
  test("monta in Portal con role=dialog, aria-modal, aria-label, chiude con Esc e torna al trigger", async () => {
    function Esempio() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Apri foglio
          </button>
          <ResponsiveSheet open={open} onClose={() => setOpen(false)} title="Artefatti">
            <button type="button">Azione interna</button>
          </ResponsiveSheet>
        </>
      );
    }

    const host = monta(<Esempio />);
    const trigger = host.querySelector("button")!;
    act(() => trigger.focus());
    clicca(trigger);
    await attesa(50);

    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement | null;
    expect(dialog).not.toBeNull();
    expect(host.contains(dialog)).toBe(false);
    expect(dialog!.getAttribute("aria-modal")).toBe("true");
    expect(dialog!.getAttribute("aria-label")).toBe("Artefatti");
    // Verifica assenza raggi primitivi sul markup del foglio.
    for (const classe of ["rounded-md", "rounded-lg", "rounded-xl", "rounded-2xl", "rounded-full"]) {
      expect(dialog!.outerHTML).not.toContain(classe);
    }

    premiTasto(document.activeElement ?? dialog!, "Escape");
    await attesa(50);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

describe("SegmentedControl (tab neutre, frecce e tooltip)", () => {
  test("cambio al click, navigazione frecce (ArrowRight/ArrowLeft/Home/End) e roving tabIndex", () => {
    const scelte: string[] = [];

    function Esempio() {
      const [val, setVal] = useState("live");
      return (
        <SegmentedControl
          ariaLabel="Allenamento"
          semantics="tabs"
          size="sm"
          scrollable
          value={val}
          onChange={(next) => {
            setVal(next);
            scelte.push(next);
          }}
          options={[
            { value: "live", label: "Live" },
            { value: "diet", label: "Dieta" },
            { value: "history", label: "Storico" },
            { value: "metrics", label: "Metriche" },
          ]}
        />
      );
    }

    const host = monta(<Esempio />);
    const tabs = [...host.querySelectorAll('[role="tab"]')] as HTMLButtonElement[];
    expect(tabs).toHaveLength(4);
    expect(tabs[0]!.getAttribute("aria-selected")).toBe("true");
    expect(tabs[0]!.tabIndex).toBe(0);
    expect(tabs[1]!.tabIndex).toBe(-1);
    // Attivo neutro (bg-surface), mai accento rosso.
    expect(tabs[0]!.className).toContain("bg-surface");
    expect(tabs[0]!.className).not.toContain("bg-accent");

    clicca(tabs[1]!);
    expect(tabs[1]!.getAttribute("aria-selected")).toBe("true");
    expect(tabs[1]!.tabIndex).toBe(0);
    expect(tabs[0]!.tabIndex).toBe(-1);

    act(() => tabs[1]!.focus());
    premiTasto(tabs[1]!, "ArrowRight");
    expect(document.activeElement).toBe(tabs[2]!);
    expect(tabs[2]!.getAttribute("aria-selected")).toBe("true");

    premiTasto(tabs[2]!, "End");
    expect(document.activeElement).toBe(tabs[3]!);
    expect(tabs[3]!.getAttribute("aria-selected")).toBe("true");

    premiTasto(tabs[3]!, "ArrowRight");
    expect(document.activeElement).toBe(tabs[0]!);
    expect(tabs[0]!.getAttribute("aria-selected")).toBe("true");

    premiTasto(tabs[0]!, "ArrowLeft");
    expect(document.activeElement).toBe(tabs[3]!);

    premiTasto(tabs[3]!, "Home");
    expect(document.activeElement).toBe(tabs[0]!);

    expect(scelte).toEqual(["diet", "history", "metrics", "live", "metrics", "live"]);
  });

  test("collapseInactive apre il Tooltip sul segmento solo-icona al focus", async () => {
    const host = monta(
      <TooltipProvider>
        <SegmentedControl
          ariaLabel="Cronologia"
          collapseInactive
          value="a"
          onChange={() => {}}
          options={[
            { value: "a", label: "Recenti", icon: () => <svg /> },
            { value: "b", label: "Archiviate", icon: () => <svg />, count: 12 },
          ]}
        />
      </TooltipProvider>,
    );

    const tabs = [...host.querySelectorAll('[role="tab"]')] as HTMLButtonElement[];
    act(() => tabs[1]!.focus());
    await attesa(20);
    expect(document.body.querySelector('[role="tooltip"]')?.textContent).toBe("Archiviate (12)");
  });
});
