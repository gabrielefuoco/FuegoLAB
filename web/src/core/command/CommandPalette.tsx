import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  Compass,
  LayoutGrid,
  MessageSquare,
  Pin,
  Search,
  Sparkles,
  Zap,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { t, type StringKey } from "@/core/i18n/strings.it";
import { cn } from "@/core/ui";
import {
  Dialog,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/core/ui/shadcn/dialog";
import {
  flattenCommands,
  nextIndex,
  optionId,
  searchCommands,
  type CommandGroupId,
  type CommandItem,
  type CommandSources,
} from "./commands";

/**
 * La palette dei comandi (ticket 166): **una** superficie, montata una volta in `App.tsx`,
 * che funziona dal launcher e da dentro un'app.
 *
 * Perché sopra `Dialog` di `shadcn/dialog`: Portal, scroll-lock, `inert` sullo sfondo, trap
 * del focus, `Esc` e ritorno del focus a chi l'ha aperta sono già risolti lì (ticket 161), e
 * la ricetta `Command` di shadcn è a sua volta un `Dialog` con un `combobox` dentro. Il
 * filtro è locale (`searchCommands`), senza `cmdk`: una dipendenza in meno per 40 righe di
 * logica che qui è anche più facile da provare.
 *
 * Aria: `role="combobox"` sul campo, `role="listbox"` sulle voci, `role="option"` su
 * ciascuna, e `aria-activedescendant` che nomina quella attiva — il fuoco resta nel campo,
 * quindi si continua a scrivere mentre si scorre con le frecce.
 */

const GROUP_LABEL: Record<CommandGroupId, StringKey> = {
  actions: "command.groupActions",
  apps: "command.groupApps",
  agents: "command.groupAgents",
  chats: "command.groupChats",
  artifacts: "command.groupArtifacts",
  pages: "command.groupPages",
};

const GROUP_ICON: Record<CommandGroupId, LucideIcon> = {
  actions: Zap,
  apps: LayoutGrid,
  agents: Sparkles,
  chats: MessageSquare,
  artifacts: Pin,
  pages: Compass,
};

const LIST_ID = "command-palette-list";

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  sources: CommandSources;
  onSelect: (item: CommandItem) => void;
}

export function CommandPalette({
  open,
  onClose,
  sources,
  onSelect,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const groups = useMemo(
    () => (open ? searchCommands(sources, query) : []),
    [open, sources, query],
  );
  const items = useMemo(() => flattenCommands(groups), [groups]);
  const activeIndex = items.length === 0 ? -1 : Math.min(active, items.length - 1);
  const activeItem = activeIndex >= 0 ? items[activeIndex]! : null;
  const activeId = activeItem ? optionId(activeItem) : undefined;

  // A ogni apertura si riparte da zero: la ricerca di prima non è un filtro di adesso.
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    // Il fuoco va nel campo: sul telefono è ciò che apre la tastiera.
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  // La voce attiva resta a vista mentre si scorre con le frecce.
  useEffect(() => {
    if (!activeId) return;
    document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
  }, [activeId]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((corrente) => nextIndex(corrente, 1, items.length));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((corrente) => nextIndex(corrente, -1, items.length));
    } else if (event.key === "Home") {
      event.preventDefault();
      setActive(items.length > 0 ? 0 : -1);
    } else if (event.key === "End") {
      event.preventDefault();
      setActive(items.length - 1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (activeItem) onSelect(activeItem);
    }
  };

  let indice = -1;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <SheetContent
        aria-label={t("command.title")}
        className={cn(
          // Telefono: foglio basso da margine a margine. Da `sm` in su: riquadro centrato.
          "inset-x-0 bottom-0 max-h-[80dvh] w-full rounded-t-[var(--radius-sheet)]",
          "sm:inset-x-auto sm:bottom-auto sm:left-1/2 sm:top-1/2 sm:max-h-[70dvh] sm:w-[calc(100%-2rem)] sm:max-w-xl sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-panel",
        )}
      >
        <SheetTitle className="sr-only">{t("command.title")}</SheetTitle>
        <SheetDescription className="sr-only">
          {t("command.hint")}
        </SheetDescription>

        <div className="flex shrink-0 items-center gap-3 border-b border-subtle px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls={LIST_ID}
            aria-autocomplete="list"
            aria-activedescendant={activeId}
            aria-label={t("command.title")}
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              // Il filtro cambia le voci: l'indice di prima non vuol dire più niente.
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            placeholder={t("command.placeholder")}
            className="min-w-0 flex-1 bg-transparent text-field text-primary placeholder:text-muted outline-none focus:outline-none focus-visible:outline-none!"
          />
          <kbd className="hidden shrink-0 rounded-control bg-elevated px-1.5 py-0.5 text-micro text-muted sm:block">
            {t("command.escKey")}
          </kbd>
        </div>

        <div className="scroll-slim min-h-0 flex-1 overflow-y-auto py-2">
          {items.length === 0 ? (
            <div className="px-4 py-8 text-center">
              <p className="text-body text-secondary">
                {t("command.empty", { query })}
              </p>
              <p className="mt-1 text-meta text-muted">{t("command.emptyHint")}</p>
            </div>
          ) : (
            <div id={LIST_ID} role="listbox" aria-label={t("command.groupsAria")}>
              {groups.map((group) => {
                const Icon = GROUP_ICON[group.id];
                return (
                  <div key={group.id} role="group" aria-label={t(GROUP_LABEL[group.id])}>
                    <div
                      aria-hidden="true"
                      className="flex items-center gap-1.5 px-4 pb-1 pt-2 text-micro font-medium uppercase tracking-wider text-muted"
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {t(GROUP_LABEL[group.id])}
                    </div>
                    {group.items.map((item) => {
                      indice += 1;
                      const mio = indice;
                      const attiva = mio === activeIndex;
                      return (
                        <div
                          key={item.id}
                          id={optionId(item)}
                          role="option"
                          aria-selected={attiva}
                          // Il puntatore muove la voce attiva, non la esegue: un click
                          // distratto durante lo scorrimento non deve navigare.
                          onMouseMove={() => setActive(mio)}
                          onClick={() => onSelect(item)}
                          className={cn(
                            "tap-target flex cursor-pointer items-center gap-3 px-4 py-2",
                            attiva && "bg-elevated",
                          )}
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-body text-primary">
                              {item.label}
                            </span>
                            {item.hint ? (
                              <span className="block truncate text-meta text-secondary">
                                {item.hint}
                              </span>
                            ) : null}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-subtle px-4 py-2 text-micro text-muted">
          {/* Il suggerimento è per la tastiera: sul telefono resta solo il conteggio. */}
          <span className="hidden min-w-0 truncate sm:block">{t("command.hint")}</span>
          <span className="shrink-0">
            {items.length === 1
              ? t("command.resultsOne")
              : t("command.resultsMany", { n: items.length })}
          </span>
        </div>
      </SheetContent>
    </Dialog>
  );
}
