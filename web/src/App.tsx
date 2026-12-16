import { lazy, Suspense, useEffect } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { frontendApps } from "@/apps/registry";
import { AuthProvider } from "@/core/auth/AuthContext";
import { UpdateBannerSlot } from "@/core/pwa/UpdateBanner";
import { AuthGuard, FullscreenLoader } from "@/core/auth/AuthGuard";
import { LoginPage } from "@/core/auth/LoginPage";
import { LauncherPage } from "@/core/launcher/LauncherPage";
import { RoutinesPage } from "@/core/routines/RoutinesPage";
import { CommandPaletteHost } from "@/core/command";
import { ThemeProvider } from "@/core/theme/ThemeProvider";
import { ToastProvider, TooltipProvider } from "@/core/ui";
import { bindQueryCacheToDataVersion, queryClientOptions } from "@/core/data";

/** Banco di prova dei widget: solo in sviluppo, tree-shaken in build. */
const WidgetDevPage = import.meta.env.DEV
  ? lazy(() =>
      import("@/core/widgets/WidgetDevPage").then((m) => ({ default: m.WidgetDevPage })),
    )
  : null;

/** Prototipo delle aggiunte da OpenBot: solo in sviluppo. Vedi `core/proto/OpenBotProto.tsx`. */
const OpenBotProto = import.meta.env.DEV
  ? lazy(() =>
      import("@/core/proto/OpenBotProto").then((m) => ({ default: m.OpenBotProto })),
    )
  : null;

const queryClient = new QueryClient({ defaultOptions: queryClientOptions });
// Ogni invalidazione fa avanzare `dataVersion`: i widget la usano come `key`, così si
// ridisegnano con dati freschi senza rimontare il pannello che li contiene.
bindQueryCacheToDataVersion(queryClient);

/**
 * La scrollbar appare solo mentre si scorre (o col puntatore sopra) e sparisce dopo
 * 700 ms: `scroll` non fa bubbling, quindi si ascolta in fase di capture.
 */
function useAutoHideScrollbars() {
  useEffect(() => {
    const timers = new WeakMap<Element, number>();

    const onScroll = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const el = target.closest<HTMLElement>(".scroll-slim");
      if (!el) return;
      el.dataset.scrolling = "true";
      const previous = timers.get(el);
      if (previous) window.clearTimeout(previous);
      timers.set(
        el,
        window.setTimeout(() => {
          delete el.dataset.scrolling;
        }, 700),
      );
    };

    document.addEventListener("scroll", onScroll, true);
    return () => document.removeEventListener("scroll", onScroll, true);
  }, []);
}

export function App() {
  useAutoHideScrollbars();

  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <ThemeProvider>
            <ToastProvider>
              <TooltipProvider>
                <Suspense fallback={<FullscreenLoader />}>
                <Routes>
                  <Route path="/login" element={<LoginPage />} />

                  {/* Routine (ticket 153): lavori che succedono senza aprire l'app. */}
                  <Route
                    path="/routines"
                    element={
                      <AuthGuard>
                        <RoutinesPage />
                      </AuthGuard>
                    }
                  />

                  {/* Banco di prova dei widget (solo sviluppo, tree-shaken in build). */}
                  {WidgetDevPage ? (
                    <Route path="/__dev/widgets" element={<WidgetDevPage />} />
                  ) : null}


                  {OpenBotProto ? (
                    <Route
                      path="/__dev/proto"
                      element={
                        <AuthGuard>
                          <OpenBotProto />
                        </AuthGuard>
                      }
                    />
                  ) : null}


                  <Route
                    path="/"
                    element={
                      <AuthGuard>
                        <LauncherPage />
                      </AuthGuard>
                    }
                  />

                  {frontendApps.map((app) => {
                    const AppRoot = app.RootComponent;
                    return (
                      <Route
                        key={app.id}
                        path={`${app.basePath}/*`}
                        element={
                          <AuthGuard>
                            <AppRoot />
                          </AuthGuard>
                        }
                      />
                    );
                  })}

                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
                {/* PWA (ticket 157): avviso di versione nuova, sopra la barra in basso. */}
                <UpdateBannerSlot />
                {/*
                 * Palette dei comandi (ticket 166): **una** per tutta l'app, montata qui e non
                 * dentro le app dei plugin — così funziona dal Launcher e da dentro un'app, e
                 * nessun plugin deve sapere che esiste.
                 */}
                <CommandPaletteHost />
              </Suspense>
              </TooltipProvider>
            </ToastProvider>
          </ThemeProvider>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
