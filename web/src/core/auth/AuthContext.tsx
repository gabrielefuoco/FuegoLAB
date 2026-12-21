import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  type ReactNode,
} from "react";
import { inferAdditionalFields } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { t } from "@/core/i18n/strings.it";
import { DEFAULT_APPEARANCE, type Appearance } from "@/core/theme/appearance";
import {
  hueFromLegacyAccent,
  parseAppearance,
  serializeAppearance,
} from "@/core/theme/themeMode";

export const authClient = createAuthClient({
  baseURL:
    typeof window !== "undefined"
      ? window.location.origin
      : "http://localhost:5173",
  plugins: [
    inferAdditionalFields({
      user: {
        // Legacy in sola lettura: la migrazione a `appearance` è in `themeMode.ts` (D4/D9).
        accentColor: {
          type: "string",
          required: false,
        },
        // L'aspetto (D9): JSON di `Appearance`; `null` = mai scelto, vale il default.
        appearance: {
          type: "string",
          required: false,
        },
      },
    }),
  ],
});

export interface AppUser {
  id: string;
  name: string;
  email: string;
  /** Legacy: id di uno dei 6 accenti storici. Serve solo se `appearance` è null. */
  accentColor: string | null;
  /** L'aspetto dell'utente (D9); `null` = mai scelto. */
  appearance: Appearance | null;
}

interface AuthContextValue {
  user: AppUser | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<{ error?: string }>;
  signup: (params: {
    name: string;
    email: string;
    password: string;
    inviteCode?: string;
  }) => Promise<{ error?: string }>;
  logout: () => Promise<void>;
  /** Salva l'aspetto sul server (`user.appearance`): il server è la fonte (D9). */
  updateAppearancePreference: (appearance: Appearance) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * L'aspetto dell'utente dal DTO: `appearance` se c'è, altrimenti (utente storico) la sola
 * tinta dedotta da `accentColor`; `null` se non ha nulla (vale il default).
 */
function normalizeAppearance(
  rawAppearance: unknown,
  rawAccentColor: unknown,
): Appearance | null {
  const parsed = parseAppearance(rawAppearance);
  if (parsed) return parsed;
  if (typeof rawAccentColor === "string" && rawAccentColor.length > 0) {
    return { ...DEFAULT_APPEARANCE, hue: hueFromLegacyAccent(rawAccentColor) };
  }
  return null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const { data: sessionData, isPending, refetch } = authClient.useSession();

  const user = useMemo<AppUser | null>(() => {
    const raw = sessionData?.user;
    if (!raw) return null;
    return {
      id: raw.id,
      name: raw.name,
      email: raw.email,
      accentColor:
        typeof raw.accentColor === "string" ? raw.accentColor : null,
      appearance: normalizeAppearance(raw.appearance, raw.accentColor),
    };
  }, [sessionData]);

  const login = useCallback(
    async (email: string, password: string) => {
      const { error } = await authClient.signIn.email({ email, password });
      if (error) return { error: error.message ?? t("auth.invalidCredentials") };
      await refetch();
      return {};
    },
    [refetch],
  );

  const signup = useCallback(
    async ({
      name,
      email,
      password,
      inviteCode,
    }: {
      name: string;
      email: string;
      password: string;
      inviteCode?: string;
    }) => {
      const headers: Record<string, string> = {};
      if (inviteCode?.trim()) {
        headers["x-invite-code"] = inviteCode.trim();
      }

      const { error } = await authClient.signUp.email(
        { name, email, password },
        { headers },
      );
      if (error) {
        return { error: error.message ?? t("auth.signupFailed") };
      }
      await refetch();
      return {};
    },
    [refetch],
  );

  const logout = useCallback(async () => {
    await authClient.signOut();
    await refetch();
  }, [refetch]);

  const updateAppearancePreference = useCallback(
    async (appearance: Appearance) => {
      try {
        await authClient.updateUser({
          appearance: serializeAppearance(appearance),
        });
        await refetch();
      } catch {
        // Ignora errori transitori: localStorage mantiene comunque l'aspetto locale
      }
    },
    [refetch],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isLoading: isPending,
      login,
      signup,
      logout,
      updateAppearancePreference,
    }),
    [user, isPending, login, signup, logout, updateAppearancePreference],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth deve essere usato dentro AuthProvider");
  return ctx;
}

/**
 * Come `useAuth`, ma senza esplodere fuori dal provider.
 *
 * Serve a chi costruisce **chiavi** di query (o un `userId` per una chiave): girare fuori
 * da una sessione è normale (login, smontaggio durante il logout) e un errore lì dentro
 * romperebbe il render per niente.
 */
export function useAuthOptional(): AuthContextValue | null {
  return useContext(AuthContext);
}
