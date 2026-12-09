import { createContext, useContext, useEffect, useState, useRef, useMemo, useCallback, ReactNode } from "react";
import { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { getTokenSession } from "@/lib/tokenSession";

interface AuthContextType {
  session: Session | null;
  user: User | null;
  loading: boolean;
  providerToken: string | null;
  signInWithDiscord: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [stableUser, setStableUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [providerToken, setProviderToken] = useState<string | null>(() => {
    return localStorage.getItem("discord_provider_token") || sessionStorage.getItem("discord_provider_token");
  });

  const sessionRef = useRef<Session | null>(null);
  const userRef = useRef<User | null>(null);
  const lastVisibilityCheckAtRef = useRef<number>(0);

  const applySession = useCallback((nextSession: Session | null) => {
    const prev = sessionRef.current;
    const sameToken = (prev?.access_token ?? null) === (nextSession?.access_token ?? null);
    const sameUserId = (prev?.user?.id ?? null) === (nextSession?.user?.id ?? null);

    if (!sameToken || !sameUserId) {
      sessionRef.current = nextSession;
      setSession(nextSession);
    }

    const nextUser = nextSession?.user ?? null;
    const prevUser = userRef.current;
    // Mantém referência estável de `user` entre refresh de JWT / foco de aba para o mesmo usuário
    if (!nextUser && prevUser) {
      userRef.current = null;
      setStableUser(null);
    } else if (
      nextUser &&
      (!prevUser || prevUser.id !== nextUser.id || prevUser.email !== nextUser.email)
    ) {
      userRef.current = nextUser;
      setStableUser(nextUser);
    }

    if (nextSession?.provider_token) {
      setProviderToken((prevToken) => {
        if (prevToken === nextSession.provider_token) return prevToken;
        localStorage.setItem("discord_provider_token", nextSession.provider_token!);
        sessionStorage.setItem("discord_provider_token", nextSession.provider_token!);
        return nextSession.provider_token!;
      });
    }
  }, []);

  useEffect(() => {
    let initialResolved = false;

    // Sincroniza cookie <-> localStorage já no boot
    getTokenSession();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, currentSession) => {
      applySession(currentSession);
      if (initialResolved || event === "SIGNED_IN" || event === "TOKEN_REFRESHED" || event === "INITIAL_SESSION") {
        setLoading(false);
      }
    });

    supabase.auth.getSession().then(async ({ data: { session: restoredSession }, error }) => {
      initialResolved = true;
      if (error || !restoredSession) {
        // Se o refresh_token do Supabase expirou/falhou mas o cliente tem token_session,
        // limpamos apenas a sessão Auth quebrada para não enviar JWT expirado nas Edge Functions
        const hasTokenSession = !!getTokenSession();
        if (error && hasTokenSession) {
          try {
            await supabase.auth.signOut({ scope: "local" });
          } catch {}
        }
        applySession(null);
      } else {
        applySession(restoredSession);
      }
      const hasAuthParams = window.location.hash?.includes("access_token") || window.location.hash?.includes("refresh_token");
      if (!hasAuthParams) {
        setLoading(false);
      }
    });

    // Verifica apenas quando a aba volta a ficar visível após >= 60s e se o token estiver perto de expirar,
    // sem gerar novas referências nem disparar re-renders quando a sessão ainda é a mesma.
    const handleVisibilityChange = async () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastVisibilityCheckAtRef.current < 60_000) return;
      lastVisibilityCheckAtRef.current = now;

      const cur = sessionRef.current;
      const expiresAtMs = cur?.expires_at ? cur.expires_at * 1000 : 0;
      if (cur && expiresAtMs > now + 120_000) {
        return; // Sessão atual ainda válida com folga; não precisa consultar nem atualizar estado
      }

      try {
        const { data, error } = await supabase.auth.getSession();
        if (error && localStorage.getItem("token_session")) {
          await supabase.auth.signOut({ scope: "local" }).catch(() => {});
          applySession(null);
        } else if (data?.session) {
          applySession(data.session);
        }
      } catch {}
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      subscription.unsubscribe();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [applySession]);

  const signInWithDiscord = useCallback(async () => {
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: "discord",
      options: {
        redirectTo: `${window.location.origin}/onboarding`,
        skipBrowserRedirect: true,
        scopes: "identify guilds",
      },
    });

    if (error) throw error;
    if (!data?.url) return;

    const isInIframe = window.self !== window.top;
    if (isInIframe) {
      window.open(data.url, "_blank");
    } else {
      window.location.assign(data.url);
    }
  }, []);

  const signOut = useCallback(async () => {
    localStorage.removeItem("discord_provider_token");
    sessionStorage.removeItem("discord_provider_token");
    setProviderToken(null);
    await supabase.auth.signOut();
  }, []);

  const contextValue = useMemo(
    () => ({ session, user: stableUser, loading, providerToken, signInWithDiscord, signOut }),
    [session, stableUser, loading, providerToken, signInWithDiscord, signOut]
  );

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
};
