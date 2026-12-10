import { Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { frontendApps } from "@/apps/registry";
import { AuthProvider } from "@/core/auth/AuthContext";
import { AuthGuard, FullscreenLoader } from "@/core/auth/AuthGuard";
import { LoginPage } from "@/core/auth/LoginPage";
import { LauncherPage } from "@/core/launcher/LauncherPage";
import { ThemeProvider } from "@/core/theme/ThemeProvider";
import { ToastProvider } from "@/core/ui";
import { PrototypeRoute } from "@/prototype/PrototypeRoute";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <ThemeProvider>
            <ToastProvider>
              <Suspense fallback={<FullscreenLoader />}>
                <Routes>
                  <Route path="/login" element={<LoginPage />} />

                  {/* PROTOTIPO — usa e getta, fuori dall'auth, si cancella col restyle (ticket 105). */}
                  <Route path="/prototype" element={<PrototypeRoute />} />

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
              </Suspense>
            </ToastProvider>
          </ThemeProvider>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
