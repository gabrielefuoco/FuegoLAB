import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  type ReactNode,
} from "react";
import { inferAdditionalFields } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { ACCENT_COLORS, type AccentColor } from "@fuegolab/shared/apps";
import { t } from "@/core/i18n/strings.it";

export const authClient = createAuthClient({
  baseURL:
    typeof window !== "undefined"
      ? window.location.origin
      : "http://localhost:5173",
  plugins: [
    inferAdditionalFields({
      user: {
        accentColor: {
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
  accentColor: AccentColor;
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
  updateAccentPreference: (accent: AccentColor) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function normalizeAccent(value: string | null | undefined): AccentColor {
  if (value && (ACCENT_COLORS as readonly string[]).includes(value)) {
    return value as AccentColor;
  }
  return "fuego";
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
      accentColor: normalizeAccent(raw.accentColor),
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

  const updateAccentPreference = useCallback(
    async (accentColor: AccentColor) => {
      try {
        await authClient.updateUser({ accentColor });
        await refetch();
      } catch {
        // Ignora errori transitori: localStorage mantiene comunque la preferenza locale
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
      updateAccentPreference,
    }),
    [user, isPending, login, signup, logout, updateAccentPreference],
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
