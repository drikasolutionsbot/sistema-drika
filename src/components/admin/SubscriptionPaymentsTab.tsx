import { useEffect, useState, useMemo, useCallback, useDeferredValue } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Search, Filter, DollarSign, CreditCard, Crown, Clock, CheckCircle2, XCircle, AlertCircle, RefreshCw, Loader2, ChevronLeft, ChevronRight } from "lucide-react";
import { format } from "date-fns";
import { StatCard } from "@/components/dashboard/StatCard";
import { toast } from "@/hooks/use-toast";
import { fetchAllRows } from "@/lib/supabasePagination";
import { formatPlanLabel, isPaidPlan, PLAN_VISUALS } from "@/lib/plans";

const PAYMENTS_PAGE_SIZE = 25;
const SUB_PAYMENT_COLUMNS =
  "id, tenant_id, amount_cents, plan, status, payment_provider, payment_id, payer_name, payer_email, period_start, period_end, paid_at, created_at, metadata";

interface SubscriptionPayment {
  id: string;
  tenant_id: string;
  amount_cents: number;
  plan: string;
  status: string;
  payment_provider: string;
  payment_id: string | null;
  payer_name: string | null;
  payer_email: string | null;
  period_start: string | null;
  period_end: string | null;
  paid_at: string | null;
  created_at: string;
  metadata: any;
  tenant_name?: string;
}

const STATUS_CONFIG: Record<string, { label: string; icon: React.ElementType; className: string }> = {
  paid: { label: "Pago", icon: CheckCircle2, className: "bg-emerald-500/10 text-emerald-500 border-emerald-500/20" },
  pending: { label: "Pendente", icon: Clock, className: "bg-amber-500/10 text-amber-500 border-amber-500/20" },
  expired: { label: "Expirado", icon: AlertCircle, className: "bg-muted text-muted-foreground border-border" },
  canceled: { label: "Cancelado", icon: XCircle, className: "bg-destructive/10 text-destructive border-destructive/20" },
  refunded: { label: "Reembolsado", icon: XCircle, className: "bg-blue-500/10 text-blue-500 border-blue-500/20" },
  error: { label: "Erro", icon: XCircle, className: "bg-destructive/10 text-destructive border-destructive/20" },
};

const PLAN_LABELS: Record<string, { label: string; color: string }> = {
  free: { label: PLAN_VISUALS.free.shortLabel, color: "bg-muted text-muted-foreground" },
  pro: { label: PLAN_VISUALS.pro.shortLabel, color: "bg-cyan-500/15 text-cyan-400" },
  master: { label: PLAN_VISUALS.master.shortLabel, color: "bg-amber-500/15 text-amber-400" },
  starter: { label: "Starter", color: "bg-blue-500/10 text-blue-500" },
  business: { label: "Business", color: "bg-purple-500/10 text-purple-500" },
};

const SubscriptionPaymentsTab = () => {
  const [payments, setPayments] = useState<SubscriptionPayment[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [statusFilter, setStatusFilter] = useState("all");
  const [planFilter, setPlanFilter] = useState("all");
  const [currentPage, setCurrentPage] = useState(1);
  const [checkingIds, setCheckingIds] = useState<Set<string>>(new Set());
  const [refreshing, setRefreshing] = useState(false);

  const fetchPayments = useCallback(async () => {
    try {
      const [paymentsData, tenantsData] = await Promise.all([
        fetchAllRows<any>((from, to) =>
          supabase
            .from("subscription_payments")
            .select(SUB_PAYMENT_COLUMNS)
            .order("created_at", { ascending: false })
            .range(from, to)
        ),
        fetchAllRows<{ id: string; name: string }>((from, to) =>
          supabase.from("tenants").select("id, name").range(from, to)
        ),
      ]);

      const tenantMap = new Map(tenantsData.map((t) => [t.id, t.name]));
      const enriched = paymentsData.map((p: any) => ({
        ...p,
        tenant_name:
          tenantMap.get(p.tenant_id) ||
          (p.tenant_id === "00000000-0000-0000-0000-000000000000"
            ? p.payer_name || "Novo Assinante"
            : p.payer_name || "Desconhecido"),
      }));

      setPayments(enriched);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchPayments();
  }, [fetchPayments]);

  // Auto-refresh every 60 seconds when tab is visible
  useEffect(() => {
    const interval = setInterval(() => {
      if (!document.hidden) fetchPayments();
    }, 60000);
    return () => clearInterval(interval);
  }, [fetchPayments]);

  useEffect(() => {
    setCurrentPage(1);
  }, [deferredSearch, statusFilter, planFilter]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await fetchPayments();
    setRefreshing(false);
  };

  const handleCheckPayment = async (payment: SubscriptionPayment) => {
    if (!payment.payment_id) return;
    setCheckingIds(prev => new Set(prev).add(payment.id));
    
    try {
      const { data, error } = await supabase.functions.invoke("check-subscription-status", {
        body: { payment_id: payment.payment_id },
      });
      
      if (error) throw error;
      
      if (data?.status === "paid") {
        toast({ title: "Pagamento confirmado!", description: `Assinatura ativada com sucesso.` });
        await fetchPayments();
      } else {
        toast({ title: "Status atual: " + (data?.status || "pendente"), description: "O pagamento ainda não foi identificado pelo provedor." });
      }
    } catch (err: any) {
      toast({ title: "Erro ao verificar", description: err.message, variant: "destructive" });
    }
    
    setCheckingIds(prev => {
      const next = new Set(prev);
      next.delete(payment.id);
      return next;
    });
  };

  const handleForceApprove = async (payment: SubscriptionPayment) => {
    const planKey: "pro" | "master" =
      payment.plan === "master" || payment.metadata?.plan === "master" ? "master" : "pro";
    const planDisplay = planKey === "master" ? "Master" : "Básico (Pro)";
    const cycleDays =
      Number(payment.metadata?.cycle_days) ||
      (payment.metadata?.cycle === "semiannual" ? 180 : payment.metadata?.cycle === "quarterly" ? 90 : 30);
    const cycleToSet =
      payment.metadata?.cycle ||
      (cycleDays === 180 ? "semiannual" : cycleDays === 90 ? "quarterly" : "monthly");

    if (!confirm(`Tem certeza que deseja aprovar manualmente este pagamento? Isso ativará o plano ${planDisplay} por ${cycleDays} dias.`)) return;

    setCheckingIds(prev => new Set(prev).add(payment.id));

    try {
      const now = new Date();
      let periodEnd = new Date(now);
      const isNewSubscriber = payment.tenant_id === "00000000-0000-0000-0000-000000000000";

      if (isNewSubscriber) {
        periodEnd.setDate(periodEnd.getDate() + cycleDays);
        // For new subscribers, trigger via check-subscription-status which handles the full flow
        // We need to use the edge function to handle user creation
        const { data } = await supabase.functions.invoke("check-subscription-status", {
          body: { payment_id: payment.payment_id },
        });

        if (data?.status !== "paid") {
          // Force approve by calling subscription-webhook with the payment_id
          const { error: whErr } = await supabase.functions.invoke("subscription-webhook", {
            body: { id: payment.payment_id },
          });
          if (whErr) throw whErr;
        }
      } else {
        const { data: currentTenant } = await supabase
          .from("tenants")
          .select("plan, plan_expires_at")
          .eq("id", payment.tenant_id)
          .maybeSingle();

        if (
          currentTenant?.plan &&
          currentTenant.plan !== "free" &&
          currentTenant.plan_expires_at &&
          new Date(currentTenant.plan_expires_at) > now
        ) {
          periodEnd = new Date(currentTenant.plan_expires_at);
        }
        periodEnd.setDate(periodEnd.getDate() + cycleDays);

        await supabase.from("subscription_payments").update({
          status: "paid",
          plan: planKey,
          paid_at: now.toISOString(),
          period_start: now.toISOString(),
          period_end: periodEnd.toISOString(),
          updated_at: now.toISOString(),
        }).eq("id", payment.id);

        await supabase.from("tenants").update({
          plan: planKey,
          plan_cycle: cycleToSet,
          plan_started_at: now.toISOString(),
          plan_expires_at: periodEnd.toISOString(),
          reminder_d1_sent_at: null,
          reminder_d0_sent_at: null,
          updated_at: now.toISOString(),
        }).eq("id", payment.tenant_id);
      }

      toast({ title: "Pagamento aprovado!", description: `O plano ${planDisplay} foi ativado manualmente.` });
      await fetchPayments();
    } catch (err: any) {
      toast({ title: "Erro ao aprovar", description: err.message, variant: "destructive" });
    }
    
    setCheckingIds(prev => {
      const next = new Set(prev);
      next.delete(payment.id);
      return next;
    });
  };

  const filtered = useMemo(() => {
    let result = payments;
    if (deferredSearch.trim()) {
      const q = deferredSearch.toLowerCase();
      result = result.filter(
        (p) =>
          p.tenant_name?.toLowerCase().includes(q) ||
          p.payer_name?.toLowerCase().includes(q) ||
          p.payer_email?.toLowerCase().includes(q) ||
          p.payment_id?.toLowerCase().includes(q)
      );
    }
    if (statusFilter !== "all") result = result.filter((p) => p.status === statusFilter);
    if (planFilter !== "all") result = result.filter((p) => p.plan === planFilter);
    return result;
  }, [payments, deferredSearch, statusFilter, planFilter]);

  const { totalRevenue, paidCount, pendingCount } = useMemo(() => {
    let rev = 0;
    let paid = 0;
    let pending = 0;
    for (const p of filtered) {
      if (p.status === "paid") {
        paid += 1;
        rev += p.amount_cents || 0;
      } else if (p.status === "pending") {
        pending += 1;
      }
    }
    return { totalRevenue: rev, paidCount: paid, pendingCount: pending };
  }, [filtered]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAYMENTS_PAGE_SIZE));
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const paginatedPayments = useMemo(() => {
    const start = (safeCurrentPage - 1) * PAYMENTS_PAGE_SIZE;
    return filtered.slice(start, start + PAYMENTS_PAGE_SIZE);
  }, [filtered, safeCurrentPage]);

  const renderStatus = (status: string) => {
    const config = STATUS_CONFIG[status] || STATUS_CONFIG.pending;
    const Icon = config.icon;
    return (
      <Badge variant="outline" className={`gap-1 ${config.className}`}>
        <Icon className="h-3 w-3" />
        {config.label}
      </Badge>
    );
  };

  const renderPlan = (plan: string, cycle?: string | null) => {
    const config = PLAN_LABELS[plan] || PLAN_LABELS.free;
    const label = isPaidPlan(plan) ? formatPlanLabel(plan, cycle) : config.label;
    return (
      <Badge variant="secondary" className={`${config.color} border-none font-semibold`}>
        {label}
      </Badge>
    );
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <StatCard title="Total de Pagamentos" value={String(filtered.length)} icon={CreditCard} />
        <StatCard title="Pagos" value={String(paidCount)} icon={CheckCircle2} change={filtered.length > 0 ? `${((paidCount / filtered.length) * 100).toFixed(0)}%` : "0%"} changeType="positive" />
        <StatCard title="Pendentes" value={String(pendingCount)} icon={Clock} />
        <StatCard title="Receita Assinaturas" value={`R$ ${(totalRevenue / 100).toFixed(2)}`} icon={DollarSign} />
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar por cliente, email, ID pagamento..." className="pl-9 bg-card border-border" />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-full sm:w-44 bg-card border-border">
            <Filter className="h-4 w-4 mr-2 text-muted-foreground" />
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos os status</SelectItem>
            <SelectItem value="pending">Pendente</SelectItem>
            <SelectItem value="paid">Pago</SelectItem>
            <SelectItem value="expired">Expirado</SelectItem>
            <SelectItem value="canceled">Cancelado</SelectItem>
            <SelectItem value="refunded">Reembolsado</SelectItem>
          </SelectContent>
        </Select>
        <Select value={planFilter} onValueChange={setPlanFilter}>
          <SelectTrigger className="w-full sm:w-40 bg-card border-border">
            <Crown className="h-4 w-4 mr-2 text-muted-foreground" />
            <SelectValue placeholder="Plano" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos os planos</SelectItem>
            <SelectItem value="pro">Básico</SelectItem>
            <SelectItem value="master">Master</SelectItem>
            <SelectItem value="free">Free</SelectItem>
          </SelectContent>
        </Select>
        <Button variant="outline" size="icon" onClick={handleRefresh} disabled={refreshing}>
          <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
        </Button>
      </div>

      <Card className="bg-card border-border">
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <CreditCard className="h-5 w-5 text-primary" />
            Pagamentos de Assinatura
            {filtered.length !== payments.length && (
              <span className="text-sm font-normal text-muted-foreground">({filtered.length} de {payments.length})</span>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex justify-center py-8">
              <div className="h-6 w-6 animate-spin rounded-full border-4 border-primary border-t-transparent" />
            </div>
          ) : filtered.length === 0 ? (
            <div className="text-center py-12">
              <CreditCard className="h-12 w-12 text-muted-foreground/30 mx-auto mb-3" />
              <p className="text-muted-foreground">Nenhum pagamento de assinatura encontrado.</p>
              <p className="text-xs text-muted-foreground mt-1">Os pagamentos aparecerão aqui quando os clientes assinarem um plano.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Cliente</TableHead>
                    <TableHead>Plano</TableHead>
                    <TableHead>Valor</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Provedor</TableHead>
                    <TableHead>Período</TableHead>
                    <TableHead>Data</TableHead>
                    <TableHead>Ações</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paginatedPayments.map((payment) => {
                    const isChecking = checkingIds.has(payment.id);
                    return (
                      <TableRow key={payment.id}>
                        <TableCell>
                          <div>
                            <p className="font-medium text-sm">{payment.tenant_name}</p>
                            {(payment.payer_email || payment.metadata?.email) && (
                              <p className="text-xs text-muted-foreground">{payment.payer_email || payment.metadata?.email}</p>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>{renderPlan(payment.plan, payment.metadata?.cycle)}</TableCell>
                        <TableCell className="font-mono font-medium">R$ {(payment.amount_cents / 100).toFixed(2)}</TableCell>
                        <TableCell>{renderStatus(payment.status)}</TableCell>
                        <TableCell className="text-xs text-muted-foreground capitalize">{payment.payment_provider}</TableCell>
                        <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                          {payment.period_start && payment.period_end
                            ? `${format(new Date(payment.period_start), "dd/MM")} — ${format(new Date(payment.period_end), "dd/MM/yy")}`
                            : "—"}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                          {format(new Date(payment.created_at), "dd/MM/yyyy HH:mm")}
                        </TableCell>
                        <TableCell>
                          {payment.status === "pending" && (
                            <div className="flex items-center gap-1">
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs gap-1"
                                onClick={() => handleCheckPayment(payment)}
                                disabled={isChecking}
                              >
                                {isChecking ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                                Verificar
                              </Button>
                              <Button
                                size="sm"
                                variant="default"
                                className="h-7 text-xs gap-1 bg-emerald-600 hover:bg-emerald-700"
                                onClick={() => handleForceApprove(payment)}
                                disabled={isChecking}
                              >
                                <CheckCircle2 className="h-3 w-3" />
                                Aprovar
                              </Button>
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              {totalPages > 1 && (
                <div className="flex flex-col sm:flex-row items-center justify-between gap-2 pt-4 mt-2 border-t border-border">
                  <span className="text-xs text-muted-foreground">
                    Mostrando {(safeCurrentPage - 1) * PAYMENTS_PAGE_SIZE + 1}–{Math.min(safeCurrentPage * PAYMENTS_PAGE_SIZE, filtered.length)} de {filtered.length} pagamentos
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      disabled={safeCurrentPage <= 1}
                    >
                      <ChevronLeft className="h-4 w-4 mr-1" />
                      Anterior
                    </Button>
                    <span className="text-xs font-medium px-2">
                      Página {safeCurrentPage} de {totalPages}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      disabled={safeCurrentPage >= totalPages}
                    >
                      Próxima
                      <ChevronRight className="h-4 w-4 ml-1" />
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default SubscriptionPaymentsTab;
