import { createContext, useContext, useEffect, useState, useRef, useMemo, ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "./AuthContext";

interface AdminContextType {
  isSuperAdmin: boolean;
  loading: boolean;
}

const AdminContext = createContext<AdminContextType | undefined>(undefined);

export const AdminProvider = ({ children }: { children: ReactNode }) => {
  const { user, loading: authLoading } = useAuth();
  const userId = user?.id ?? null;
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const checkedUserIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (authLoading) return;

    const checkAdmin = async () => {
      if (!userId) {
        checkedUserIdRef.current = null;
        setIsSuperAdmin(false);
        setLoading(false);
        return;
      }

      // Se já validou super_admin para este mesmo usuário nesta sessão, evita piscar loading ao trocar de aba
      if (checkedUserIdRef.current === userId) {
        setLoading(false);
        return;
      }

      const { data } = await supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", userId)
        .eq("role", "super_admin")
        .maybeSingle();

      checkedUserIdRef.current = userId;
      setIsSuperAdmin(!!data);
      setLoading(false);
    };
    checkAdmin();
  }, [userId, authLoading]);

  const contextValue = useMemo(() => ({ isSuperAdmin, loading }), [isSuperAdmin, loading]);

  return (
    <AdminContext.Provider value={contextValue}>
      {children}
    </AdminContext.Provider>
  );
};

export const useAdmin = () => {
  const ctx = useContext(AdminContext);
  if (!ctx) throw new Error("useAdmin must be used within AdminProvider");
  return ctx;
};
