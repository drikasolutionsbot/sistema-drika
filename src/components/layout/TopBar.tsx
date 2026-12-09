import { useState, useEffect, useCallback } from "react";
import { Bell, Menu, Search, LogOut, User, Settings, ChevronDown, QrCode, Zap, CheckCircle, AlertCircle, Inbox, Wallet, Crown, Clock, Globe, KeyRound, Plug } from "lucide-react";
import { useTheme } from "next-themes";
import { differenceInDays, differenceInHours, differenceInMinutes } from "date-fns";
import ThemeToggle from "@/components/ui/theme-toggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useAuth } from "@/contexts/AuthContext";
import { useTenant } from "@/contexts/TenantContext";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";
import { getPlanInfo, isPaidPlan, formatPlanLabel, formatPlanLabelWithIcon } from "@/lib/plans";
import { clearTokenSession } from "@/lib/tokenSession";
import { useLanguage, languageLabels, languageFlags, type Language } from "@/i18n/LanguageContext";

interface TopBarProps {
  onToggleSidebar: () => void;
}

interface Notification {
  id: string;
  title: string;
  desc: string;
  time: string;
  read: boolean;
  type: "payment" | "info";
}

const providerLabels: Record<string, string> = {
  mercadopago: "Mercado Pago",
  pushinpay: "PushinPay",
  efi: "Efí",
  mistic_pay: "Mistic Pay",
};

function timeAgo(dateStr: string, t: any): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return t.topbar.now;
  if (mins < 60) return `${mins} ${t.topbar.minAgo}`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}${t.topbar.hAgo}`;
  return `${Math.floor(hours / 24)}${t.topbar.dAgo}`;
}

const PlanBadge = ({ tenant, isSystemFree }: { tenant: { plan: string; plan_cycle?: string | null; plan_expires_at: string | null; plan_started_at: string | null }, isSystemFree: boolean }) => {
  const { t } = useLanguage();
  const planInfo = getPlanInfo(tenant.plan);
  const isPaid = isPaidPlan(tenant.plan);
  const planLabel = formatPlanLabel(tenant.plan, tenant.plan_cycle);
  
  let timeLeft = "";
  let expiresLabel = "";
  let isExpiring = false;
  let isExpired = false;
  
  if (isSystemFree) {
    timeLeft = "Ilimitado";
    expiresLabel = "Vitalício";
    isExpired = false;
    isExpiring = false;
  } else if (tenant.plan_expires_at) {
    const now = new Date();
    const expires = new Date(tenant.plan_expires_at);
    const diffMs = expires.getTime() - now.getTime();

    // Format expiration date
    expiresLabel = expires.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
    
    const graceEndMs = expires.getTime() + 2 * 24 * 60 * 60 * 1000;
    const isGrace = now.getTime() <= graceEndMs;

    if (diffMs <= 0) {
      if (isGrace) {
        const graceHours = Math.ceil((graceEndMs - now.getTime()) / (1000 * 60 * 60));
        timeLeft = `Tolerância (${graceHours}h)`;
        isExpiring = true;
        isExpired = false;
      } else {
        timeLeft = `${t.plan.expired} (Modo Free)`;
        isExpiring = true;
        isExpired = true;
      }
    } else {
      const days = differenceInDays(expires, now);
      const hours = differenceInHours(expires, now) % 24;
      const mins = differenceInMinutes(expires, now) % 60;
      
      if (days > 0) {
        timeLeft = `${days}d ${hours}h ${t.plan.remaining}`;
      } else if (hours > 0) {
        timeLeft = `${hours}h ${mins}m ${t.plan.remaining}`;
      } else {
        timeLeft = `${mins}m ${t.plan.remaining}`;
      }
      isExpiring = days < 2;
    }
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button className={`flex items-center gap-1.5 sm:gap-2 rounded-full px-2 sm:px-3 py-1 sm:py-1.5 text-[10px] sm:text-xs font-medium border transition-colors cursor-pointer outline-none ${
          isExpired
            ? "bg-destructive/15 border-destructive/30 text-destructive animate-pulse"
            : isExpiring && timeLeft.includes("Tolerância")
              ? "bg-amber-500/15 border-amber-500/40 text-amber-300 animate-pulse"
              : isPaid
                ? planInfo.color
                : isExpiring
                ? "bg-destructive/10 border-destructive/20 text-destructive"
                : "bg-muted border-border text-muted-foreground"
        }`}>
          <Crown className={`h-3 w-3 sm:h-3.5 sm:w-3.5 ${isExpired ? "text-destructive" : isPaid ? "text-primary" : isExpiring ? "text-destructive" : "text-muted-foreground"}`} />
          <span className="font-semibold">{formatPlanLabel(tenant.plan, tenant.plan_cycle)}</span>
          {timeLeft && (
            <>
              <span className="text-muted-foreground/50 hidden sm:inline">•</span>
              <span className="hidden sm:flex items-center gap-1">
                <Clock className="h-3 w-3" />
                {timeLeft}
              </span>
            </>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="end">
        <div className="p-4 border-b border-border">
          <div className="flex items-center gap-2">
            <Crown className={`h-5 w-5 ${isPaid ? "text-primary" : "text-muted-foreground"}`} />
            <h4 className="text-sm font-bold">{t.plan.plan} {planLabel}</h4>
          </div>
          
          {tenant.plan_started_at && (
            <div className="flex justify-between text-xs">
              <span className="text-muted-foreground">{t.plan.start}</span>
              <span className="font-medium">{new Date(tenant.plan_started_at).toLocaleDateString(undefined, { day: "2-digit", month: "2-digit", year: "numeric" })}</span>
            </div>
          )}
          
          {expiresLabel && (
            <div className="flex justify-between text-xs">
              <span className="text-muted-foreground">{t.plan.expiresAt}</span>
              <span className={`font-semibold ${isExpired ? "text-destructive" : isExpiring ? "text-destructive" : ""}`}>{expiresLabel}</span>
            </div>
          )}

          {timeLeft && (
            <div className="flex justify-between text-xs">
              <span className="text-muted-foreground">{t.plan.timeLeft}</span>
              <span className={`font-semibold ${isExpired || isExpiring ? "text-destructive" : "text-primary"}`}>{timeLeft}</span>
            </div>
          )}

          <div className="border-t border-border pt-3">
            {isExpired ? (
              <div className="rounded-lg bg-destructive/10 border border-destructive/20 p-3">
                <p className="text-xs text-destructive font-medium flex items-center gap-1.5">
                  <AlertCircle className="h-3.5 w-3.5" />
                  {t.plan.accessBlocked}
                </p>
                <p className="text-xs text-destructive/70 mt-1">
                  {t.plan.allSuspended}
                </p>
              </div>
            ) : isExpiring ? (
              <div className="rounded-lg bg-destructive/10 border border-destructive/20 p-3">
                <p className="text-xs text-destructive/80">
                  ⚠️ {t.plan.aboutToExpire}
                </p>
              </div>
            ) : (
              <div className="rounded-lg bg-primary/5 border border-primary/10 p-3">
                <p className="text-xs text-muted-foreground">
                  ✅ {t.plan.planActive}
                </p>
              </div>
            )}
          </div>

          {(!isPaid || isExpired) && (
            <Button
              size="sm"
              className="w-full gradient-pink text-primary-foreground border-none gap-2 mt-1"
              onClick={() => {
                sessionStorage.setItem("open_upgrade_modal", "true");
                window.location.href = "/settings";
              }}
            >
              <Crown className="h-3.5 w-3.5" />
              {t.plan.subscribePro}
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
};

export const TopBar = ({ onToggleSidebar }: TopBarProps) => {
  const { user, signOut } = useAuth();
  const { tenant, tenantId, isSystemFree, planAccess } = useTenant();
  const { theme, setTheme } = useTheme();
  const { t, language, setLanguage } = useLanguage();
  const navigate = useNavigate();
  const tokenSession = localStorage.getItem("token_session");
  const tokenData = tokenSession ? JSON.parse(tokenSession) : null;
  const avatar = user?.user_metadata?.avatar_url;
  const name = user?.user_metadata?.full_name || user?.user_metadata?.name || tokenData?.tenant_name || t.topbar.user;
  const email = user?.email || "token@acesso";

  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [readIds, setReadIds] = useState<Set<string>>(() => {
    try {
      const stored = localStorage.getItem("read_notif_ids");
      return stored ? new Set(JSON.parse(stored)) : new Set();
    } catch { return new Set(); }
  });

  // Fetch recent webhook logs as notifications
  const fetchNotifications = useCallback(async () => {
    if (!tenantId) return;
    const { data } = await (supabase as any)
      .from("webhook_logs")
      .select("id, provider_key, event_type, status, created_at, result")
      .eq("tenant_id", tenantId)
      .order("created_at", { ascending: false })
      .limit(20);

    if (data) {
      const notifs: Notification[] = data.map((log: any) => ({
        id: log.id,
        title: log.status === "processed"
          ? t.topbar.paymentConfirmed
          : log.status === "ignored"
            ? t.topbar.webhookIgnored
            : t.topbar.webhookReceived,
        desc: `${providerLabels[log.provider_key] || log.provider_key} — ${log.event_type || "evento"}`,
        time: timeAgo(log.created_at, t),
        read: readIds.has(log.id),
        type: log.status === "processed" ? "payment" : "info",
      }));
      setNotifications(notifs);
    }
  }, [tenantId, readIds, t]);

  useEffect(() => {
    fetchNotifications();
  }, [fetchNotifications]);

  // Realtime subscription
  useEffect(() => {
    if (!tenantId) return;

    const channel = supabase
      .channel("webhook-notifications")
      .on(
        "postgres_changes" as any,
        {
          event: "INSERT",
          schema: "public",
          table: "webhook_logs",
          filter: `tenant_id=eq.${tenantId}`,
        },
        (payload: any) => {
          const log = payload.new;
          const newNotif: Notification = {
            id: log.id,
            title: log.status === "processed" ? t.topbar.paymentConfirmed : t.topbar.webhookReceived,
            desc: `${providerLabels[log.provider_key] || log.provider_key} — ${log.event_type || "evento"}`,
            time: t.topbar.now,
            read: false,
            type: log.status === "processed" ? "payment" : "info",
          };
          setNotifications((prev) => [newNotif, ...prev].slice(0, 30));

          // Show toast for processed payments
          if (log.status === "processed") {
            toast({
              title: "💰 Pagamento confirmado!",
              description: `Via ${providerLabels[log.provider_key] || log.provider_key}`,
            });
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [tenantId]);

  // Wallet balance state and realtime sync
  const [walletBalanceCents, setWalletBalanceCents] = useState<number | null>(null);

  const fetchWallet = useCallback(async () => {
    if (!tenantId) return;
    try {
      const { data } = await supabase
        .from("wallets")
        .select("balance_cents")
        .eq("tenant_id", tenantId)
        .maybeSingle();
      setWalletBalanceCents(data?.balance_cents ?? 0);
    } catch (e) {
      console.error("Failed to fetch wallet in TopBar:", e);
    }
  }, [tenantId]);

  useEffect(() => {
    fetchWallet();
    if (!tenantId) return;

    const channel = supabase
      .channel(`topbar-wallet-${tenantId}`)
      .on(
        "postgres_changes" as any,
        { event: "*", schema: "public", table: "wallets", filter: `tenant_id=eq.${tenantId}` },
        () => fetchWallet()
      )
      .on(
        "postgres_changes" as any,
        { event: "*", schema: "public", table: "wallet_transactions", filter: `tenant_id=eq.${tenantId}` },
        () => fetchWallet()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [tenantId, fetchWallet]);

  const unreadCount = notifications.filter((n) => !n.read).length;

  const markAllRead = () => {
    const allIds = new Set(notifications.map((n) => n.id));
    setReadIds(allIds);
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    localStorage.setItem("read_notif_ids", JSON.stringify([...allIds]));
  };

  const handleLogout = async () => {
    clearTokenSession();
    try { await signOut(); } catch (_) {}
    window.location.href = "/login";
  };

  return (
    <header className="flex h-14 md:h-[72px] items-center justify-between border-b border-border bg-card px-3 md:px-6">
      <div className="flex items-center gap-2 md:gap-4">
        <Button variant="ghost" size="icon" onClick={onToggleSidebar} className="lg:hidden shrink-0">
          <Menu className="h-5 w-5" />
        </Button>
        <div className="relative hidden md:block">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input placeholder={t.topbar.search} className="w-64 bg-muted pl-9 border-none focus-visible:ring-primary" />
        </div>
      </div>
      <div className="flex items-center gap-1 sm:gap-1.5 md:gap-3 shrink-0">
        {/* Wallet Balance Button: visível no plano Free/Expirado ou se houver saldo residual > 0 */}
        {(!planAccess.canUseOwnGateways || (walletBalanceCents ?? 0) > 0) && (
          <>
            <button
              onClick={() => navigate("/finance?tab=wallet")}
              className="flex items-center gap-1.5 md:gap-2 h-8 md:h-9 px-2 md:px-3 rounded-full border border-emerald-500/25 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 transition-all duration-200 cursor-pointer shadow-sm group shrink-0"
              title={planAccess.canUseOwnGateways ? "Saldo Residual da Carteira • Sacar para seu PIX" : "Minha Carteira • Ver Saldo & Extrato"}
            >
              <div className="flex items-center justify-center h-5 w-5 rounded-full bg-emerald-500/20 text-emerald-400 group-hover:scale-110 transition-transform">
                <Wallet className="h-3.5 w-3.5" />
              </div>
              <span className="text-[11px] sm:text-xs font-bold font-mono text-emerald-300 whitespace-nowrap">
                {new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format((walletBalanceCents || 0) / 100)}
              </span>
            </button>

            <div className="hidden sm:block h-6 w-px bg-border mx-0.5" />
          </>
        )}
        {/* Language Switcher */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground">
              <span className="text-base leading-none">{languageFlags[language]}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[140px] bg-card border-border">
            {(Object.keys(languageLabels) as Language[]).map((lang) => (
              <DropdownMenuItem
                key={lang}
                onClick={async () => {
                  setLanguage(lang);
                  if (tenantId) {
                    try {
                      await supabase.functions.invoke("update-tenant", {
                        body: { tenant_id: tenantId, updates: { language: lang } },
                      });
                    } catch (e) { console.error("Failed to sync language to tenant", e); }
                  }
                }}
                className={`cursor-pointer gap-2 ${language === lang ? "bg-primary/10 text-primary" : ""}`}
              >
                <span>{languageFlags[lang]}</span>
                <span>{languageLabels[lang]}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        {/* Theme Toggle */}
        <ThemeToggle
          checked={theme === "dark"}
          onChange={(checked) => setTheme(checked ? "dark" : "light")}
        />
        {/* Notifications */}
        <Popover open={notifOpen} onOpenChange={setNotifOpen}>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="icon" className="relative text-muted-foreground hover:text-foreground">
              <Bell className="h-5 w-5" />
              {unreadCount > 0 && (
                <span className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground animate-pulse">
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-80 p-0 bg-card border-border">
            <div className="flex items-center justify-between px-4 py-3 border-b border-border">
              <h4 className="text-sm font-semibold">{t.topbar.notifications}</h4>
              {unreadCount > 0 ? (
                <button onClick={markAllRead} className="text-xs text-primary hover:underline">
                  {t.topbar.markAllRead}
                </button>
              ) : (
                <span className="text-xs text-muted-foreground">{t.topbar.allRead}</span>
              )}
            </div>
            <div className="max-h-80 overflow-y-auto">
              {notifications.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
                  <Inbox className="h-8 w-8 mb-2 opacity-30" />
                  <p className="text-sm">{t.topbar.noNotifications}</p>
                  <p className="text-xs mt-1">{t.topbar.webhooksHere}</p>
                </div>
              ) : (
                notifications.map((n) => (
                  <div
                    key={n.id}
                    className={`px-4 py-3 border-b border-border last:border-0 hover:bg-accent/50 transition-colors cursor-pointer ${!n.read ? "bg-primary/5" : ""}`}
                    onClick={() => navigate("/finance?tab=gateways")}
                  >
                    <div className="flex items-start gap-2.5">
                      <div className="mt-0.5 shrink-0">
                        {n.type === "payment" ? (
                          <CheckCircle className="h-4 w-4 text-green-500" />
                        ) : (
                          <AlertCircle className="h-4 w-4 text-muted-foreground" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-medium truncate">{n.title}</p>
                          {!n.read && <span className="h-1.5 w-1.5 rounded-full bg-primary shrink-0" />}
                        </div>
                        <p className="text-xs text-muted-foreground truncate">{n.desc}</p>
                        <p className="text-xs text-muted-foreground mt-0.5">{n.time}</p>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </PopoverContent>
        </Popover>

        {/* Profile Dropdown */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-accent/50 transition-colors outline-none">
              {avatar ? (
                <img src={avatar} alt={name} className="h-8 w-8 rounded-full object-cover" />
              ) : (
                <div className="h-8 w-8 rounded-full bg-primary flex items-center justify-center text-xs font-bold text-primary-foreground">
                  {name[0].toUpperCase()}
                </div>
              )}
              <ChevronDown className="h-3.5 w-3.5 text-muted-foreground hidden sm:block" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56 bg-card border-border">
            <DropdownMenuLabel className="font-normal">
              <div className="flex items-center gap-3">
                {avatar ? (
                  <img src={avatar} alt={name} className="h-10 w-10 rounded-full object-cover" />
                ) : (
                  <div className="h-10 w-10 rounded-full bg-primary flex items-center justify-center text-sm font-bold text-primary-foreground">
                    {name[0].toUpperCase()}
                  </div>
                )}
                <div className="flex flex-col">
                  <p className="text-sm font-medium truncate max-w-[140px]">{name}</p>
                  <p className="text-xs text-muted-foreground truncate max-w-[140px]">{email}</p>
                </div>
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {tenant && (() => {
              const isPaid = isPaidPlan(tenant.plan);
              const planLabel = formatPlanLabel(tenant.plan, (tenant as any).plan_cycle);
              let timeLeft = "";
              let isExpiring = false;
              let isExpired = false;
              if (isSystemFree) {
                timeLeft = "Ilimitado";
                isExpired = false;
                isExpiring = false;
              } else if (tenant.plan_expires_at) {
                const now = new Date();
                const expires = new Date(tenant.plan_expires_at);
                const diffMs = expires.getTime() - now.getTime();
                const graceEndMs = expires.getTime() + 2 * 24 * 60 * 60 * 1000;
                const isGrace = now.getTime() <= graceEndMs;

                if (diffMs <= 0) {
                  if (isGrace) {
                    const graceHours = Math.ceil((graceEndMs - now.getTime()) / (1000 * 60 * 60));
                    timeLeft = `Tolerância (${graceHours}h)`;
                    isExpiring = true;
                    isExpired = false;
                  } else {
                    timeLeft = `${t.plan.expired} (Modo Free)`;
                    isExpired = true;
                    isExpiring = true;
                  }
                } else {
                  const days = differenceInDays(expires, now);
                  const hours = differenceInHours(expires, now) % 24;
                  const mins = differenceInMinutes(expires, now) % 60;
                  if (days > 0) timeLeft = `${days}d ${hours}h ${t.plan.remaining}`;
                  else if (hours > 0) timeLeft = `${hours}h ${mins}m ${t.plan.remaining}`;
                  else timeLeft = `${mins}m ${t.plan.remaining}`;
                  isExpiring = days < 2;
                }
              }
              const tone = isSystemFree 
                ? "border-primary/25 bg-primary/5"
                : isExpired
                ? "border-destructive/30 bg-destructive/10"
                : isExpiring && timeLeft.includes("Tolerância")
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                  : isPaid
                    ? "border-primary/25 bg-primary/5"
                    : isExpiring
                      ? "border-destructive/20 bg-destructive/5"
                      : "border-border bg-muted/40";
              return (
                <div className="px-2 pb-2">
                  <button
                    onClick={() => {
                      if (!isSystemFree && (!isPaid || isExpired)) {
                        sessionStorage.setItem("open_upgrade_modal", "true");
                      }
                      navigate("/settings");
                    }}
                    className={`w-full flex items-center gap-2 rounded-lg border ${tone} px-2.5 py-2 text-left transition-colors hover:bg-accent/40`}
                  >
                    <Crown className={`h-4 w-4 shrink-0 ${isSystemFree ? "text-primary" : isExpired ? "text-destructive" : isPaid ? "text-primary" : "text-muted-foreground"}`} />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold">{planLabel}</span>
                        {(!isPaid && !isSystemFree && !isExpired) && (
                          <span className="text-[9px] uppercase tracking-wider text-primary font-bold">Upgrade</span>
                        )}
                        {(isExpired && !isSystemFree) && (
                          <span className="text-[9px] uppercase tracking-wider text-primary font-bold">Upgrade</span>
                        )}
                      </div>
                      {timeLeft && (
                        <div className={`flex items-center gap-1 text-[10px] mt-0.5 ${isExpired || isExpiring ? "text-destructive" : "text-muted-foreground"}`}>
                          <Clock className="h-2.5 w-2.5" />
                          <span className="truncate">{timeLeft}</span>
                        </div>
                      )}
                    </div>
                  </button>
                </div>
              );
            })()}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => navigate("/settings")} className="cursor-pointer">
              <Settings className="mr-2 h-4 w-4" />
              {t.topbar.settings}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate("/settings?tab=discord")} className="cursor-pointer">
              <KeyRound className="mr-2 h-4 w-4 text-[#5865F2]" />
              Discord & Token
            </DropdownMenuItem>
            {planAccess.canUseOwnGateways ? (
              <>
                <DropdownMenuItem onClick={() => navigate("/finance?tab=gateways")} className="cursor-pointer">
                  <Plug className="mr-2 h-4 w-4 text-emerald-400" />
                  Meus Gateways (0% Taxa)
                </DropdownMenuItem>
                {(walletBalanceCents ?? 0) > 0 && (
                  <DropdownMenuItem onClick={() => navigate("/finance?tab=wallet")} className="cursor-pointer">
                    <Wallet className="mr-2 h-4 w-4 text-amber-400" />
                    Carteira (Saldo Residual)
                  </DropdownMenuItem>
                )}
              </>
            ) : (
              <>
                <DropdownMenuItem onClick={() => navigate("/finance?tab=wallet")} className="cursor-pointer">
                  <Wallet className="mr-2 h-4 w-4" />
                  {t.topbar.wallet}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => navigate("/finance?tab=wallet&subtab=pix")} className="cursor-pointer">
                  <QrCode className="mr-2 h-4 w-4" />
                  Chave PIX (Saques)
                </DropdownMenuItem>
                {planAccess.optedInSplitWallet && (
                  <DropdownMenuItem onClick={() => navigate("/finance?tab=gateways")} className="cursor-pointer">
                    <Plug className="mr-2 h-4 w-4 text-emerald-400" />
                    Gateways Próprias (0% Taxa)
                  </DropdownMenuItem>
                )}
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={handleLogout} className="cursor-pointer text-destructive focus:text-destructive">
              <LogOut className="mr-2 h-4 w-4" />
              {t.topbar.logout}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
};
