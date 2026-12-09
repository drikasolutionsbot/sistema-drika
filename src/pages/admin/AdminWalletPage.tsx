import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import {
  Wallet,
  CheckCircle2,
  XCircle,
  Clock,
  ArrowUpRight,
  ArrowDownLeft,
  Search,
  Filter,
  RefreshCw,
  Copy,
  Check,
  AlertTriangle,
  SlidersHorizontal,
  Coins,
  DollarSign,
  TrendingUp,
  Percent,
  Building,
  ChevronRight,
  ShieldAlert,
  Shield,
  Edit3,
  Eye,
  EyeOff,
  Sparkles,
  Wifi,
  CreditCard,
  Send,
  AlertCircle,
  PiggyBank,
  ArrowRight,
  Receipt,
  ShieldCheck,
  ShoppingBag,
  Hash,
  FileText,
  ExternalLink,
  Zap,
  Download,
  Settings2,
  Info,
  Volume2,
  VolumeX,
} from "lucide-react";
import { generateWithdrawalReceiptPDF, resolveWithdrawalRecipientDisplay, formatPixKeyDisplay } from "@/lib/withdrawalReceiptPdf";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import { format, parseISO } from "date-fns";
import { ptBR } from "date-fns/locale";
import { cn } from "@/lib/utils";
import misticPayIcon from "@/assets/misticpay-icon.png";
import drikaBannerLogo from "@/assets/logo.png";

interface PlatformMetrics {
  total_balance_cents: number;
  total_locked_cents: number;
  total_earned_cents: number;
  total_withdrawn_cents: number;
  total_fees_collected_cents: number;
  completed_withdrawals_count?: number;
  gateway_withdrawal_cost_cents?: number;
  gross_profit_cents?: number;
  owner_withdrawn_cents?: number;
  owner_processing_cents?: number;
  owner_withdrawals_count?: number;
  net_profit_cents?: number;
  pending_count: number;
  pending_amount_cents: number;
  pending_net_cents: number;
}

interface OwnerWithdrawalItem {
  id: string;
  admin_user_id: string | null;
  amount_cents: number;
  fee_cents: number;
  net_amount_cents: number;
  pix_key: string;
  pix_key_type: string;
  provider: string;
  status: "processing" | "completed" | "failed";
  payment_id: string | null;
  description: string | null;
  recipient_name?: string | null;
  recipient_document?: string | null;
  recipient_bank?: string | null;
  recipient_ispb?: string | null;
  end_to_end_id?: string | null;
  last_error?: string | null;
  created_at: string;
  completed_at: string | null;
}

interface WithdrawalItem {
  id: string;
  tenant_id: string;
  type: string;
  amount_cents: number;
  fee_cents: number;
  net_amount_cents: number;
  description: string | null;
  status: "pending" | "processing" | "completed" | "rejected";
  pix_key: string | null;
  pix_key_type: string | null;
  payment_id?: string | null;
  recipient_name?: string | null;
  recipient_document?: string | null;
  recipient_bank?: string | null;
  recipient_ispb?: string | null;
  end_to_end_id?: string | null;
  rejection_reason: string | null;
  admin_notes: string | null;
  last_error?: string | null;
  last_attempt_at?: string | null;
  retry_count?: number | null;
  created_at: string;
  completed_at: string | null;
  tenants?: {
    name: string;
    logo_url: string | null;
    plan: string;
  } | null;
  source_order?: {
    id: string;
    order_number?: number;
    tenant_id: string;
    discord_username: string | null;
    discord_user_id: string | null;
    product_name: string;
    total_cents: number;
    status: string;
    payment_provider: string | null;
    payment_id: string | null;
    created_at: string;
  } | null;
  source_deposit?: {
    id: string;
    amount_cents: number;
    net_amount_cents: number;
    fee_cents: number;
    description: string | null;
    payment_id: string | null;
    created_at: string;
  } | null;
  recent_orders?: any[];
  wallet_balance_cents?: number;
}

interface TenantWalletItem {
  id: string;
  tenant_id: string;
  balance_cents: number;
  locked_balance_cents: number;
  total_earned_cents: number;
  total_withdrawn_cents: number;
  updated_at: string;
  tenants?: {
    name: string;
    logo_url: string | null;
    plan: string;
  } | null;
}

export interface SalesAuditItem {
  id: string;
  order_number?: number;
  tenant_id: string;
  discord_username: string | null;
  discord_user_id: string | null;
  product_name: string;
  total_cents: number;
  status: string;
  payment_provider: string | null;
  payment_id: string | null;
  created_at: string;
  updated_at: string;
  tenants?: {
    id: string;
    name: string;
    logo_url: string | null;
    plan: string;
  } | null;
}

export interface WalletDepositItem {
  id: string;
  tenant_id: string;
  type: string;
  amount_cents: number;
  fee_cents: number;
  net_amount_cents: number;
  description: string | null;
  status: string;
  payment_id: string | null;
  created_at: string;
  completed_at: string | null;
  tenants?: {
    id: string;
    name: string;
    logo_url: string | null;
    plan: string;
  } | null;
}

export interface AuditSummary {
  total_sales_cents: number;
  total_sales_count: number;
  total_platform_fees_cents: number;
  average_ticket_cents: number;
}

const formatBRL = (cents: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format((cents || 0) / 100);

const parseBRLToCents = (raw: string): number => {
  const cleaned = String(raw || "").trim().replace(/[R$\s]/g, "");
  if (!cleaned) return 0;
  const normalized = cleaned.includes(",")
    ? cleaned.replace(/\./g, "").replace(",", ".")
    : cleaned;
  const num = Number(normalized);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 100);
};

// Chime de notificação agradável em Web Audio API nativo (sem depender de arquivos externos)
const playChimeSound = () => {
  try {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    if (ctx.state === "suspended") {
      ctx.resume();
    }
    const now = ctx.currentTime;

    // Nota 1: E5 (659.25 Hz)
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = "sine";
    osc1.frequency.setValueAtTime(659.25, now);
    gain1.gain.setValueAtTime(0.2, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.3);

    // Nota 2: A5 (880 Hz)
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = "sine";
    osc2.frequency.setValueAtTime(880, now + 0.12);
    gain2.gain.setValueAtTime(0.25, now + 0.12);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.12);
    osc2.stop(now + 0.5);

    // Nota 3: C#6 (1108.73 Hz) - acorde de confirmação
    const osc3 = ctx.createOscillator();
    const gain3 = ctx.createGain();
    osc3.type = "sine";
    osc3.frequency.setValueAtTime(1108.73, now + 0.24);
    gain3.gain.setValueAtTime(0.3, now + 0.24);
    gain3.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
    osc3.connect(gain3);
    gain3.connect(ctx.destination);
    osc3.start(now + 0.24);
    osc3.stop(now + 0.7);
  } catch (err) {
    console.warn("Could not play notification audio:", err);
  }
};

export default function AdminWalletPage() {
  const [metrics, setMetrics] = useState<PlatformMetrics | null>(null);
  const [withdrawals, setWithdrawals] = useState<WithdrawalItem[]>([]);
  const [wallets, setWallets] = useState<TenantWalletItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Toggle hide/show balance
  const [showBalance, setShowBalance] = useState(() => {
    return localStorage.getItem("drika_admin_show_balance") !== "false";
  });

  const toggleShowBalance = () => {
    const next = !showBalance;
    setShowBalance(next);
    localStorage.setItem("drika_admin_show_balance", String(next));
  };

  // Sound alert for new withdrawals
  const [soundEnabled, setSoundEnabled] = useState(() => {
    return localStorage.getItem("drika_admin_wallet_sound") !== "false";
  });
  const soundEnabledRef = useRef(soundEnabled);
  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  const prevPendingCountRef = useRef<number | null>(null);

  const toggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    localStorage.setItem("drika_admin_wallet_sound", String(next));
    if (next) {
      playChimeSound();
      toast({
        title: "🔊 Alerta sonoro ativado!",
        description: "Você ouvirá um toque sempre que entrar um novo saque.",
      });
    } else {
      toast({
        title: "🔇 Alerta sonoro silenciado.",
      });
    }
  };

  // Active Tab
  const [activeTab, setActiveTab] = useState("withdrawals");

  // Filters
  const [withdrawalStatusFilter, setWithdrawalStatusFilter] = useState("pending");
  const [searchWithdrawals, setSearchWithdrawals] = useState("");
  const [searchWallets, setSearchWallets] = useState("");

  // Audit state
  const [auditSales, setAuditSales] = useState<SalesAuditItem[]>([]);
  const [auditDeposits, setAuditDeposits] = useState<WalletDepositItem[]>([]);
  const [auditSummary, setAuditSummary] = useState<AuditSummary | null>(null);
  const [searchAudit, setSearchAudit] = useState("");
  const [auditStoreFilter, setAuditStoreFilter] = useState("all");
  // Audit provider filter (MisticPay split gateway)
  const auditProviderFilter = "misticpay";
  const [selectedAuditSale, setSelectedAuditSale] = useState<SalesAuditItem | null>(null);
  const [auditModalOpen, setAuditModalOpen] = useState(false);
  const [copiedAuditId, setCopiedAuditId] = useState<string | null>(null);
  const [auditVisibleCount, setAuditVisibleCount] = useState(10);
  const [walletsVisibleCount, setWalletsVisibleCount] = useState(20);
  const [withdrawalsVisibleCount, setWithdrawalsVisibleCount] = useState(10);
  const [splitWalletEnabled, setSplitWalletEnabled] = useState(true);
  const [savingSplit, setSavingSplit] = useState(false);

  const [approveModalOpen, setApproveModalOpen] = useState(false);
  const [selectedTx, setSelectedTx] = useState<WithdrawalItem | null>(null);
  const [adminNotes, setAdminNotes] = useState("");
  const [processingAction, setProcessingAction] = useState(false);
  const [gatewayErrorAlert, setGatewayErrorAlert] = useState<string | null>(null);

  // Rejection Modal
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [rejectionReason, setRejectionReason] = useState("");

  // Adjustment Modal
  const [adjustModalOpen, setAdjustModalOpen] = useState(false);
  const [selectedWallet, setSelectedWallet] = useState<TenantWalletItem | null>(null);
  const [adjustAmount, setAdjustAmount] = useState("");
  const [adjustType, setAdjustType] = useState<"credit" | "debit">("credit");
  const [adjustReason, setAdjustReason] = useState("");

  // Copied PIX Key indicator
  const [copiedKeyId, setCopiedKeyId] = useState<string | null>(null);

  // MisticPay Real Live Balance (API: Disponível + Retido + Total)
  const [misticBalanceCents, setMisticBalanceCents] = useState<number | null>(null);
  const [misticTotalBalanceCents, setMisticTotalBalanceCents] = useState<number | null>(null);
  const [misticRetainedBalanceCents, setMisticRetainedBalanceCents] = useState<number | null>(null);
  const [misticBlockedBalanceCents, setMisticBlockedBalanceCents] = useState<number>(0);
  const [misticReservedWithdrawCents, setMisticReservedWithdrawCents] = useState<number>(0);
  const [loadingMisticBalance, setLoadingMisticBalance] = useState(false);

  const applyMisticBalancePayload = useCallback((balData: any) => {
    if (!balData || typeof balData.balance_cents !== "number") return false;
    const avail = balData.balance_cents;
    const total =
      typeof balData.total_balance_cents === "number"
        ? balData.total_balance_cents
        : typeof balData.raw?.balance === "number"
        ? Math.round(Number(balData.raw.balance) * 100)
        : avail;
    const retained =
      typeof balData.retained_balance_cents === "number"
        ? balData.retained_balance_cents
        : Math.max(0, total - avail);
    const blocked =
      typeof balData.blocked_balance_cents === "number"
        ? balData.blocked_balance_cents
        : Math.round(Number(balData.raw?.blockedBalance || 0) * 100);
    const reserved =
      typeof balData.reserved_withdraw_cents === "number"
        ? balData.reserved_withdraw_cents
        : Math.round(Number(balData.raw?.reservedWithdraw || 0) * 100);

    setMisticBalanceCents(avail);
    setMisticTotalBalanceCents(total);
    setMisticRetainedBalanceCents(retained);
    setMisticBlockedBalanceCents(blocked);
    setMisticReservedWithdrawCents(reserved);
    return true;
  }, []);

  // Saque da Dona / Plataforma (MisticPay - Taxa Zero)
  const [ownerWithdrawals, setOwnerWithdrawals] = useState<OwnerWithdrawalItem[]>([]);
  const [ownerWithdrawModalOpen, setOwnerWithdrawModalOpen] = useState(false);
  const [ownerWithdrawAmountInput, setOwnerWithdrawAmountInput] = useState("");
  const [ownerPixKeyInput, setOwnerPixKeyInput] = useState(() => localStorage.getItem("drika_owner_pix_key") || "");
  const [ownerPixTypeInput, setOwnerPixTypeInput] = useState<"cpf" | "cnpj" | "email" | "telefone" | "aleatoria">(
    () => (localStorage.getItem("drika_owner_pix_type") as any) || "cpf"
  );
  const [ownerWithdrawDescInput, setOwnerWithdrawDescInput] = useState("Saque de lucro da plataforma");
  const [submittingOwnerWithdraw, setSubmittingOwnerWithdraw] = useState(false);
  const [reconcilingOwnerWithdrawals, setReconcilingOwnerWithdrawals] = useState(false);

  // Dynamic Split Fees & Withdrawal Rules configured by owner
  const [splitFixedFeeCents, setSplitFixedFeeCents] = useState<number>(100);
  const [splitPercentFee, setSplitPercentFee] = useState<number>(2.0);
  const [minWithdrawalCents, setMinWithdrawalCents] = useState<number>(1000);
  const [withdrawalFeeCents, setWithdrawalFeeCents] = useState<number>(100);
  const [weeklyFreeWithdrawals, setWeeklyFreeWithdrawals] = useState<number>(1);

  // Settings modal for withdrawal rules
  const [rulesModalOpen, setRulesModalOpen] = useState(false);
  const [editMinWithdrawalInput, setEditMinWithdrawalInput] = useState("10,00");
  const [editWithdrawalFeeInput, setEditWithdrawalFeeInput] = useState("1,00");
  const [editWeeklyFreeInput, setEditWeeklyFreeInput] = useState("1");
  const [savingRules, setSavingRules] = useState(false);

  const handleSaveWithdrawalRules = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRules(true);
    try {
      const parsedMin = Math.round(parseFloat(editMinWithdrawalInput.replace(",", ".")) * 100);
      const parsedFee = Math.round(parseFloat(editWithdrawalFeeInput.replace(",", ".")) * 100);
      const parsedWeekly = parseInt(editWeeklyFreeInput, 10);

      if (isNaN(parsedMin) || parsedMin < 100) {
        throw new Error("O valor mínimo de saque deve ser de no mínimo R$ 1,00.");
      }
      if (isNaN(parsedFee) || parsedFee < 0) {
        throw new Error("A taxa de saque deve ser de no mínimo R$ 0,00.");
      }
      if (isNaN(parsedWeekly) || parsedWeekly < 0) {
        throw new Error("Quantidade de saques semanais gratuitos inválida.");
      }

      const res = await supabase.functions.invoke("manage-wallet", {
        body: {
          action: "admin_update_withdrawal_rules",
          min_withdrawal_cents: parsedMin,
          withdrawal_fee_cents: parsedFee,
          weekly_free_withdrawals: parsedWeekly,
        },
      });

      if (res.error) throw res.error;
      if (res.data?.error) throw new Error(res.data.error);

      setMinWithdrawalCents(parsedMin);
      setWithdrawalFeeCents(parsedFee);
      setWeeklyFreeWithdrawals(parsedWeekly);
      setRulesModalOpen(false);

      toast({
        title: "Regras de Saque Atualizadas!",
        description: `Saque mínimo definido para ${formatBRL(parsedMin)}. 1º saque semanal grátis e ${formatBRL(parsedFee)} por saque extra.`,
      });
      loadData(true);
    } catch (err: any) {
      toast({
        title: "Erro ao salvar regras",
        description: err.message,
        variant: "destructive",
      });
    } finally {
      setSavingRules(false);
    }
  };

  // Approved Withdrawals & Receipt Modal State
  const [searchApprovedWithdrawals, setSearchApprovedWithdrawals] = useState("");
  const [approvedVisibleCount, setApprovedVisibleCount] = useState(20);
  const [selectedReceipt, setSelectedReceipt] = useState<WithdrawalItem | null>(null);
  const [receiptModalOpen, setReceiptModalOpen] = useState(false);
  const [copiedReceiptText, setCopiedReceiptText] = useState(false);
  const [withdrawalModalTab, setWithdrawalModalTab] = useState<"info" | "receipt">("info");
  const [syncingRecipientId, setSyncingRecipientId] = useState<string | null>(null);
  const [recipientSyncNote, setRecipientSyncNote] = useState<string | null>(null);
  const [auditingMisticPay, setAuditingMisticPay] = useState(false);
  const [refundingAuditTxId, setRefundingAuditTxId] = useState<string | null>(null);
  const [stuckPendingRefund, setStuckPendingRefund] = useState<{ txId: string; state: string; error: string } | null>(null);
  const [misticAuditResult, setMisticAuditResult] = useState<{
    summary: {
      total_checked: number;
      confirmed_paid: number;
      gateway_failed: number;
      still_processing: number;
      unknown: number;
      total_failed_net_cents: number;
    };
    items: Array<{
      id: string;
      tenant_id: string;
      tenant_name: string;
      amount_cents: number;
      net_amount_cents: number;
      fee_cents: number;
      pix_key: string | null;
      pix_key_type: string | null;
      payment_id: string | null;
      db_status: string;
      gateway_state: string | null;
      gateway_status_code: number | null;
      audit_status: "confirmed_paid" | "gateway_failed" | "still_processing" | "unknown";
      gateway_reason: string | null;
      created_at: string;
      completed_at: string | null;
      beneficiary_name: string | null;
    }>;
  } | null>(null);

  const handleAuditMisticPay = async () => {
    setAuditingMisticPay(true);
    try {
      const res = await supabase.functions.invoke("manage-wallet", {
        body: { action: "admin_audit_misticpay_withdrawals", limit: 100 },
      });
      if (res.error) throw res.error;
      if (res.data?.error) throw new Error(res.data.error);

      const summary = res.data?.summary || {
        total_checked: 0,
        confirmed_paid: 0,
        gateway_failed: 0,
        still_processing: 0,
        unknown: 0,
        total_failed_net_cents: 0,
      };
      const items = res.data?.items || [];
      setMisticAuditResult({ summary, items });

      toast({
        title:
          summary.gateway_failed > 0
            ? `${summary.gateway_failed} saque(s) com FALHA na MisticPay!`
            : "Auditoria MisticPay concluída",
        description: `Verificados: ${summary.total_checked} • Pagos: ${summary.confirmed_paid} • Falhou na gateway: ${summary.gateway_failed} • Processando: ${summary.still_processing}`,
        variant: summary.gateway_failed > 0 ? "destructive" : "default",
      });

      if (summary.confirmed_paid > 0) {
        loadData(true, true);
      }
    } catch (err: any) {
      toast({
        title: "Erro ao auditar MisticPay",
        description: err?.message || "Não foi possível consultar os saques na MisticPay",
        variant: "destructive",
      });
    } finally {
      setAuditingMisticPay(false);
    }
  };

  const handleRefundFailedWithdrawal = async (txId: string, gatewayState?: string | null, force = false) => {
    setRefundingAuditTxId(txId);
    try {
      const res = await supabase.functions.invoke("manage-wallet", {
        body: {
          action: "admin_refund_failed_withdrawal",
          tx_id: txId,
          force,
          rejection_reason: force
            ? `Estorno manual após verificação na MisticPay (status ${gatewayState || "PENDENTE"} travado). O saldo foi devolvido à carteira.`
            : `Estorno automático após auditoria: transferência PIX falhou na MisticPay (${gatewayState || "FALHA"}). O saldo foi devolvido à carteira.`,
        },
      });
      if (res.error) {
        let msg = res.error.message;
        let errState = gatewayState || "";
        try {
          const errBody = await res.error.context?.json();
          if (errBody?.error) msg = errBody.error;
          if (errBody?.gateway_state) errState = String(errBody.gateway_state);
        } catch { /* fallback */ }
        if (!force && errState && !/CONCLUÍDO|COMPLETO|COMPLETED|PAID|APROVAD/i.test(errState)) {
          setStuckPendingRefund({ txId, state: errState, error: msg });
        }
        throw new Error(msg);
      }
      if (res.data?.error) {
        const errState = String(res.data?.gateway_state || gatewayState || "");
        if (!force && errState && !/CONCLUÍDO|COMPLETO|COMPLETED|PAID|APROVAD/i.test(errState)) {
          setStuckPendingRefund({ txId, state: errState, error: res.data.error });
        }
        throw new Error(res.data.error);
      }

      setStuckPendingRefund(null);
      toast({
        title: "Saldo estornado para a loja!",
        description: `${formatBRL(res.data?.refunded_cents || 0)} devolvido para a carteira do cliente e saque marcado como rejeitado.`,
      });

      setMisticAuditResult((prev) => {
        if (!prev) return prev;
        const removed = prev.items.find((it) => it.id === txId);
        const remaining = prev.items.filter((it) => it.id !== txId);
        return {
          items: remaining,
          summary: {
            ...prev.summary,
            gateway_failed: Math.max(0, prev.summary.gateway_failed - 1),
            total_failed_net_cents: Math.max(
              0,
              prev.summary.total_failed_net_cents - (removed?.net_amount_cents || removed?.amount_cents || 0)
            ),
          },
        };
      });

      if (selectedTx?.id === txId) {
        setApproveModalOpen(false);
      }
      await loadData(true);
    } catch (err: any) {
      toast({
        title: "Não foi possível estornar o saque",
        description: err?.message || "Erro ao processar estorno",
        variant: "destructive",
      });
    } finally {
      setRefundingAuditTxId(null);
    }
  };

  const handleRefreshMisticBalance = async () => {
    setLoadingMisticBalance(true);
    try {
      const balRes = await supabase.functions.invoke("wallet-gateway-balance", {
        body: { tenant_id: "central", provider_key: "misticpay" },
      });
      if (applyMisticBalancePayload(balRes.data)) {
        const ret =
          typeof balRes.data?.retained_balance_cents === "number"
            ? balRes.data.retained_balance_cents
            : typeof balRes.data?.raw?.balance === "number"
            ? Math.max(0, Math.round(Number(balRes.data.raw.balance) * 100) - balRes.data.balance_cents)
            : 0;
        toast({
          title: "Saldo MisticPay atualizado!",
          description: ret > 0
            ? `Disponível: ${formatBRL(balRes.data.balance_cents)} • Retido: ${formatBRL(ret)}`
            : `Saldo disponível na conta: ${formatBRL(balRes.data.balance_cents)}`,
        });
      } else if (balRes.data?.error) {
        throw new Error(balRes.data.error);
      }
    } catch (err: any) {
      toast({
        title: "Erro ao consultar MisticPay",
        description: err.message || "Não foi possível obter o saldo da API",
        variant: "destructive",
      });
    } finally {
      setLoadingMisticBalance(false);
    }
  };

  const loadInFlightRef = useRef<boolean>(false);
  const lastBalanceFetchAtRef = useRef<number>(0);

  // Load all admin data (in parallel, non-blocking external balance lookup)
  const loadData = useCallback(async (isRefresh = false, silent = false) => {
    if (loadInFlightRef.current && silent) return;
    loadInFlightRef.current = true;

    if (silent) {
      // Atualização silenciosa em tempo real / polling, sem travar tela ou piscar botões
    } else if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    // Dispara consulta externa ao MisticPay em paralelo sem bloquear o painel (máx 1x a cada 30s em silent)
    const nowMs = Date.now();
    if (!silent || nowMs - lastBalanceFetchAtRef.current > 30_000) {
      lastBalanceFetchAtRef.current = nowMs;
      supabase.functions
        .invoke("wallet-gateway-balance", {
          body: { tenant_id: "central", provider_key: "misticpay" },
        })
        .then((balRes) => {
          applyMisticBalancePayload(balRes.data);
        })
        .catch((balErr) => {
          console.warn("Could not load MisticPay live balance:", balErr);
        });
    }

    try {
      const [mSettled, wSettled, wlSettled, aSettled, sSettled, cfgSettled, ownerWdSettled] = await Promise.allSettled([
        supabase.functions.invoke("manage-wallet", { body: { action: "admin_metrics" } }),
        supabase.functions.invoke("manage-wallet", { body: { action: "admin_list_withdrawals", status: "all" } }),
        supabase.functions.invoke("manage-wallet", { body: { action: "admin_list_wallets" } }),
        supabase.functions.invoke("manage-wallet", { body: { action: "admin_audit_sales" } }),
        supabase.functions.invoke("manage-gateway-settings", { body: { action: "get_split_mode" } }),
        supabase
          .from("landing_config")
          .select("split_fixed_fee_cents, split_percent_fee, min_withdrawal_cents, withdrawal_fee_cents, weekly_free_withdrawals")
          .limit(1)
          .maybeSingle(),
        supabase.functions.invoke("manage-wallet", { body: { action: "admin_list_owner_withdrawals" } }),
      ]);

      // 1. Metrics
      if (mSettled.status === "fulfilled" && mSettled.value.data?.metrics) {
        const nextMetrics = mSettled.value.data.metrics;
        setMetrics(nextMetrics);

        const curPending = nextMetrics.pending_count || 0;
        if (prevPendingCountRef.current !== null && curPending > prevPendingCountRef.current) {
          if (soundEnabledRef.current) {
            playChimeSound();
          }
          toast({
            title: "🔔 Novo Saque Solicitado!",
            description: `Você tem ${curPending} saque(s) aguardando aprovação.`,
          });
        }
        prevPendingCountRef.current = curPending;
      }

      // 2. Withdrawals
      if (wSettled.status === "fulfilled" && wSettled.value.data?.withdrawals) {
        setWithdrawals(wSettled.value.data.withdrawals);
      }

      // 3. Wallets
      if (wlSettled.status === "fulfilled" && wlSettled.value.data?.wallets) {
        setWallets(wlSettled.value.data.wallets);
      }

      // 4. Audit Sales & Inflows
      if (aSettled.status === "fulfilled" && aSettled.value.data) {
        setAuditSales(aSettled.value.data.sales || []);
        setAuditDeposits(aSettled.value.data.deposits || []);
        setAuditSummary(aSettled.value.data.summary || null);
      }

      // 5. Split Wallet Mode
      if (sSettled.status === "fulfilled" && sSettled.value.data && typeof sSettled.value.data.enabled === "boolean") {
        setSplitWalletEnabled(sSettled.value.data.enabled);
      }

      // 6. Dynamic Split Fees & Withdrawal Rules from landing_config
      if (cfgSettled.status === "fulfilled" && cfgSettled.value.data) {
        const landingCfg = cfgSettled.value.data;
        if (typeof landingCfg.split_fixed_fee_cents === "number") {
          setSplitFixedFeeCents(landingCfg.split_fixed_fee_cents);
        }
        if (landingCfg.split_percent_fee !== null && landingCfg.split_percent_fee !== undefined) {
          setSplitPercentFee(Number(landingCfg.split_percent_fee));
        }
        if (typeof landingCfg.min_withdrawal_cents === "number") {
          setMinWithdrawalCents(landingCfg.min_withdrawal_cents);
          setEditMinWithdrawalInput((landingCfg.min_withdrawal_cents / 100).toFixed(2).replace(".", ","));
        }
        if (typeof landingCfg.withdrawal_fee_cents === "number") {
          setWithdrawalFeeCents(landingCfg.withdrawal_fee_cents);
          setEditWithdrawalFeeInput((landingCfg.withdrawal_fee_cents / 100).toFixed(2).replace(".", ","));
        }
        if (typeof landingCfg.weekly_free_withdrawals === "number") {
          setWeeklyFreeWithdrawals(landingCfg.weekly_free_withdrawals);
          setEditWeeklyFreeInput(String(landingCfg.weekly_free_withdrawals));
        }
      }

      // 7. Owner Platform Profit Withdrawals
      if (ownerWdSettled.status === "fulfilled" && Array.isArray(ownerWdSettled.value.data?.withdrawals)) {
        const list: OwnerWithdrawalItem[] = ownerWdSettled.value.data.withdrawals;
        setOwnerWithdrawals(list);
        const lastValid = list.find((it) => it.pix_key && it.status !== "failed") || list[0];
        if (lastValid) {
          setOwnerPixKeyInput((prev) => prev || lastValid.pix_key);
          if (lastValid.pix_key_type) {
            setOwnerPixTypeInput((prev) => prev || (lastValid.pix_key_type as any));
          }
        }
      }
    } catch (err: any) {
      console.error("Error loading admin wallet data:", err);
      if (!silent) {
        toast({
          title: "Erro ao carregar dados",
          description: err.message,
          variant: "destructive",
        });
      }
    } finally {
      loadInFlightRef.current = false;
      if (!silent) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  // Notificação no título da aba do navegador para novos saques
  useEffect(() => {
    const pendingCount = metrics?.pending_count || 0;
    if (pendingCount > 0) {
      document.title = `(${pendingCount}) 🔔 Saque Pendente | Drika Hub Admin`;
    } else {
      document.title = "Carteira & Saques | Drika Hub Admin";
    }
  }, [metrics?.pending_count]);

  // Handle Toggle Split Mode
  const handleToggleSplit = async (newVal: boolean) => {
    setSavingSplit(true);
    try {
      const res = await supabase.functions.invoke("manage-gateway-settings", {
        body: { action: "set_split_mode", enabled: newVal },
      });
      if (res.error) throw res.error;
      setSplitWalletEnabled(newVal);
      toast({
        title: newVal ? "Modo Split & Carteira ATIVADO" : "Modo Split DESATIVADO",
        description: newVal
          ? "O Bot Externo e o Checkout agora operam exclusivamente com a Gateway Central da Plataforma."
          : "O Bot Externo agora opera com as gateways avulsas configuradas pelos lojistas.",
      });
    } catch (err: any) {
      toast({
        title: "Erro ao alternar modo split",
        description: err.message,
        variant: "destructive",
      });
    } finally {
      setSavingSplit(false);
    }
  };

  useEffect(() => {
    loadData();

    let realtimeDebounceTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleSilentRefresh = () => {
      if (realtimeDebounceTimer) clearTimeout(realtimeDebounceTimer);
      realtimeDebounceTimer = setTimeout(() => {
        loadData(true, true);
      }, 1500);
    };

    // Realtime: auto-refresh imediato com debounce quando clientes solicitam saque, pedidos entram ou carteiras mudam
    const channel = supabase
      .channel("admin-wallet-realtime-live")
      .on(
        "postgres_changes" as any,
        { event: "INSERT", schema: "public", table: "wallet_transactions" },
        (payload: any) => {
          const newTx = payload?.new;
          if (newTx?.type === "withdrawal" && newTx?.status === "pending") {
            if (soundEnabledRef.current) {
              playChimeSound();
            }
            toast({
              title: "🔔 Novo Saque Solicitado!",
              description: `Valor: ${formatBRL(newTx.amount_cents || 0)} aguardando aprovação.`,
            });
          }
          scheduleSilentRefresh();
        }
      )
      .on(
        "postgres_changes" as any,
        { event: "UPDATE", schema: "public", table: "wallet_transactions" },
        scheduleSilentRefresh
      )
      .on(
        "postgres_changes" as any,
        { event: "DELETE", schema: "public", table: "wallet_transactions" },
        scheduleSilentRefresh
      )
      .on(
        "postgres_changes" as any,
        { event: "*", schema: "public", table: "wallets" },
        scheduleSilentRefresh
      )
      .on(
        "postgres_changes" as any,
        { event: "*", schema: "public", table: "platform_withdrawals" },
        scheduleSilentRefresh
      )
      .on(
        "postgres_changes" as any,
        { event: "UPDATE", schema: "public", table: "orders", filter: "status=eq.paid" },
        scheduleSilentRefresh
      )
      .subscribe();

    // Fallback: Polling a cada 45s somente se aba estiver visível
    const pollInterval = setInterval(() => {
      if (!document.hidden) loadData(true, true);
    }, 45000);

    return () => {
      if (realtimeDebounceTimer) clearTimeout(realtimeDebounceTimer);
      clearInterval(pollInterval);
      supabase.removeChannel(channel);
    };
  }, [loadData]);

  // Handle Copy PIX Key
  const handleCopyPixKey = (key: string, id: string) => {
    navigator.clipboard.writeText(key);
    setCopiedKeyId(id);
    toast({ title: "Chave PIX copiada!", description: key });
    setTimeout(() => setCopiedKeyId(null), 2500);
  };

  // Handle Copy text in Audit Modal
  const handleCopyAuditText = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedAuditId(id);
    toast({ title: "Copiado para a área de transferência!", description: text });
    setTimeout(() => setCopiedAuditId(null), 2500);
  };

  // Handle Copy full withdrawal audit report
  const handleCopyWithdrawalReport = (tx: WithdrawalItem) => {
    const grossCents = tx.source_order?.total_cents || tx.source_deposit?.amount_cents || tx.amount_cents;
    const fixedFee = splitFixedFeeCents;
    const pctFee = Math.round(grossCents * (splitPercentFee / 100));
    const totalSplitFee = tx.source_deposit?.fee_cents ?? tx.source_order?.commission_cents ?? (fixedFee + pctFee);
    const netCredited = tx.source_deposit?.net_amount_cents || (grossCents - totalSplitFee);
    const recDisplay = resolveWithdrawalRecipientDisplay({ ...tx, store_name: tx.tenants?.name });

    const report = [
      `--- COMPROVANTE & REVISÃO DE SAQUE ---`,
      `Loja: ${tx.tenants?.name || "Loja"} (${tx.tenant_id})`,
      `Favorecido / Destinatário: ${recDisplay.favorecidoName}`,
      recDisplay.formattedDocument ? `CPF / CNPJ: ${recDisplay.formattedDocument}` : null,
      recDisplay.bankLabel ? `Banco / Instituição: ${recDisplay.bankLabel}` : null,
      `Data do Saque: ${format(new Date(tx.created_at), "dd/MM/yyyy HH:mm:ss", { locale: ptBR })}`,
      `Status: ${tx.status.toUpperCase()}`,
      ``,
      `PRODUTO & VENDA DE ORIGEM:`,
      `Loja: ${tx.tenants?.name || "Loja"}`,
      `Produto: ${tx.source_order?.product_name || "Venda Loja"}`,
      `Pedido: #${tx.source_order?.order_number || tx.source_order?.id?.slice(0, 8) || "—"}`,
      `Comprador Discord: ${tx.source_order?.discord_username ? `@${tx.source_order.discord_username}` : "—"}`,
      `Entrada Bruta da Venda: ${formatBRL(grossCents)}`,
      `Taxa Base Fixa (R$): ${formatBRL(fixedFee)}`,
      `Taxa Split (${splitPercentFee}%): ${formatBRL(pctFee)}`,
      `Total Taxas Retidas na Venda: ${formatBRL(totalSplitFee)}`,
      `Crédito na Carteira: ${formatBRL(netCredited)}`,
      ``,
      `DADOS DO PAGAMENTO PIX:`,
      `Bruto Solicitado: ${formatBRL(tx.amount_cents)}`,
      `Taxa Saque Plataforma: ${formatBRL(tx.fee_cents)}`,
      `LÍQUIDO A PAGAR: ${formatBRL(tx.net_amount_cents || tx.amount_cents - tx.fee_cents)}`,
      `Chave PIX: ${tx.pix_key} (${tx.pix_key_type?.toUpperCase() || "PIX"})`,
      ``,
      `ID Saque: ${tx.id}`,
      `ID Gateway / Transação: ${tx.source_order?.payment_id || tx.payment_id || "—"}`,
      tx.end_to_end_id ? `ID End-to-End (BACEN): ${tx.end_to_end_id}` : null,
      `--------------------------------------`,
    ].filter((line): line is string => line !== null).join("\n");
    navigator.clipboard.writeText(report);
    toast({
      title: "Relatório de Revisão Copiado!",
      description: "O resumo detalhado foi copiado para a área de transferência.",
    });
  };

  // Handle Approve (automated gateway PIX or manual)
  const handleApproveSubmit = async (manual = false) => {
    if (!selectedTx) return;
    setProcessingAction(true);
    setGatewayErrorAlert(null);

    try {
      const res = await supabase.functions.invoke("manage-wallet", {
        body: {
          action: "admin_approve_withdrawal",
          tx_id: selectedTx.id,
          admin_notes: adminNotes.trim() || undefined,
          manual_approval: manual,
        },
      });

      if (res.error) {
        let msg = res.error.message;
        try {
          const body = await res.error.context?.json();
          if (body?.message) msg = body.message;
          else if (body?.error) msg = body.error;
        } catch { /* fallback */ }
        throw new Error(msg);
      }

      if (res.data?.error) {
        throw new Error(res.data.message || res.data.error);
      }

      const isProcessingGateway = !manual && res.data?.status === "processing";
      toast({
        title: manual
          ? "Saque aprovado manualmente!"
          : isProcessingGateway
          ? "PIX enviado para processamento!"
          : "Saque aprovado e PIX enviado!",
        description: manual
          ? `O saque de ${formatBRL(selectedTx.net_amount_cents || selectedTx.amount_cents)} foi registrado como concluído.`
          : isProcessingGateway
          ? `A MisticPay recebeu o envio de ${formatBRL(selectedTx.net_amount_cents || selectedTx.amount_cents)} (${res.data?.gateway_state || "QUEUED"}) e concluirá ou estornará automaticamente assim que o banco confirmar.`
          : `O PIX de ${formatBRL(selectedTx.net_amount_cents || selectedTx.amount_cents)} foi transferido com sucesso pela Gateway Central.`,
      });

      setApproveModalOpen(false);
      setSelectedTx(null);
      setAdminNotes("");
      setGatewayErrorAlert(null);
      loadData(true);
    } catch (err: any) {
      console.error("Approve error:", err);
      const msg = err.message || "Erro ao aprovar saque";
      setGatewayErrorAlert(msg);
      toast({
        title: "Erro ao aprovar saque",
        description: msg,
        variant: "destructive",
      });
    } finally {
      setProcessingAction(false);
    }
  };

  // Handle Reject
  const handleRejectSubmit = async () => {
    if (!selectedTx) return;
    if (!rejectionReason.trim()) {
      toast({
        title: "Motivo obrigatório",
        description: "Informe a justificativa da rejeição para o cliente.",
        variant: "destructive",
      });
      return;
    }

    setProcessingAction(true);
    try {
      const { data, error } = await supabase.functions.invoke("manage-wallet", {
        body: {
          action: "admin_reject_withdrawal",
          tx_id: selectedTx.id,
          rejection_reason: rejectionReason.trim(),
        },
      });

      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      const refundedCents = data?.refunded_cents || selectedTx.amount_cents;
      toast({
        title: "Saque rejeitado!",
        description: `O valor de ${formatBRL(refundedCents)} foi devolvido ao saldo disponível da loja.`,
      });

      setRejectModalOpen(false);
      setSelectedTx(null);
      setRejectionReason("");
      loadData(true);
    } catch (err: any) {
      toast({
        title: "Erro ao rejeitar saque",
        description: err.message,
        variant: "destructive",
      });
    } finally {
      setProcessingAction(false);
    }
  };

  // Handle Manual Balance Adjustment
  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedWallet) return;

    const clean = adjustAmount.replace(/[^\d.,]/g, "").replace(",", ".");
    const val = parseFloat(clean);
    if (isNaN(val) || val <= 0) {
      toast({ title: "Valor inválido", variant: "destructive" });
      return;
    }

    const cents = Math.round(val * 100);
    const finalCents = adjustType === "debit" ? -cents : cents;

    setProcessingAction(true);
    try {
      const { data, error } = await supabase.functions.invoke("manage-wallet", {
        body: {
          action: "admin_adjust_balance",
          tenant_id: selectedWallet.tenant_id,
          amount_cents: finalCents,
          reason: adjustReason.trim() || undefined,
        },
      });

      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      toast({
        title: "Saldo ajustado com sucesso!",
        description: `${adjustType === "credit" ? "Crédito" : "Débito"} de ${formatBRL(cents)} realizado.`,
      });

      setAdjustModalOpen(false);
      setSelectedWallet(null);
      setAdjustAmount("");
      setAdjustReason("");
      loadData(true);
    } catch (err: any) {
      toast({
        title: "Erro ao ajustar saldo",
        description: err.message,
        variant: "destructive",
      });
    } finally {
      setProcessingAction(false);
    }
  };

  // ── Saques concluídos e custos de gateway (R$ 0,50 por saque aprovado pela MisticPay)
  const completedWithdrawalsCount = useMemo(() => {
    if (typeof metrics?.completed_withdrawals_count === "number") {
      return metrics.completed_withdrawals_count;
    }
    return withdrawals.filter((w) => w.status === "completed" && w.type === "withdrawal").length;
  }, [metrics, withdrawals]);

  const gatewayWithdrawalCostCents = useMemo(() => {
    if (typeof metrics?.gateway_withdrawal_cost_cents === "number") {
      return metrics.gateway_withdrawal_cost_cents;
    }
    return completedWithdrawalsCount * 50; // R$ 0,50 por saque aprovado
  }, [metrics, completedWithdrawalsCount]);

  // ── Lucro Líquido Acumulado (taxas brutas MENOS custo PIX de saques dos lojistas)
  const grossPlatformProfitCents = useMemo(() => {
    if (typeof metrics?.gross_profit_cents === "number") {
      return metrics.gross_profit_cents;
    }
    const gross = metrics?.total_fees_collected_cents || 0;
    return Math.max(0, gross - gatewayWithdrawalCostCents);
  }, [metrics, gatewayWithdrawalCostCents]);

  const ownerWithdrawnCents = metrics?.owner_withdrawn_cents || 0;
  const ownerProcessingCents = metrics?.owner_processing_cents || 0;

  // ── Lucro Líquido Disponível para Saque da Dona (já descontado o que ela já sacou/em processamento)
  const platformProfitCents = useMemo(() => {
    if (typeof metrics?.net_profit_cents === "number") {
      return metrics.net_profit_cents;
    }
    return Math.max(0, grossPlatformProfitCents - ownerWithdrawnCents - ownerProcessingCents);
  }, [metrics, grossPlatformProfitCents, ownerWithdrawnCents, ownerProcessingCents]);

  // ── Saldo comprometido: dinheiro dos clientes que ainda está na plataforma
  // (saldo livre nas carteiras + em saque bloqueado aguardando PIX)
  const clientsCommittedCents = useMemo(() => {
    return (metrics?.total_balance_cents || 0) + (metrics?.total_locked_cents || 0);
  }, [metrics]);

  // Excedente real na MisticPay considerando Disponível + Retido menos o comprometido dos clientes
  const realCashSurplusCents = useMemo(() => {
    const misticTotal = misticTotalBalanceCents ?? misticBalanceCents;
    if (typeof misticTotal !== "number") return null;
    return misticTotal - clientsCommittedCents;
  }, [misticTotalBalanceCents, misticBalanceCents, clientsCommittedCents]);

  // Máximo seguro sem encostar no saldo comprometido dos clientes (respeitando disponível na API)
  const safeOwnerMaxCents = useMemo(() => {
    if (typeof misticBalanceCents !== "number") return platformProfitCents;
    const misticTotal = misticTotalBalanceCents ?? misticBalanceCents;
    const realExcedent = Math.max(0, misticTotal - clientsCommittedCents);
    return Math.max(0, Math.min(platformProfitCents, misticBalanceCents, realExcedent));
  }, [platformProfitCents, misticBalanceCents, misticTotalBalanceCents, clientsCommittedCents]);

  const physicalOwnerMaxCents = useMemo(() => {
    if (typeof misticBalanceCents !== "number") return platformProfitCents;
    return Math.max(0, Math.min(platformProfitCents, misticBalanceCents));
  }, [platformProfitCents, misticBalanceCents]);

  const openOwnerWithdrawModal = () => {
    const suggested = safeOwnerMaxCents > 0 ? safeOwnerMaxCents : physicalOwnerMaxCents;
    if (suggested >= 100) {
      setOwnerWithdrawAmountInput((suggested / 100).toFixed(2).replace(".", ","));
    } else {
      setOwnerWithdrawAmountInput("");
    }
    setOwnerWithdrawModalOpen(true);
  };

  const handleOwnerWithdrawSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountCents = parseBRLToCents(ownerWithdrawAmountInput);
    const cleanKey = ownerPixKeyInput.trim();

    if (!amountCents || amountCents < 100) {
      toast({
        title: "Valor inválido",
        description: "Informe um valor de no mínimo R$ 1,00 para saque.",
        variant: "destructive",
      });
      return;
    }
    if (amountCents > platformProfitCents) {
      toast({
        title: "Valor acima do lucro disponível",
        description: `Você possui ${formatBRL(platformProfitCents)} de lucro líquido disponível para saque.`,
        variant: "destructive",
      });
      return;
    }
    if (typeof misticBalanceCents === "number" && amountCents > misticBalanceCents) {
      toast({
        title: "Saldo insuficiente na MisticPay",
        description: `A conta MisticPay possui atualmente ${formatBRL(misticBalanceCents)}.`,
        variant: "destructive",
      });
      return;
    }
    if (!cleanKey) {
      toast({
        title: "Chave PIX obrigatória",
        description: "Informe sua chave PIX para receber a transferência.",
        variant: "destructive",
      });
      return;
    }
    if (/^000201/i.test(cleanKey)) {
      toast({
        title: "Chave PIX inválida",
        description: "Você colou um código PIX Copia e Cola. Informe uma chave PIX (CPF, CNPJ, E-mail, Telefone ou Aleatória).",
        variant: "destructive",
      });
      return;
    }

    setSubmittingOwnerWithdraw(true);
    try {
      localStorage.setItem("drika_owner_pix_key", cleanKey);
      localStorage.setItem("drika_owner_pix_type", ownerPixTypeInput);

      const res = await supabase.functions.invoke("manage-wallet", {
        body: {
          action: "admin_owner_withdraw",
          amount_cents: amountCents,
          pix_key: cleanKey,
          pix_key_type: ownerPixTypeInput,
          description: ownerWithdrawDescInput.trim() || "Saque lucro plataforma (Taxa Zero)",
        },
      });

      if (res.error) {
        let msg = res.error.message;
        try {
          const errBody = await res.error.context?.json();
          if (errBody?.error) msg = errBody.error;
        } catch { /* fallback */ }
        throw new Error(msg);
      }
      if (res.data?.error) throw new Error(res.data.error);

      const pending = Boolean(res.data?.pending_confirmation);
      toast({
        title: pending ? "Saque enviado para processamento PIX!" : "Saque de Lucro Realizado!",
        description: pending
          ? `${formatBRL(amountCents)} (Taxa R$ 0,00) enviado à MisticPay para ${cleanKey}. O lucro já foi descontado e será confirmado pelo banco em instantes.`
          : `${formatBRL(amountCents)} transferido via PIX sem taxas para ${cleanKey}. Lucro atualizado!`,
      });

      setOwnerWithdrawModalOpen(false);
      await loadData(true);
    } catch (err: any) {
      toast({
        title: "Falha ao sacar lucro pela MisticPay",
        description: err?.message || "Erro ao processar saque via PIX",
        variant: "destructive",
      });
    } finally {
      setSubmittingOwnerWithdraw(false);
    }
  };

  const handleReconcileOwnerWithdrawals = async () => {
    setReconcilingOwnerWithdrawals(true);
    try {
      const res = await supabase.functions.invoke("manage-wallet", {
        body: { action: "admin_reconcile_owner_withdrawals" },
      });
      if (res.error) throw res.error;
      if (res.data?.error) throw new Error(res.data.error);
      if (Array.isArray(res.data?.withdrawals)) {
        setOwnerWithdrawals(res.data.withdrawals);
      }
      await loadData(true, true);
      toast({
        title: "Status sincronizado com a MisticPay!",
        description: "Os saques em processamento foram verificados na API.",
      });
    } catch (err: any) {
      toast({
        title: "Erro ao sincronizar saques",
        description: err?.message || "Falha ao consultar MisticPay",
        variant: "destructive",
      });
    } finally {
      setReconcilingOwnerWithdrawals(false);
    }
  };

  // ── Total físico custodiado pela plataforma
  const totalInVaultCents = useMemo(() => platformProfitCents + clientsCommittedCents, [platformProfitCents, clientsCommittedCents]);

  // ── Projeção de taxas futuras com base nos saldos disponíveis (taxa configurada sobre saldos)
  const projectedFutureFeesCents = useMemo(() => {
    if (!metrics?.total_balance_cents) return 0;
    return Math.round(metrics.total_balance_cents * (splitPercentFee / 100.0));
  }, [metrics, splitPercentFee]);

  // Donut chart percentages
  const distributionPercentages = useMemo(() => {
    const total = totalInVaultCents || 1;
    const clientBalancePct = Math.round(((metrics?.total_balance_cents || 0) / total) * 100);
    const pendingPct = Math.round(((metrics?.total_locked_cents || 0) / total) * 100);
    const feesPct = Math.max(0, 100 - clientBalancePct - pendingPct);
    return { clientBalancePct, pendingPct, feesPct };
  }, [totalInVaultCents, metrics]);

  // Filtered Withdrawals
  const filteredWithdrawals = useMemo(() => {
    return withdrawals.filter((w) => {
      if (withdrawalStatusFilter !== "all" && w.status !== withdrawalStatusFilter) {
        return false;
      }
      if (searchWithdrawals.trim()) {
        const q = searchWithdrawals.toLowerCase();
        const tenantName = w.tenants?.name?.toLowerCase() || "";
        const pixKey = w.pix_key?.toLowerCase() || "";
        const desc = w.description?.toLowerCase() || "";
        return tenantName.includes(q) || pixKey.includes(q) || desc.includes(q) || w.id.includes(q);
      }
      return true;
    });
  }, [withdrawals, withdrawalStatusFilter, searchWithdrawals]);

  // Displayed Withdrawals (progressive pagination)
  const displayedWithdrawals = useMemo(() => {
    if (searchWithdrawals.trim()) {
      return filteredWithdrawals;
    }
    return filteredWithdrawals.slice(0, withdrawalsVisibleCount);
  }, [filteredWithdrawals, searchWithdrawals, withdrawalsVisibleCount]);

  // ── Approved (Completed) Withdrawals & Receipts
  const approvedWithdrawals = useMemo(() => {
    return withdrawals.filter((w) => w.status === "completed");
  }, [withdrawals]);

  const filteredApprovedWithdrawals = useMemo(() => {
    return approvedWithdrawals.filter((w) => {
      if (!searchApprovedWithdrawals.trim()) return true;
      const q = searchApprovedWithdrawals.toLowerCase();
      const tenantName = w.tenants?.name?.toLowerCase() || "";
      const pixKey = w.pix_key?.toLowerCase() || "";
      const desc = w.description?.toLowerCase() || "";
      const paymentId = (w.payment_id || "").toLowerCase();
      const id = w.id.toLowerCase();
      return tenantName.includes(q) || pixKey.includes(q) || desc.includes(q) || paymentId.includes(q) || id.includes(q);
    });
  }, [approvedWithdrawals, searchApprovedWithdrawals]);

  const displayedApprovedWithdrawals = useMemo(() => {
    if (searchApprovedWithdrawals.trim()) {
      return filteredApprovedWithdrawals;
    }
    return filteredApprovedWithdrawals.slice(0, approvedVisibleCount);
  }, [filteredApprovedWithdrawals, searchApprovedWithdrawals, approvedVisibleCount]);

  const approvedSummaryMetrics = useMemo(() => {
    let totalGrossCents = 0;
    let totalNetCents = 0;
    let totalFeesCents = 0;
    for (const w of approvedWithdrawals) {
      totalGrossCents += w.amount_cents || 0;
      totalNetCents += (w.net_amount_cents && w.net_amount_cents > 0 ? w.net_amount_cents : w.amount_cents) || 0;
      totalFeesCents += w.fee_cents || 0;
    }
    return {
      count: approvedWithdrawals.length,
      totalGrossCents,
      totalNetCents,
      totalFeesCents,
    };
  }, [approvedWithdrawals]);

  const syncWithdrawalRecipient = useCallback(async (w: WithdrawalItem): Promise<WithdrawalItem> => {
    if (
      w.recipient_name ||
      w.status !== "completed" ||
      !w.payment_id ||
      w.payment_id.startsWith("MANUAL-") ||
      w.payment_id.startsWith("PROCESSING-")
    ) {
      return w;
    }

    setSyncingRecipientId(w.id);
    setRecipientSyncNote(null);
    try {
      const { data } = await supabase.functions.invoke("manage-wallet", {
        body: { action: "sync_withdrawal_recipient", tx_id: w.id },
      });
      const rec = data?.recipient;
      if (rec && (rec.recipient_name || rec.recipient_document || rec.recipient_bank || rec.end_to_end_id)) {
        const updated: WithdrawalItem = {
          ...w,
          recipient_name: rec.recipient_name ?? w.recipient_name ?? null,
          recipient_document: rec.recipient_document ?? w.recipient_document ?? null,
          recipient_bank: rec.recipient_bank ?? w.recipient_bank ?? null,
          recipient_ispb: rec.recipient_ispb ?? w.recipient_ispb ?? null,
          end_to_end_id: rec.end_to_end_id ?? w.end_to_end_id ?? null,
        };
        setWithdrawals((prev) => prev.map((item) => (item.id === w.id ? updated : item)));
        setSelectedTx((prev) => (prev?.id === w.id ? updated : prev));
        setSelectedReceipt((prev) => (prev?.id === w.id ? updated : prev));
        return updated;
      }
      if (data?.gateway_reason) {
        setRecipientSyncNote(String(data.gateway_reason));
      }
    } catch {
      // Fallback silencioso caso a gateway não responda na consulta pontual
    } finally {
      setSyncingRecipientId((prev) => (prev === w.id ? null : prev));
    }
    return w;
  }, []);

  const handleDownloadReceiptPDF = async (w: WithdrawalItem) => {
    try {
      const resolved = await syncWithdrawalRecipient(w);
      await generateWithdrawalReceiptPDF({
        id: resolved.id,
        tenant_id: resolved.tenant_id,
        store_name: resolved.tenants?.name || "Lojista Drika Hub",
        recipient_name: resolved.recipient_name,
        recipient_document: resolved.recipient_document,
        recipient_bank: resolved.recipient_bank,
        recipient_ispb: resolved.recipient_ispb,
        end_to_end_id: resolved.end_to_end_id,
        amount_cents: resolved.amount_cents,
        net_amount_cents: resolved.net_amount_cents,
        fee_cents: resolved.fee_cents,
        pix_key: resolved.pix_key,
        pix_key_type: resolved.pix_key_type,
        payment_id: resolved.payment_id || null,
        admin_notes: resolved.admin_notes,
        created_at: resolved.created_at,
        completed_at: resolved.completed_at,
      });
      toast({
        title: "Comprovante gerado com sucesso!",
        description: `Download do PDF do saque #${resolved.id.slice(0, 8)} concluído.`,
      });
    } catch (err: any) {
      toast({
        title: "Erro ao gerar PDF",
        description: err.message || "Falha ao compilar comprovante",
        variant: "destructive",
      });
    }
  };

  const formatPixDisplay = (key: string | null | undefined, type: string | null | undefined) =>
    formatPixKeyDisplay(key ?? null, type ?? null);

  const handleOpenWithdrawalDetails = (w: WithdrawalItem, initialTab: "info" | "receipt" = "info") => {
    setSelectedTx(w);
    setSelectedReceipt(w);
    setWithdrawalModalTab(initialTab);
    setRecipientSyncNote(null);
    setStuckPendingRefund(null);
    setGatewayErrorAlert(w.last_error || null);
    setAdminNotes(w.admin_notes || "");
    setApproveModalOpen(true);
    void syncWithdrawalRecipient(w);
  };

  const handleOpenReceiptModal = (w: WithdrawalItem) => {
    handleOpenWithdrawalDetails(w, "receipt");
    setCopiedReceiptText(false);
  };

  const handleCopyReceiptText = (w: WithdrawalItem) => {
    const net = w.net_amount_cents && w.net_amount_cents > 0 ? w.net_amount_cents : w.amount_cents;
    const recDisplay = resolveWithdrawalRecipientDisplay({ ...w, store_name: w.tenants?.name });
    const text = [
      `=== COMPROVANTE DE TRANSFERÊNCIA PIX ===`,
      `Plataforma: Drika Hub`,
      `Status: CONCLUÍDO / PAGO`,
      `Valor Transferido: ${formatBRL(net)}`,
      `Favorecido / Destinatário: ${recDisplay.favorecidoName}`,
      recDisplay.formattedDocument ? `CPF / CNPJ: ${recDisplay.formattedDocument}` : null,
      recDisplay.bankLabel ? `Instituição de Destino: ${recDisplay.bankLabel}` : null,
      recDisplay.storeSubName ? `Loja na Plataforma: ${recDisplay.storeSubName}` : null,
      `Chave PIX: ${w.pix_key || "N/A"} (${(w.pix_key_type || "PIX").toUpperCase()})`,
      `ID da Transação: ${w.id}`,
      `ID do PIX / Gateway: ${w.payment_id || "Liquidado via Sistema"}`,
      w.end_to_end_id ? `ID End-to-End (BACEN): ${w.end_to_end_id}` : null,
      `Data de Solicitação: ${format(new Date(w.created_at), "dd/MM/yyyy HH:mm:ss", { locale: ptBR })}`,
      `Data de Efetivação: ${w.completed_at ? format(new Date(w.completed_at), "dd/MM/yyyy HH:mm:ss", { locale: ptBR }) : "N/A"}`,
      `Observações: ${w.admin_notes || "Saque aprovado com sucesso"}`,
      `========================================`,
    ].filter(Boolean).join("\n");

    navigator.clipboard.writeText(text);
    setCopiedReceiptText(true);
    toast({
      title: "Comprovante copiado!",
      description: "Texto do comprovante copiado para a área de transferência.",
    });
    setTimeout(() => setCopiedReceiptText(false), 2500);
  };

  // Filtered Wallets
  const filteredWallets = useMemo(() => {
    return wallets.filter((w) => {
      if (searchWallets.trim()) {
        const q = searchWallets.toLowerCase();
        const tenantName = w.tenants?.name?.toLowerCase() || "";
        return tenantName.includes(q) || w.tenant_id.toLowerCase().includes(q);
      }
      return true;
    });
  }, [wallets, searchWallets]);

  // Displayed Wallets (progressive pagination)
  const displayedWallets = useMemo(() => {
    if (searchWallets.trim()) {
      return filteredWallets;
    }
    return filteredWallets.slice(0, walletsVisibleCount);
  }, [filteredWallets, searchWallets, walletsVisibleCount]);

  // Filtered Audit Sales
  const filteredAuditSales = useMemo(() => {
    return auditSales.filter((item) => {
      if (auditStoreFilter !== "all" && item.tenant_id !== auditStoreFilter) {
        return false;
      }
      if (
        auditProviderFilter !== "all" &&
        (item.payment_provider || "").toLowerCase() !== auditProviderFilter.toLowerCase()
      ) {
        return false;
      }
      if (searchAudit.trim()) {
        const q = searchAudit.toLowerCase();
        const storeName = (item.tenants?.name || "").toLowerCase();
        const productName = (item.product_name || "").toLowerCase();
        const discordUser = (item.discord_username || "").toLowerCase();
        const discordId = (item.discord_user_id || "").toLowerCase();
        const orderNum = String(item.order_number || "").toLowerCase();
        const paymentId = (item.payment_id || "").toLowerCase();
        const orderId = (item.id || "").toLowerCase();

        return (
          storeName.includes(q) ||
          productName.includes(q) ||
          discordUser.includes(q) ||
          discordId.includes(q) ||
          orderNum.includes(q) ||
          paymentId.includes(q) ||
          orderId.includes(q)
        );
      }
      return true;
    });
  }, [auditSales, auditStoreFilter, auditProviderFilter, searchAudit]);

  // Reset pagination to 10 when user filters or searches
  useEffect(() => {
    setAuditVisibleCount(10);
  }, [searchAudit, auditStoreFilter, auditProviderFilter]);

  // Paginated/progressive slice
  const displayedAuditSales = useMemo(() => {
    if (searchAudit.trim()) {
      return filteredAuditSales;
    }
    return filteredAuditSales.slice(0, auditVisibleCount);
  }, [filteredAuditSales, searchAudit, auditVisibleCount]);


  // Dynamic metrics for the Split audit view
  const auditMetrics = useMemo(() => {
    const paidSales = filteredAuditSales.filter(
      (s) => s.status === "paid" || s.status === "delivered" || s.status === "delivering"
    );
    const totalPaidCents = paidSales.reduce((acc, s) => acc + (s.total_cents || 0), 0);
    const allVolumeCents = filteredAuditSales.reduce((acc, s) => acc + (s.total_cents || 0), 0);
    const paidCount = paidSales.length;
    const totalCount = filteredAuditSales.length;
      const feesCents = paidSales.reduce(
      (acc, s) =>
        acc +
        ((s as any).commission_cents != null
          ? (s as any).commission_cents
          : s.total_cents
          ? Math.min(s.total_cents, splitFixedFeeCents + Math.round(s.total_cents * (splitPercentFee / 100)))
          : 0),
      0
    );
    const avgTicket = paidCount > 0 ? Math.round(totalPaidCents / paidCount) : totalCount > 0 ? Math.round(allVolumeCents / totalCount) : 0;
    return {
      total_sales_cents: totalPaidCents > 0 ? totalPaidCents : allVolumeCents,
      total_sales_count: paidCount > 0 ? paidCount : totalCount,
      total_platform_fees_cents: feesCents,
      average_ticket_cents: avgTicket,
    };
  }, [filteredAuditSales, splitFixedFeeCents, splitPercentFee]);

  const pendingCount = metrics?.pending_count || 0;

  return (
    <div className="space-y-6 w-full text-slate-100">
      {/* ─── 1. Header estilo Fintech ─── */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-white font-sans uppercase">
              ADMINISTRAÇÃO FINANCEIRA & SPLIT
            </h1>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5" /> Modo Master Admin
            </span>
            <span className="text-xs text-slate-400 hidden sm:inline">
              Gestão central de liquidez, fluxo de caixa e aprovação de saques.
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* MisticPay Live Central Pill */}
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl border border-purple-500/30 bg-purple-950/30 text-purple-300 shadow-sm">
            <img src={misticPayIcon} alt="MisticPay" className="h-4 w-4 object-contain" />
            <div className="flex flex-col text-left">
              <span className="text-[9px] text-purple-300/80 font-bold uppercase tracking-wider flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                MisticPay (API)
              </span>
              <span className="text-xs font-mono font-black text-white flex items-center gap-1.5">
                {misticBalanceCents !== null ? formatBRL(misticBalanceCents) : "R$ 0,00"}
                {typeof misticRetainedBalanceCents === "number" && misticRetainedBalanceCents > 0 && (
                  <span className="text-[10px] font-bold text-amber-300">
                    +{formatBRL(misticRetainedBalanceCents)} retido
                  </span>
                )}
              </span>
            </div>
          </div>

          {/* Master Switch Split & Carteira */}
          <div className={`flex items-center gap-2.5 px-3 py-1.5 rounded-xl border transition-all ${
            splitWalletEnabled
              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
              : "bg-amber-500/10 border-amber-500/30 text-amber-300"
          }`}>
            <div className="flex flex-col text-right">
              <span className="text-[11px] font-bold leading-tight flex items-center gap-1">
                <span className={`h-2 w-2 rounded-full ${splitWalletEnabled ? "bg-emerald-400 animate-pulse" : "bg-amber-400"}`} />
                {splitWalletEnabled ? "Split & Carteira: ATIVO" : "Split: DESATIVADO"}
              </span>
              <span className="text-[9px] text-slate-400">
                {splitWalletEnabled ? `Central (${formatBRL(splitFixedFeeCents)} + ${splitPercentFee}%)` : "Gateways dos lojistas"}
              </span>
            </div>
            <Switch
              checked={splitWalletEnabled}
              disabled={savingSplit}
              onCheckedChange={handleToggleSplit}
            />
          </div>

          <Button
            type="button"
            size="sm"
            onClick={openOwnerWithdrawModal}
            className="gap-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold shadow-lg shadow-emerald-950/40"
          >
            <ArrowUpRight className="h-4 w-4" />
            Sacar Lucro (Taxa Zero)
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => setRulesModalOpen(true)}
            className="gap-2 border-pink-500/30 bg-pink-950/20 text-pink-300 hover:bg-pink-900/40 hover:text-white"
          >
            <Settings2 className="h-3.5 w-3.5 text-pink-400" />
            Regras de Saque
          </Button>

          {/* Indicador de Tempo Real */}
          <div
            title="Sincronização em tempo real ativada (Supabase Realtime + Polling inteligente)"
            className="flex items-center gap-2 px-3 py-1.5 rounded-xl border border-emerald-500/30 bg-emerald-950/20 text-emerald-300 text-xs font-semibold select-none shadow-sm"
          >
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
            </span>
            <span className="hidden sm:inline">Tempo Real Ativo</span>
          </div>

          {/* Botão de Alerta Sonoro */}
          <Button
            variant="outline"
            size="sm"
            onClick={toggleSound}
            title={soundEnabled ? "Toque sonoro ativado ao receber novo saque (clique para silenciar)" : "Som desativado (clique para ativar toque)"}
            className={`gap-1.5 border text-xs transition-colors ${
              soundEnabled
                ? "border-emerald-500/40 bg-emerald-950/30 text-emerald-300 hover:bg-emerald-900/40 hover:text-white"
                : "border-slate-800 bg-[#0d1321] text-slate-400 hover:bg-slate-800 hover:text-white"
            }`}
          >
            {soundEnabled ? (
              <>
                <Volume2 className="h-3.5 w-3.5 text-emerald-400" />
                <span className="hidden sm:inline">Som Ativo</span>
              </>
            ) : (
              <>
                <VolumeX className="h-3.5 w-3.5 text-slate-400" />
                <span className="hidden sm:inline">Som Mudo</span>
              </>
            )}
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => loadData(true)}
            disabled={refreshing || loading}
            className="gap-2 border-slate-800 bg-[#0d1321] text-slate-300 hover:bg-slate-800 hover:text-white"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Atualizar Dados
          </Button>
        </div>
      </div>

      {/* ─── 2. CARDS FINANCEIROS: Lucro Admin + Comprometido Clientes + KPIs ─── */}

      {/* Linha 1: Cards principais de caixa com Saldo Real da MisticPay */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Saldo Real em Caixa (MisticPay) */}
        <div className="relative overflow-hidden rounded-2xl border border-purple-500/40 bg-gradient-to-br from-purple-950/60 via-[#0b1324] to-[#070b14] p-5 shadow-lg">
          <div className="absolute -top-10 -right-10 w-32 h-32 bg-purple-500/10 rounded-full blur-2xl pointer-events-none" />
          <div className="flex items-start justify-between relative z-10">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-purple-400 flex items-center gap-1.5">
                <img src={misticPayIcon} alt="MisticPay" className="h-3.5 w-3.5 object-contain" />
                Saldo Disponível MisticPay
              </p>
              <p className="mt-2 text-3xl font-black text-purple-300 font-mono tracking-tight">
                {showBalance
                  ? misticBalanceCents !== null
                    ? formatBRL(misticBalanceCents)
                    : "Carregando..."
                  : "R$ ••••"}
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px]">
                <span className="text-amber-300 font-semibold">
                  Retido: <strong>{showBalance ? (misticRetainedBalanceCents !== null ? formatBRL(misticRetainedBalanceCents) : "R$ 0,00") : "••••"}</strong>
                </span>
                <span className="text-slate-300">
                  Total MisticPay: <strong className="text-white">{showBalance ? (misticTotalBalanceCents !== null ? formatBRL(misticTotalBalanceCents) : "••••") : "••••"}</strong>
                </span>
                {misticBlockedBalanceCents > 0 && (
                  <span className="text-rose-400 font-semibold">
                    MED/Bloq: {showBalance ? formatBRL(misticBlockedBalanceCents) : "••••"}
                  </span>
                )}
                {misticReservedWithdrawCents > 0 && (
                  <span className="text-sky-300 font-semibold">
                    Em fila: {showBalance ? formatBRL(misticReservedWithdrawCents) : "••••"}
                  </span>
                )}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-purple-500/15 border border-purple-500/30">
              <Zap className="h-5 w-5 text-purple-400" />
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-purple-500/20 text-[11px] text-slate-400 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-emerald-400 font-medium">
              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
              API Conectada
            </span>
            <button
              type="button"
              onClick={handleRefreshMisticBalance}
              disabled={loadingMisticBalance}
              className="text-[11px] text-purple-300 hover:text-white flex items-center gap-1 font-semibold transition-colors disabled:opacity-50"
              title="Consultar saldo disponível e retido ao vivo na MisticPay"
            >
              <RefreshCw className={`h-3 w-3 ${loadingMisticBalance ? "animate-spin text-purple-400" : ""}`} />
              Atualizar
            </button>
          </div>
        </div>

        {/* Card: Meu Lucro Líquido Real (Plataforma pode sacar sem taxa) */}
        <div className="relative overflow-hidden rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-emerald-950/60 via-[#0b1324] to-[#070b14] p-5 shadow-lg">
          <div className="absolute -top-10 -right-10 w-32 h-32 bg-emerald-500/10 rounded-full blur-2xl pointer-events-none" />
          <div className="flex items-start justify-between relative z-10">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400/80 flex items-center gap-1.5">
                <Coins className="h-3.5 w-3.5" />
                Lucro Disponível (Pode Sacar)
              </p>
              <p className="mt-2 text-3xl font-black text-emerald-400 font-mono tracking-tight">
                {showBalance ? formatBRL(platformProfitCents) : "R$ ••••"}
              </p>
              <p className="mt-1.5 text-[10px] text-slate-300">
                Acumulado: <strong className="text-white">{showBalance ? formatBRL(grossPlatformProfitCents) : "••••"}</strong>
                {" "}• Já sacado: <strong className="text-amber-300">{showBalance ? `-${formatBRL(ownerWithdrawnCents + ownerProcessingCents)}` : "••••"}</strong>
              </p>
            </div>
            <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/20">
              <TrendingUp className="h-5 w-5 text-emerald-400" />
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-emerald-500/10 text-[11px] text-slate-400 flex items-center justify-between gap-2">
            <span>Taxa p/ dona: <strong className="text-emerald-400">R$ 0,00</strong></span>
            <button
              type="button"
              onClick={openOwnerWithdrawModal}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 hover:text-white border border-emerald-500/30 font-bold text-[11px] transition-colors"
            >
              <ArrowUpRight className="h-3 w-3" />
              Sacar via PIX
            </button>
          </div>
        </div>

        {/* Card: Saldo Comprometido (dinheiro dos clientes) */}
        <div className="relative overflow-hidden rounded-2xl border border-amber-500/30 bg-gradient-to-br from-amber-950/40 via-[#0b1324] to-[#070b14] p-5 shadow-lg">
          <div className="absolute -top-10 -right-10 w-32 h-32 bg-amber-500/10 rounded-full blur-2xl pointer-events-none" />
          <div className="flex items-start justify-between relative z-10">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-400/80 flex items-center gap-1.5">
                <Building className="h-3.5 w-3.5" />
                Saldo Comprometido (Clientes)
              </p>
              <p className="mt-2 text-3xl font-black text-amber-400 font-mono tracking-tight">
                {showBalance ? formatBRL(clientsCommittedCents) : "R$ ••••"}
              </p>
              <p className="mt-1.5 text-[10px] text-slate-400">Dinheiro dos clientes que você guarda (não é seu)</p>
            </div>
            <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/20">
              <Shield className="h-5 w-5 text-amber-400" />
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-amber-500/10 text-[11px] text-slate-400 flex items-center justify-between gap-2">
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              Livre p/ saque: <span className="text-white font-semibold ml-1">{showBalance ? formatBRL(metrics?.total_balance_cents || 0) : "••••"}</span>
            </span>
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-amber-400 animate-pulse" />
              Bloqueado: <span className="text-amber-300 font-semibold ml-1">{showBalance ? formatBRL(metrics?.total_locked_cents || 0) : "••••"}</span>
            </span>
          </div>
        </div>

        {/* Card: Total em Custódia + Saques Pendentes */}
        <div className="relative overflow-hidden rounded-2xl border border-slate-700/50 bg-gradient-to-br from-slate-900/80 via-[#0b1324] to-[#070b14] p-5 shadow-lg">
          <div className="flex items-start justify-between relative z-10">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Wallet className="h-3.5 w-3.5" />
                Total em Custódia
              </p>
              <p className="mt-2 text-3xl font-black text-white font-mono tracking-tight">
                {showBalance ? formatBRL(totalInVaultCents) : "R$ ••••"}
              </p>
              <p className="mt-1.5 text-[10px] text-slate-400">Lucro + saldo dos clientes juntos</p>
            </div>
            <button
              type="button"
              onClick={toggleShowBalance}
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
              title={showBalance ? "Ocultar valores" : "Mostrar valores"}
            >
              {showBalance ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
            </button>
          </div>
          <div className="mt-4 pt-3 border-t border-slate-700/50 grid grid-cols-2 gap-2 text-[11px]">
            <div>
              <p className="text-slate-500">A Pagar (PIX)</p>
              <p className="font-bold text-rose-400">{showBalance ? formatBRL(metrics?.pending_net_cents || 0) : "••••"}</p>
            </div>
            <div>
              <p className="text-slate-500">Já Pago (Total)</p>
              <p className="font-bold text-purple-300">{showBalance ? formatBRL(metrics?.total_withdrawn_cents || 0) : "••••"}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Linha 2: KPIs + Alertas de Saques */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* KPIs de Faturamento */}
        <div className="lg:col-span-8 grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="rounded-xl border border-slate-800 bg-[#0a0f1d] p-3.5 space-y-0.5">
            <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Faturamento Total</p>
            <p className="text-sm font-extrabold text-blue-400">{showBalance ? formatBRL(metrics?.total_earned_cents || 0) : "••••"}</p>
            <p className="text-[10px] text-slate-600">Volume bruto de vendas</p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-[#0a0f1d] p-3.5 space-y-0.5">
            <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Lojas Cadastradas</p>
            <p className="text-sm font-extrabold text-white">{wallets.length}</p>
            <p className="text-[10px] text-slate-600">Com carteira ativa</p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-[#0a0f1d] p-3.5 space-y-0.5">
            <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Saques Pendentes</p>
            <p className="text-sm font-extrabold text-amber-400">{pendingCount}</p>
            <p className="text-[10px] text-slate-600">Aguardando PIX</p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-[#0a0f1d] p-3.5 space-y-0.5">
            <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Taxa da Plataforma</p>
            <p className="text-sm font-extrabold text-emerald-400">{formatBRL(splitFixedFeeCents)} + {splitPercentFee}%</p>
            <p className="text-[10px] text-slate-600">Retida por venda (Split)</p>
          </div>
          <div
            onClick={() => setRulesModalOpen(true)}
            className="rounded-xl border border-pink-500/30 bg-pink-950/20 p-3.5 space-y-0.5 cursor-pointer hover:border-pink-500/60 hover:bg-pink-950/30 transition-all group"
            title="Clique para editar as regras de saque"
          >
            <div className="flex items-center justify-between">
              <p className="text-[10px] uppercase tracking-wider text-pink-300 font-semibold">Regras de Saque</p>
              <Settings2 className="h-3 w-3 text-pink-400 group-hover:rotate-45 transition-transform" />
            </div>
            <p className="text-sm font-extrabold text-white">Mín: {formatBRL(minWithdrawalCents)}</p>
            <p className="text-[10px] text-pink-200/80">1 Free/sem • Extra {formatBRL(withdrawalFeeCents)}</p>
          </div>
        </div>

        {/* Alerta de saques pendentes */}
        <div className="lg:col-span-4 flex">
          <div className={`flex-1 rounded-xl border p-4 flex flex-col justify-between ${
            pendingCount > 0
              ? "border-amber-500/30 bg-amber-950/20"
              : "border-emerald-500/20 bg-emerald-950/10"
          }`}>
            <div className="flex items-start gap-3">
              {pendingCount > 0 ? (
                <Clock className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" />
              )}
              <div className="text-xs">
                <p className={`font-bold ${pendingCount > 0 ? "text-amber-300" : "text-emerald-300"}`}>
                  {pendingCount > 0 ? `${pendingCount} saque(s) aguardando aprovação` : "Nenhum saque pendente"}
                </p>
                <p className="text-slate-400 mt-0.5">Total líquido a transferir: <span className="text-white font-semibold">{showBalance ? formatBRL(metrics?.pending_net_cents || 0) : "••••"}</span></p>
              </div>
            </div>
            {pendingCount > 0 && (
              <div className="mt-3 flex flex-col sm:flex-row gap-2">
                <Button
                  size="sm"
                  disabled={processingAction}
                  onClick={async () => {
                    setProcessingAction(true);
                    try {
                      const res = await supabase.functions.invoke("manage-wallet", {
                        body: { action: "admin_retry_pending_withdrawals", force: true },
                      });
                      if (res.error) throw res.error;
                      const results = res.data?.results || [];
                      const paid = results.filter((r: any) => r.status === "completed").length;
                      const inProcessing = results.filter((r: any) => r.status === "processing").length;
                      const rejected = results.filter((r: any) => r.status === "rejected").length;
                      const stillPending = results.filter((r: any) => r.status === "pending").length;
                      toast({
                        title: paid > 0 ? `${paid} saque(s) pago(s) automaticamente! ✅` : "Conciliação e reprocessamento concluídos",
                        description: `Pagos: ${paid} • Processando PIX: ${inProcessing} • Rejeitados/Estornados: ${rejected} • Pendentes: ${stillPending}`,
                        variant: paid === 0 && stillPending > 0 ? "destructive" : "default",
                      });
                      await loadData(true);
                    } catch (e: any) {
                      toast({
                        title: "Erro ao reprocessar saques",
                        description: e?.message || "Falha ao chamar gateway",
                        variant: "destructive",
                      });
                    } finally {
                      setProcessingAction(false);
                    }
                  }}
                  className="flex-1 bg-emerald-500 hover:bg-emerald-600 text-black font-bold text-xs flex items-center justify-center gap-1.5 shadow-md shadow-emerald-500/20"
                >
                  <Zap className="h-4 w-4" />
                  Pagar / Conciliar Agora
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    setActiveTab("withdrawals");
                    const hasPending = withdrawals.some((w) => w.status === "pending");
                    setWithdrawalStatusFilter(hasPending ? "pending" : "processing");
                    const firstTarget =
                      withdrawals.find((w) => w.status === "pending") ||
                      withdrawals.find((w) => w.status === "processing");
                    if (firstTarget) {
                      handleOpenWithdrawalDetails(firstTarget, "info");
                    }
                  }}
                  className="flex-1 bg-amber-500 hover:bg-amber-600 text-black font-bold text-xs flex items-center justify-center gap-1.5 shadow-md shadow-amber-500/20"
                >
                  <Eye className="h-4 w-4" />
                  Revisar ({pendingCount})
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ─── 3. Distribuição de Fundos + Detalhamento de Lucro ─── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Card: Distribuição de Fundos */}
        <Card className="lg:col-span-6 border-slate-800/80 bg-[#0a0f1d] shadow-lg">
          <CardHeader className="pb-3 border-b border-slate-800/60">
            <CardTitle className="text-base font-bold text-white flex items-center gap-2">
              Distribuição de Fundos em Caixa
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-6">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-6 items-center">
              {/* Gráfico Donut SVG Circular */}
              <div className="sm:col-span-5 flex justify-center">
                <div className="relative w-36 h-36 flex items-center justify-center">
                  <svg className="w-full h-full transform -rotate-90" viewBox="0 0 100 100">
                    <circle
                      cx="50"
                      cy="50"
                      r="40"
                      className="text-slate-800/60 stroke-current"
                      strokeWidth="10"
                      fill="transparent"
                    />
                    {/* Fatias */}
                    <circle
                      cx="50"
                      cy="50"
                      r="40"
                      className="text-emerald-500 stroke-current"
                      strokeWidth="10"
                      strokeDasharray="251.2"
                      strokeDashoffset={251.2 - (251.2 * distributionPercentages.clientBalancePct) / 100}
                      strokeLinecap="round"
                      fill="transparent"
                    />
                  </svg>
                  <div className="absolute flex flex-col items-center justify-center text-center">
                    <span className="text-[10px] font-medium text-slate-400 uppercase tracking-wider">Total</span>
                    <span className="text-xs sm:text-sm font-extrabold text-white">
                      {showBalance ? formatBRL(totalInVaultCents) : "••••"}
                    </span>
                  </div>
                </div>
              </div>

              {/* Lista com porcentagens e valores */}
              <div className="sm:col-span-7 space-y-3.5">
                {/* Saldo Livre dos Clientes */}
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
                    <span className="font-medium text-slate-200">Saldo Livre (Lojas)</span>
                  </div>
                  <div className="text-right">
                    <span className="font-semibold text-white block">
                      {showBalance ? formatBRL(metrics?.total_balance_cents || 0) : "••••"}
                    </span>
                    <span className="text-[10px] text-slate-400">{distributionPercentages.clientBalancePct}%</span>
                  </div>
                </div>

                {/* A Pagar (Saques Pendentes) */}
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
                    <span className="font-medium text-slate-200">A Pagar (Saques)</span>
                  </div>
                  <div className="text-right">
                    <span className="font-semibold text-amber-400 block">
                      {showBalance ? formatBRL(metrics?.pending_net_cents || 0) : "••••"}
                    </span>
                    <span className="text-[10px] text-slate-400">{distributionPercentages.pendingPct}%</span>
                  </div>
                </div>

                {/* Lucro Retido da Plataforma (2%) */}
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-purple-400" />
                    <span className="font-medium text-slate-200">
                      Lucro Retido ({formatBRL(splitFixedFeeCents)} + {splitPercentFee}%)
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="font-semibold text-purple-300 block">
                      {showBalance ? formatBRL(metrics?.total_fees_collected_cents || 0) : "••••"}
                    </span>
                    <span className="text-[10px] text-slate-400">{distributionPercentages.feesPct}%</span>
                  </div>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Card: Detalhamento de Lucro Admin */}
        <Card className="lg:col-span-6 border-emerald-500/20 bg-[#0a0f1d] shadow-lg">
          <CardHeader className="pb-3 border-b border-slate-800/60 flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-base font-bold text-white flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-emerald-400" />
              Detalhamento do Lucro da Plataforma
            </CardTitle>
            <Button
              type="button"
              size="sm"
              onClick={openOwnerWithdrawModal}
              className="h-8 text-xs gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold"
            >
              <ArrowUpRight className="h-3.5 w-3.5" />
              Sacar Lucro
            </Button>
          </CardHeader>
          <CardContent className="pt-5 space-y-3">
            {/* Lucro atual confirmado */}
            <div className="rounded-xl border border-emerald-500/20 bg-emerald-950/20 p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-[10px] uppercase text-emerald-400/70 font-semibold tracking-wider">Lucro Líquido Disponível (Pode Sacar Sem Taxa)</p>
                  <p className="text-2xl font-black text-emerald-400 font-mono mt-1">
                    {showBalance ? formatBRL(platformProfitCents) : "R$ ••••"}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    Taxas brutas: {formatBRL(metrics?.total_fees_collected_cents || 0)} • Custo Gateway: -{formatBRL(gatewayWithdrawalCostCents)} • Já sacado: -{formatBRL(ownerWithdrawnCents + ownerProcessingCents)}
                  </p>
                </div>
                <Coins className="h-8 w-8 text-emerald-400/40" />
              </div>
            </div>

            {/* Projeção futura */}
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-slate-800 bg-[#070b14] p-3.5 space-y-1">
                <p className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold">Projeção (Próximos saques)</p>
                <p className="text-sm font-extrabold text-emerald-300">
                  {showBalance ? formatBRL(projectedFutureFeesCents) : "••••"}
                </p>
                <p className="text-[10px] text-slate-500">2% plataforma sobre saldos livres</p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-[#070b14] p-3.5 space-y-1">
                <p className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold">Total Faturado (Vendas)</p>
                <p className="text-sm font-extrabold text-blue-400">
                  {showBalance ? formatBRL(metrics?.total_earned_cents || 0) : "••••"}
                </p>
                <p className="text-[10px] text-slate-500">Volume bruto de lojistas</p>
              </div>
            </div>

            {/* Resumo de saques & Custo de Gateway */}
            <div className="rounded-xl border border-slate-800 bg-[#070b14] p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <p className="text-slate-400">Saques de clientes liquidados (PIX enviados):</p>
                <p className="font-extrabold text-purple-300">{showBalance ? formatBRL(metrics?.total_withdrawn_cents || 0) : "••••"} ({completedWithdrawalsCount} PIX)</p>
              </div>
              <div className="flex items-center justify-between border-t border-slate-800/80 pt-1.5">
                <p className="text-slate-400">Custo Gateway MisticPay (-R$ 0,50/saque cliente):</p>
                <p className="font-extrabold text-rose-400">{showBalance ? `-${formatBRL(gatewayWithdrawalCostCents)}` : "••••"}</p>
              </div>
              <div className="flex items-center justify-between border-t border-slate-800/80 pt-1.5">
                <p className="text-slate-400">Lucro já sacado pela Dona (Taxa R$ 0,00):</p>
                <p className="font-extrabold text-amber-300">
                  {showBalance ? `-${formatBRL(ownerWithdrawnCents + ownerProcessingCents)}` : "••••"} ({ownerWithdrawals.filter((w) => w.status !== "failed").length} saque{ownerWithdrawals.filter((w) => w.status !== "failed").length !== 1 ? "s" : ""})
                </p>
              </div>
              <div className="flex items-center justify-between border-t border-slate-800/80 pt-1.5">
                <p className="font-bold text-slate-200">Lucro Disponível Agora (Teórico Split):</p>
                <p className="font-black text-emerald-400 text-sm">{showBalance ? formatBRL(platformProfitCents) : "••••"}</p>
              </div>
              {realCashSurplusCents !== null && (
                <div className="flex items-center justify-between border-t border-slate-800/80 pt-1.5">
                  <p className="text-slate-300">
                    Sobras reais MisticPay (Total{" "}
                    {showBalance ? formatBRL(misticTotalBalanceCents ?? misticBalanceCents ?? 0) : "••••"} − Clientes):
                  </p>
                  <p className={cn("font-black text-sm font-mono", realCashSurplusCents >= 0 ? "text-purple-300" : "text-rose-400")}>
                    {showBalance ? formatBRL(realCashSurplusCents) : "••••"}
                  </p>
                </div>
              )}
              <p className="text-[10px] text-slate-500 pt-1 leading-relaxed">
                Obs.: A diferença entre o lucro teórico e a sobra real na MisticPay ocorre pelas taxas cobradas pela própria MisticPay na entrada do PIX (Cash-In) e saldos retidos em recebíveis.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* ─── 4. Tabs: Solicitações de Saque (A Pagar) vs Carteiras das Lojas ─── */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList className="bg-slate-900/60 p-1 border border-slate-800/80 flex flex-wrap h-auto gap-1 w-full justify-start">
          <TabsTrigger value="withdrawals" className="gap-2 relative data-[state=active]:bg-[#0a0f1d] text-xs">
            <Clock className="h-4 w-4 text-amber-400" />
            Solicitações Pendentes (A Pagar)
            {pendingCount > 0 && (
              <Badge className="ml-1 px-1.5 py-0 text-[10px] bg-amber-500 text-black font-bold animate-pulse">
                {pendingCount}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="approved_withdrawals" className="gap-2 relative data-[state=active]:bg-[#0a0f1d] text-xs">
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            Saques Aprovados (Comprovantes)
            {approvedWithdrawals.length > 0 && (
              <Badge className="ml-1 px-1.5 py-0 text-[10px] bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold">
                {approvedWithdrawals.length}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="owner_withdrawals" className="gap-2 relative data-[state=active]:bg-[#0a0f1d] text-xs">
            <Coins className="h-4 w-4 text-emerald-400" />
            Saques da Dona (Lucro)
            {ownerWithdrawals.length > 0 && (
              <Badge className="ml-1 px-1.5 py-0 text-[10px] bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold">
                {ownerWithdrawals.length}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="wallets" className="gap-2 data-[state=active]:bg-[#0a0f1d] text-xs">
            <Building className="h-4 w-4" />
            Carteiras dos Clientes ({wallets.length})
          </TabsTrigger>
          <TabsTrigger value="audit" className="gap-2 data-[state=active]:bg-[#0a0f1d] text-xs">
            <Receipt className="h-4 w-4 text-emerald-400" />
            Entradas de Vendas (Auditoria) ({filteredAuditSales.length})
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Solicitações de Saque (A Pagar) */}
        <TabsContent value="withdrawals" className="space-y-4">
          <Card className="border-slate-800/80 bg-[#0a0f1d] shadow-lg">
            <CardHeader className="border-b border-slate-800/60 pb-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <CardTitle className="text-lg font-bold flex items-center gap-2 text-white">
                    <Clock className="h-5 w-5 text-amber-400" />
                    Gerenciamento & Aprovação de Saques (A Pagar)
                  </CardTitle>
                  <CardDescription className="text-slate-400 text-xs">
                    Analise os saques solicitados pelos clientes, copie a chave PIX, faça a transferência e confirme.
                  </CardDescription>
                </div>

                <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2.5 w-full md:w-auto">
                  <div className="relative w-full sm:w-auto sm:min-w-[220px]">
                    <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-500" />
                    <Input
                      placeholder="Buscar por loja ou chave PIX..."
                      value={searchWithdrawals}
                      onChange={(e) => setSearchWithdrawals(e.target.value)}
                      className="pl-8 h-9 text-xs border-slate-800 bg-[#070b14] text-slate-200"
                    />
                  </div>

                  <Select value={withdrawalStatusFilter} onValueChange={setWithdrawalStatusFilter}>
                    <SelectTrigger className="h-9 w-[150px] text-xs border-slate-800 bg-[#070b14] text-slate-200">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="border-slate-800 bg-[#0a0f1d] text-slate-200">
                      <SelectItem value="pending">Apenas Pendentes</SelectItem>
                      <SelectItem value="processing">Processando (Gateway)</SelectItem>
                      <SelectItem value="completed">Concluídos</SelectItem>
                      <SelectItem value="rejected">Rejeitados</SelectItem>
                      <SelectItem value="all">Todos os Saques</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </CardHeader>

            <CardContent className="p-0">
              {loading ? (
                <div className="p-12 text-center text-slate-400">
                  <RefreshCw className="h-8 w-8 animate-spin mx-auto mb-3 text-pink-500 opacity-60" />
                  <p className="text-sm">Carregando solicitações de saque...</p>
                </div>
              ) : filteredWithdrawals.length === 0 ? (
                <div className="p-12 text-center text-slate-400">
                  <CheckCircle2 className="h-12 w-12 mx-auto mb-3 opacity-20 text-emerald-400" />
                  <p className="text-base font-semibold text-white">Nenhuma solicitação encontrada</p>
                  <p className="text-xs text-slate-400 mt-1">
                    {withdrawalStatusFilter === "pending"
                      ? "Não há saques pendentes de aprovação no momento."
                      : "Nenhum registro corresponde aos filtros selecionados."}
                  </p>
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#070b14]/80 text-[11px] font-semibold uppercase tracking-wider text-slate-400 border-b border-slate-800/60">
                      <tr>
                        <th className="py-2.5 px-2.5">Loja / Solicitante</th>
                        <th className="py-2.5 px-2.5">Origem / Venda</th>
                        <th className="py-2.5 px-2.5">Data</th>
                        <th className="py-2.5 px-2.5">Chave PIX</th>
                        <th className="py-2.5 px-2.5 text-right">Bruto</th>
                        <th className="py-2.5 px-2.5 text-right">Taxa</th>
                        <th className="py-2.5 px-2.5 text-right">Líquido</th>
                        <th className="py-2.5 px-2.5 text-center">Status</th>
                        <th className="py-2.5 px-2.5 text-right">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/40">
                      {displayedWithdrawals.map((w) => {
                        const isPending = w.status === "pending";

                        return (
                          <tr key={w.id} className="hover:bg-slate-900/40 transition-colors">
                            {/* Loja */}
                            <td className="py-2.5 px-2.5 max-w-[165px]">
                              <div className="font-semibold text-xs text-white truncate" title={w.tenants?.name || "Loja"}>
                                {w.tenants?.name || "Loja"}
                              </div>
                              {w.recipient_name && (
                                <div className="text-[11px] text-emerald-400 font-medium mt-0.5 truncate" title={w.recipient_name}>
                                  Dest.: {w.recipient_name}
                                </div>
                              )}
                              <div className="text-[10px] text-slate-500 font-mono">
                                ID: {w.tenant_id.slice(0, 8)}...
                              </div>
                              {typeof w.wallet_balance_cents === "number" && (
                                <div className="text-[10px] text-slate-400 mt-0.5">
                                  Saldo: <span className="text-emerald-400 font-semibold">{formatBRL(w.wallet_balance_cents)}</span>
                                </div>
                              )}
                            </td>

                            {/* Origem / Venda Auditada */}
                            <td className="py-2.5 px-2.5 max-w-[175px]">
                              {w.source_order ? (
                                <div className="space-y-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-bold text-xs text-white truncate max-w-[110px]" title={w.source_order.product_name}>
                                      {w.source_order.product_name}
                                    </span>
                                    <Badge className="bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px] px-1.5 py-0 font-mono">
                                      #{w.source_order.order_number || w.source_order.id.slice(0, 6)}
                                    </Badge>
                                  </div>
                                  <div className="text-[10px] text-slate-400 flex items-center gap-1 flex-wrap">
                                    {w.source_order.discord_username && (
                                      <span className="text-blue-300 font-mono bg-blue-500/10 px-1 py-0.2 rounded truncate max-w-[85px]">
                                        @{w.source_order.discord_username}
                                      </span>
                                    )}
                                    <span className="text-slate-500">•</span>
                                    <span className="text-emerald-400 font-semibold">
                                      +{formatBRL(w.source_order.total_cents)}
                                    </span>
                                  </div>
                                </div>
                              ) : (
                                <div className="text-[11px] text-slate-500 italic">
                                  Saldo consolidado
                                </div>
                              )}
                            </td>

                            {/* Data */}
                            <td className="py-2.5 px-2.5 text-xs text-slate-400 whitespace-nowrap">
                              {format(new Date(w.created_at), "dd/MM/yyyy HH:mm", { locale: ptBR })}
                            </td>

                            {/* Chave PIX */}
                            <td className="py-2.5 px-2.5">
                              <div className="flex items-center gap-1">
                                <span
                                  className="font-mono text-[11px] font-semibold text-white bg-slate-900/80 px-1.5 py-0.5 rounded border border-slate-800 max-w-[130px] xl:max-w-[160px] truncate block"
                                  title={w.pix_key || ""}
                                >
                                  {w.pix_key}
                                </span>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => handleCopyPixKey(w.pix_key || "", w.id)}
                                  className="h-6 w-6 text-slate-400 hover:text-white shrink-0"
                                  title="Copiar Chave PIX"
                                >
                                  {copiedKeyId === w.id ? (
                                    <Check className="h-3 w-3 text-emerald-400" />
                                  ) : (
                                    <Copy className="h-3 w-3" />
                                  )}
                                </Button>
                              </div>
                              {w.pix_key_type && (
                                <div className="text-[10px] uppercase text-slate-500 mt-0.5">
                                  Tipo: {w.pix_key_type}
                                </div>
                              )}
                            </td>

                            {/* Bruto */}
                            <td className="py-2.5 px-2.5 text-right text-xs font-medium text-slate-300 whitespace-nowrap">
                              {formatBRL(w.amount_cents)}
                            </td>

                            {/* Taxa 2% Lucro */}
                            <td className="py-2.5 px-2.5 text-right text-xs text-emerald-400 font-semibold whitespace-nowrap">
                              +{formatBRL(w.fee_cents)}
                            </td>

                            {/* Líquido a Pagar */}
                            <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                              <span className="text-xs font-extrabold text-amber-400 bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 rounded">
                                {formatBRL(w.net_amount_cents || w.amount_cents - w.fee_cents)}
                              </span>
                            </td>

                            {/* Status */}
                            <td className="py-2.5 px-2.5 text-center">
                              {w.status === "pending" && (
                                <div className="flex flex-col items-center gap-1">
                                  <Badge className="bg-amber-500/15 text-amber-400 border border-amber-500/30 text-[11px] gap-1 whitespace-nowrap">
                                    <Clock className="h-3 w-3" /> Aguardando
                                  </Badge>
                                  {w.last_error && (
                                    <span
                                      className="text-[10px] text-rose-400/90 max-w-[150px] truncate block"
                                      title={w.last_error}
                                    >
                                      {w.last_error}
                                    </span>
                                  )}
                                </div>
                              )}
                              {w.status === "processing" && (
                                <Badge className="bg-blue-500/15 text-blue-300 border border-blue-500/30 text-[11px] gap-1 whitespace-nowrap">
                                  <RefreshCw className="h-3 w-3 animate-spin" /> Processando PIX
                                </Badge>
                              )}
                              {w.status === "completed" && (
                                <Badge className="bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-[11px] whitespace-nowrap">
                                  Concluído
                                </Badge>
                              )}
                              {w.status === "rejected" && (
                                <Badge className="bg-rose-500/15 text-rose-400 border border-rose-500/30 text-[11px] whitespace-nowrap">
                                  Rejeitado
                                </Badge>
                              )}
                            </td>

                            {/* Ações */}
                            <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                              {isPending ? (
                                <div className="flex items-center justify-end gap-1">
                                  <Button
                                    size="sm"
                                    onClick={() => handleOpenWithdrawalDetails(w, "info")}
                                    className="h-7 gap-1 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white text-[11px] font-semibold px-2.5 shadow-md shadow-emerald-950/40"
                                  >
                                    <Eye className="h-3 w-3" />
                                    Revisar
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => {
                                      setSelectedTx(w);
                                      setRejectModalOpen(true);
                                    }}
                                    className="h-7 gap-1 border-rose-500/30 text-rose-400 hover:bg-rose-500/10 text-[11px] px-2"
                                  >
                                    <XCircle className="h-3 w-3" />
                                    Rejeitar
                                  </Button>
                                </div>
                              ) : (
                                <div className="flex items-center justify-end gap-1">
                                  {w.status === "processing" && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => handleOpenWithdrawalDetails(w, "info")}
                                      className="h-7 gap-1 border-blue-500/30 bg-blue-950/30 text-blue-300 hover:bg-blue-950/60 text-[11px] px-2"
                                      title="Ver detalhes e conciliar status na MisticPay"
                                    >
                                      <Eye className="h-3 w-3" />
                                      Conciliar
                                    </Button>
                                  )}
                                  {w.status === "completed" && (
                                    <>
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => handleOpenReceiptModal(w)}
                                        className="h-7 text-[11px] gap-1 border-slate-700 bg-slate-800/60 text-slate-200 hover:bg-slate-700 hover:text-white px-2"
                                        title="Ver Comprovante Oficial"
                                      >
                                        <Receipt className="h-3 w-3 text-emerald-400" />
                                        Ver
                                      </Button>
                                      <Button
                                        size="sm"
                                        onClick={() => handleDownloadReceiptPDF(w)}
                                        className="h-7 text-[11px] gap-1 bg-emerald-600 hover:bg-emerald-700 text-white px-2 shadow-sm"
                                        title="Baixar Comprovante em PDF"
                                      >
                                        <Download className="h-3 w-3" />
                                        PDF
                                      </Button>
                                    </>
                                  )}
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => handleOpenWithdrawalDetails(w, "info")}
                                    className="h-7 text-[11px] gap-1 text-slate-300 hover:text-white hover:bg-slate-800/60 px-2"
                                  >
                                    <FileText className="h-3 w-3 text-blue-400" />
                                    Detalhes
                                  </Button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Paginação progressiva de Saques */}
                {filteredWithdrawals.length > 0 && (
                  <div className="p-3 border-t border-slate-800/60 bg-[#070b14]/50 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-400">
                    <div>
                      {searchWithdrawals.trim() ? (
                        <span>
                          Encontrados <strong className="text-white">{filteredWithdrawals.length}</strong> saques para &quot;{searchWithdrawals}&quot;
                        </span>
                      ) : (
                        <span>
                          Mostrando <strong className="text-white">{Math.min(withdrawalsVisibleCount, filteredWithdrawals.length)}</strong> de <strong className="text-white">{filteredWithdrawals.length}</strong> saques
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {filteredWithdrawals.length > withdrawalsVisibleCount && !searchWithdrawals.trim() && (
                        <>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setWithdrawalsVisibleCount((prev) => prev + 20)}
                            className="h-7 text-xs border-slate-700 bg-slate-900/80 text-slate-200 hover:bg-slate-800 hover:text-white"
                          >
                            Carregar mais (+20)
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setWithdrawalsVisibleCount(filteredWithdrawals.length)}
                            className="h-7 text-xs border-emerald-500/30 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20"
                          >
                            Ver todos ({filteredWithdrawals.length})
                          </Button>
                        </>
                      )}
                      {withdrawalsVisibleCount > 10 && !searchWithdrawals.trim() && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setWithdrawalsVisibleCount(10)}
                          className="h-7 text-xs text-slate-400 hover:text-slate-200"
                        >
                          Mostrar apenas 10
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Tab 2: Saques Aprovados (Comprovantes & Auditoria) */}
        <TabsContent value="approved_withdrawals" className="space-y-4">
          {/* Métricas Rápidas dos Saques Aprovados */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Card className="border-slate-800/80 bg-[#0a0f1d] p-4 flex items-center justify-between shadow-md">
              <div className="space-y-1">
                <span className="text-[11px] text-slate-400 font-medium uppercase tracking-wider block">
                  Total de Saques Pagos
                </span>
                <span className="text-2xl font-black text-white font-mono">
                  {approvedSummaryMetrics.count}
                </span>
                <span className="text-[10px] text-emerald-400 block">Comprovantes disponíveis</span>
              </div>
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
                <CheckCircle2 className="h-6 w-6" />
              </div>
            </Card>

            <Card className="border-slate-800/80 bg-[#0a0f1d] p-4 flex items-center justify-between shadow-md">
              <div className="space-y-1">
                <span className="text-[11px] text-slate-400 font-medium uppercase tracking-wider block">
                  Total Transferido via PIX
                </span>
                <span className="text-2xl font-black text-emerald-400 font-mono">
                  {showBalance ? formatBRL(approvedSummaryMetrics.totalNetCents) : "R$ ••••"}
                </span>
                <span className="text-[10px] text-slate-500 block">Líquido recebido pelos clientes</span>
              </div>
              <div className="p-3 rounded-xl bg-purple-500/10 border border-purple-500/20 text-purple-400">
                <ArrowUpRight className="h-6 w-6" />
              </div>
            </Card>

            <Card className="border-slate-800/80 bg-[#0a0f1d] p-4 flex items-center justify-between shadow-md">
              <div className="space-y-1">
                <span className="text-[11px] text-slate-400 font-medium uppercase tracking-wider block">
                  Custo Gateway MisticPay
                </span>
                <span className="text-2xl font-black text-rose-400 font-mono">
                  {showBalance ? `-${formatBRL(gatewayWithdrawalCostCents)}` : "R$ ••••"}
                </span>
                <span className="text-[10px] text-slate-500 block">R$ 0,50 cobrado por saque pago</span>
              </div>
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-400">
                <Zap className="h-6 w-6" />
              </div>
            </Card>
          </div>

          <Card className="border-slate-800/80 bg-[#0a0f1d] shadow-lg">
            <CardHeader className="border-b border-slate-800/60 pb-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <CardTitle className="text-lg font-bold flex items-center gap-2 text-white">
                    <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                    Histórico de Saques Aprovados & Comprovantes
                  </CardTitle>
                  <CardDescription className="text-slate-400 text-xs">
                    Consulte todos os saques pagos via PIX, audite o status real na MisticPay e gere o comprovante oficial em PDF.
                  </CardDescription>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={auditingMisticPay}
                    onClick={handleAuditMisticPay}
                    className="h-9 text-xs gap-1.5 border-amber-500/40 bg-amber-950/20 text-amber-300 hover:bg-amber-950/40 hover:text-amber-200 font-semibold whitespace-nowrap"
                  >
                    <RefreshCw className={cn("h-3.5 w-3.5", auditingMisticPay && "animate-spin")} />
                    {auditingMisticPay ? "Auditando na MisticPay..." : "Auditar na MisticPay"}
                  </Button>

                  <div className="relative min-w-[260px]">
                    <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-500" />
                    <Input
                      placeholder="Buscar por loja, chave PIX ou ID..."
                      value={searchApprovedWithdrawals}
                      onChange={(e) => setSearchApprovedWithdrawals(e.target.value)}
                      className="pl-8 h-9 text-xs border-slate-800 bg-[#070b14] text-slate-200"
                    />
                  </div>
                </div>
              </div>

              {misticAuditResult && (
                <div className="mt-4 rounded-xl border border-slate-800 bg-[#070b14] p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-bold text-white flex items-center gap-1.5">
                        <ShieldAlert className="h-4 w-4 text-amber-400" />
                        Auditoria MisticPay ({misticAuditResult.summary.total_checked} saques verificados):
                      </span>
                      <Badge className="bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[11px]">
                        {misticAuditResult.summary.confirmed_paid} Pagos (COMPLETO)
                      </Badge>
                      <Badge className={cn(
                        "border text-[11px]",
                        misticAuditResult.summary.gateway_failed > 0
                          ? "bg-rose-500/20 text-rose-300 border-rose-500/40"
                          : "bg-slate-800 text-slate-300 border-slate-700"
                      )}>
                        {misticAuditResult.summary.gateway_failed} Falhou na Gateway
                      </Badge>
                      <Badge className="bg-blue-500/15 text-blue-300 border border-blue-500/30 text-[11px]">
                        {misticAuditResult.summary.still_processing} Em Processamento
                      </Badge>
                      {misticAuditResult.summary.unknown > 0 && (
                        <Badge className="bg-slate-800 text-slate-400 border border-slate-700 text-[11px]">
                          {misticAuditResult.summary.unknown} Sem Resposta
                        </Badge>
                      )}
                      {misticAuditResult.summary.total_failed_net_cents > 0 && (
                        <span className="text-rose-300 font-semibold">
                          • Líquido p/ estorno: {formatBRL(misticAuditResult.summary.total_failed_net_cents)}
                        </span>
                      )}
                    </div>

                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setMisticAuditResult(null)}
                      className="h-7 px-2 text-xs text-slate-400 hover:text-white"
                    >
                      Fechar
                    </Button>
                  </div>

                  {misticAuditResult.items.filter((it) => it.audit_status !== "confirmed_paid").length === 0 ? (
                    <div className="text-xs text-emerald-300 bg-emerald-950/20 border border-emerald-500/20 rounded-lg px-3 py-2">
                      Nenhuma divergência encontrada: todos os saques verificados constam como pagos na MisticPay.
                    </div>
                  ) : (
                    <div className="overflow-x-auto rounded-lg border border-slate-800/80">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[#0a0f1d] text-[10px] uppercase text-slate-400 border-b border-slate-800">
                          <tr>
                            <th className="py-2 px-2.5">Loja</th>
                            <th className="py-2 px-2.5">Chave PIX</th>
                            <th className="py-2 px-2.5 text-right">Bruto / Líquido</th>
                            <th className="py-2 px-2.5">Status Banco vs MisticPay</th>
                            <th className="py-2 px-2.5 text-right">Ação Segura</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/60">
                          {misticAuditResult.items
                            .filter((it) => it.audit_status !== "confirmed_paid")
                            .map((it) => (
                              <tr key={it.id} className="hover:bg-slate-900/40">
                                <td className="py-2 px-2.5">
                                  <div className="font-semibold text-white">{it.tenant_name}</div>
                                  <div className="text-[10px] text-slate-500 font-mono">
                                    TX: {it.id.slice(0, 8)} • GW: {it.payment_id?.slice(0, 12)}...
                                  </div>
                                </td>
                                <td className="py-2 px-2.5 font-mono text-[11px] text-slate-300 max-w-[200px] truncate" title={it.pix_key || ""}>
                                  {it.pix_key || "—"}
                                </td>
                                <td className="py-2 px-2.5 text-right whitespace-nowrap">
                                  <div className="font-semibold text-white">{formatBRL(it.amount_cents)}</div>
                                  <div className="text-[10px] text-slate-400">
                                    Líq: {formatBRL(it.net_amount_cents || it.amount_cents - it.fee_cents)}
                                  </div>
                                </td>
                                <td className="py-2 px-2.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <Badge className="bg-slate-800 text-slate-300 border border-slate-700 text-[10px]">
                                      DB: {it.db_status}
                                    </Badge>
                                    <Badge
                                      className={cn(
                                        "text-[10px] border",
                                        it.audit_status === "gateway_failed"
                                          ? "bg-rose-500/20 text-rose-300 border-rose-500/40"
                                          : it.audit_status === "still_processing"
                                          ? "bg-blue-500/20 text-blue-300 border-blue-500/40"
                                          : "bg-slate-800 text-slate-400 border-slate-700"
                                      )}
                                    >
                                      MisticPay: {it.gateway_state || it.gateway_reason || "DESCONHECIDO"}
                                    </Badge>
                                  </div>
                                </td>
                                <td className="py-2 px-2.5 text-right whitespace-nowrap">
                                  {it.audit_status === "gateway_failed" ? (
                                    <Button
                                      type="button"
                                      size="sm"
                                      disabled={refundingAuditTxId === it.id}
                                      onClick={() => handleRefundFailedWithdrawal(it.id, it.gateway_state)}
                                      className="h-7 text-[11px] bg-rose-600 hover:bg-rose-700 text-white font-semibold px-2.5 gap-1"
                                    >
                                      <RefreshCw className={cn("h-3 w-3", refundingAuditTxId === it.id && "animate-spin")} />
                                      Estornar Saldo p/ Cliente
                                    </Button>
                                  ) : (
                                    <span className="text-[11px] text-slate-400">
                                      {it.audit_status === "still_processing" ? "Aguardando banco" : "Conferir manualmente"}
                                    </span>
                                  )}
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </CardHeader>

            <CardContent className="p-0">
              {loading ? (
                <div className="p-12 text-center text-slate-400">
                  <RefreshCw className="h-8 w-8 animate-spin mx-auto mb-3 text-emerald-500 opacity-60" />
                  <p className="text-sm">Carregando saques aprovados...</p>
                </div>
              ) : filteredApprovedWithdrawals.length === 0 ? (
                <div className="p-12 text-center text-slate-400">
                  <Receipt className="h-12 w-12 mx-auto mb-3 opacity-20 text-emerald-400" />
                  <p className="text-base font-semibold text-white">Nenhum saque aprovado encontrado</p>
                  <p className="text-xs text-slate-400 mt-1">
                    {searchApprovedWithdrawals.trim()
                      ? "Nenhum saque corresponde ao termo buscado."
                      : "Assim que um saque for aprovado e pago via PIX, o comprovante oficial aparecerá aqui."}
                  </p>
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#070b14]/80 text-[11px] font-semibold uppercase tracking-wider text-slate-400 border-b border-slate-800/60">
                        <tr>
                          <th className="py-2.5 px-2.5">Data</th>
                          <th className="py-2.5 px-2.5">Loja / Favorecido</th>
                          <th className="py-2.5 px-2.5">Chave PIX</th>
                          <th className="py-2.5 px-2.5 text-right">Bruto</th>
                          <th className="py-2.5 px-2.5 text-right">Taxa</th>
                          <th className="py-2.5 px-2.5 text-right">Líquido</th>
                          <th className="py-2.5 px-2.5">ID Gateway</th>
                          <th className="py-2.5 px-2.5 text-center">Status</th>
                          <th className="py-2.5 px-2.5 text-right">Ações</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/40">
                        {displayedApprovedWithdrawals.map((w) => {
                          const netCents = w.net_amount_cents && w.net_amount_cents > 0 ? w.net_amount_cents : w.amount_cents;

                          return (
                            <tr key={w.id} className="hover:bg-slate-900/40 transition-colors">
                              {/* Data Efetivação */}
                              <td className="py-2.5 px-2.5 text-xs text-slate-300 whitespace-nowrap">
                                <div className="font-semibold text-slate-200">
                                  {w.completed_at
                                    ? format(new Date(w.completed_at), "dd/MM/yyyy HH:mm", { locale: ptBR })
                                    : format(new Date(w.created_at), "dd/MM/yyyy HH:mm", { locale: ptBR })}
                                </div>
                                <div className="text-[10px] text-slate-500 font-mono">
                                  ID: {w.id.slice(0, 8)}...
                                </div>
                              </td>

                              {/* Loja / Favorecido */}
                              <td className="py-2.5 px-2.5 max-w-[160px] xl:max-w-[190px]">
                                <div className="font-semibold text-xs text-white truncate" title={w.tenants?.name || "Loja"}>
                                  {w.tenants?.name || "Loja"}
                                </div>
                                {w.recipient_name && (
                                  <div className="text-[11px] text-emerald-400 font-medium mt-0.5 truncate" title={`${w.recipient_name}${w.recipient_bank ? ` • ${w.recipient_bank}` : ""}`}>
                                    Dest.: {w.recipient_name}
                                    {w.recipient_bank ? ` • ${w.recipient_bank}` : ""}
                                  </div>
                                )}
                                <div className="text-[10px] text-slate-500 font-mono">
                                  ID: {w.tenant_id.slice(0, 8)}...
                                </div>
                              </td>

                              {/* Chave PIX */}
                              <td className="py-2.5 px-2.5">
                                <div className="flex items-center gap-1">
                                  <span
                                    className="font-mono text-[11px] font-semibold text-white bg-slate-900/80 px-1.5 py-0.5 rounded border border-slate-800 max-w-[130px] xl:max-w-[165px] truncate block"
                                    title={w.pix_key || "Não informada"}
                                  >
                                    {w.pix_key || "Não informada"}
                                  </span>
                                  {w.pix_key && (
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      onClick={() => handleCopyPixKey(w.pix_key || "", w.id)}
                                      className="h-6 w-6 text-slate-400 hover:text-white shrink-0"
                                      title="Copiar Chave PIX"
                                    >
                                      {copiedKeyId === w.id ? (
                                        <Check className="h-3 w-3 text-emerald-400" />
                                      ) : (
                                        <Copy className="h-3 w-3" />
                                      )}
                                    </Button>
                                  )}
                                </div>
                                {w.pix_key_type && (
                                  <div className="text-[10px] uppercase text-slate-500 mt-0.5">
                                    Tipo: {w.pix_key_type}
                                  </div>
                                )}
                              </td>

                              {/* Bruto */}
                              <td className="py-2.5 px-2.5 text-right text-xs font-medium text-slate-300 whitespace-nowrap">
                                {formatBRL(w.amount_cents)}
                              </td>

                              {/* Taxa */}
                              <td className="py-2.5 px-2.5 text-right text-xs text-slate-400 whitespace-nowrap">
                                {w.fee_cents > 0 ? (
                                  <span className="text-amber-400 font-semibold">+{formatBRL(w.fee_cents)}</span>
                                ) : (
                                  <span className="text-slate-500">Isento</span>
                                )}
                              </td>

                              {/* Líquido Pago */}
                              <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                                <span className="text-xs font-black text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-md inline-flex items-center gap-1 justify-end font-mono">
                                  <ArrowUpRight className="h-3 w-3 text-emerald-400" />
                                  {formatBRL(netCents)}
                                </span>
                              </td>

                              {/* ID PIX / Gateway */}
                              <td className="py-2.5 px-2.5">
                                {w.payment_id ? (
                                  <div className="flex items-center gap-1">
                                    <span className="font-mono text-[11px] text-purple-300 max-w-[90px] xl:max-w-[120px] truncate" title={w.payment_id}>
                                      {w.payment_id}
                                    </span>
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      onClick={() => {
                                        navigator.clipboard.writeText(w.payment_id!);
                                        toast({ title: "ID do PIX copiado!", description: w.payment_id! });
                                      }}
                                      className="h-6 w-6 text-slate-400 hover:text-white shrink-0"
                                      title="Copiar ID PIX"
                                    >
                                      <Copy className="h-3 w-3" />
                                    </Button>
                                  </div>
                                ) : (
                                  <span className="text-[11px] text-slate-500 italic">Liquidado</span>
                                )}
                              </td>

                              {/* Status */}
                              <td className="py-2.5 px-2.5 text-center whitespace-nowrap">
                                <Badge className="bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-[11px] gap-1 px-2">
                                  <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                                  Liquidado
                                </Badge>
                              </td>

                              {/* Ações / Informações & Comprovante */}
                              <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                                <div className="flex items-center justify-end gap-1">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => handleOpenWithdrawalDetails(w, "info")}
                                    className="h-7 text-[11px] border-slate-700 bg-slate-900/80 hover:bg-slate-800 text-slate-300 gap-1 px-2 shadow-sm"
                                    title="Ver Informações e Auditoria"
                                  >
                                    <FileText className="h-3 w-3 text-blue-400" />
                                    Info
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => handleOpenReceiptModal(w)}
                                    className="h-7 text-[11px] border-slate-700 bg-slate-800/80 text-emerald-300 hover:bg-slate-700 hover:text-white gap-1 px-2"
                                    title="Visualizar Comprovante Oficial"
                                  >
                                    <Receipt className="h-3 w-3 text-emerald-400" />
                                    Ver
                                  </Button>
                                  <Button
                                    size="sm"
                                    onClick={() => handleDownloadReceiptPDF(w)}
                                    className="h-7 text-[11px] bg-emerald-600 hover:bg-emerald-700 text-white gap-1 px-2 shadow-sm"
                                    title="Baixar Comprovante em PDF"
                                  >
                                    <Download className="h-3 w-3" />
                                    PDF
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Paginação */}
                  {filteredApprovedWithdrawals.length > 20 && (
                    <div className="p-3 border-t border-slate-800/60 flex items-center justify-between text-xs text-slate-400">
                      <span>
                        Exibindo <strong>{displayedApprovedWithdrawals.length}</strong> de{" "}
                        <strong>{filteredApprovedWithdrawals.length}</strong> saques aprovados
                      </span>
                      <div className="flex items-center gap-2">
                        {displayedApprovedWithdrawals.length < filteredApprovedWithdrawals.length && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setApprovedVisibleCount((prev) => prev + 20)}
                            className="h-7 text-xs border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
                          >
                            Carregar mais 20
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Tab: Saques da Dona / Lucro da Plataforma (Taxa Zero) */}
        <TabsContent value="owner_withdrawals" className="space-y-4">
          <Card className="border-emerald-500/20 bg-[#0a0f1d] shadow-lg">
            <CardHeader className="border-b border-slate-800/60 pb-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <CardTitle className="text-lg font-bold flex items-center gap-2 text-white">
                    <Coins className="h-5 w-5 text-emerald-400" />
                    Saques do Lucro da Plataforma (Taxa Zero)
                  </CardTitle>
                  <CardDescription className="text-slate-400 text-xs">
                    Retire seu lucro acumulado direto da MisticPay Central sem cobrança de taxa e com desconto automático no lucro exibido.
                  </CardDescription>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={reconcilingOwnerWithdrawals}
                    onClick={handleReconcileOwnerWithdrawals}
                    className="h-9 text-xs gap-1.5 border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800"
                  >
                    <RefreshCw className={cn("h-3.5 w-3.5", reconcilingOwnerWithdrawals && "animate-spin")} />
                    {reconcilingOwnerWithdrawals ? "Sincronizando..." : "Sincronizar Status MisticPay"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={openOwnerWithdrawModal}
                    className="h-9 text-xs gap-1.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold"
                  >
                    <ArrowUpRight className="h-3.5 w-3.5" />
                    Novo Saque de Lucro
                  </Button>
                </div>
              </div>
            </CardHeader>

            <CardContent className="p-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl border border-slate-800 bg-[#070b14] p-3.5">
                  <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Lucro Líquido Acumulado</p>
                  <p className="text-lg font-black text-white font-mono mt-1">
                    {showBalance ? formatBRL(grossPlatformProfitCents) : "R$ ••••"}
                  </p>
                </div>
                <div className="rounded-xl border border-amber-500/20 bg-amber-950/10 p-3.5">
                  <p className="text-[10px] uppercase tracking-wider text-amber-400/80 font-semibold">Total Já Sacado (Dona)</p>
                  <p className="text-lg font-black text-amber-300 font-mono mt-1">
                    {showBalance ? formatBRL(ownerWithdrawnCents + ownerProcessingCents) : "R$ ••••"}
                  </p>
                </div>
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-3.5">
                  <p className="text-[10px] uppercase tracking-wider text-emerald-400 font-semibold">Disponível Para Saque (Taxa R$ 0,00)</p>
                  <p className="text-lg font-black text-emerald-400 font-mono mt-1">
                    {showBalance ? formatBRL(platformProfitCents) : "R$ ••••"}
                  </p>
                </div>
              </div>

              {ownerWithdrawals.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 p-10 text-center space-y-3">
                  <Coins className="h-10 w-10 text-emerald-400/40 mx-auto" />
                  <div>
                    <p className="text-sm font-semibold text-slate-200">Nenhum saque da dona realizado ainda</p>
                    <p className="text-xs text-slate-400 mt-1">
                      Clique em &ldquo;Novo Saque de Lucro&rdquo; para transferir seu saldo da MisticPay direto para seu PIX sem taxa.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {ownerWithdrawals.map((ow) => (
                    <div
                      key={ow.id}
                      className="rounded-xl border border-slate-800 bg-[#070b14] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-base font-black font-mono text-white">
                            {showBalance ? formatBRL(ow.amount_cents) : "R$ ••••"}
                          </span>
                          <Badge
                            variant="outline"
                            className={cn(
                              "text-[10px] font-bold",
                              ow.status === "completed"
                                ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                                : ow.status === "processing"
                                ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                                : "bg-rose-500/15 text-rose-300 border-rose-500/30"
                            )}
                          >
                            {ow.status === "completed" ? "Pago via PIX" : ow.status === "processing" ? "Processando MisticPay" : "Falhou (Estornado)"}
                          </Badge>
                          <Badge variant="outline" className="text-[10px] bg-emerald-500/10 text-emerald-400 border-emerald-500/20">
                            Taxa: R$ 0,00
                          </Badge>
                        </div>

                        <p className="text-xs text-slate-300 truncate">
                          Chave PIX ({String(ow.pix_key_type || "PIX").toUpperCase()}):{" "}
                          <span className="font-mono text-white">{ow.pix_key}</span>
                        </p>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
                          <span>{format(parseISO(ow.created_at), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}</span>
                          {ow.recipient_name && (
                            <span className="text-emerald-300 font-medium">Favorecido: {ow.recipient_name}</span>
                          )}
                          {ow.payment_id && (
                            <span className="font-mono text-slate-500">ID: {ow.payment_id}</span>
                          )}
                          {ow.end_to_end_id && (
                            <span className="font-mono text-slate-500">E2E: {ow.end_to_end_id}</span>
                          )}
                        </div>

                        {ow.last_error && ow.status === "failed" && (
                          <p className="text-[11px] text-rose-400 mt-1">{ow.last_error}</p>
                        )}
                      </div>

                      {ow.payment_id && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => handleCopyPixKey(ow.end_to_end_id || ow.payment_id || ow.id, `owner-${ow.id}`)}
                          className="h-8 text-xs border-slate-800 bg-slate-900 text-slate-300 hover:text-white shrink-0"
                        >
                          {copiedKeyId === `owner-${ow.id}` ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-400 mr-1" />
                              Copiado
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5 mr-1" />
                              Copiar ID
                            </>
                          )}
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Tab 3: Todas as Carteiras das Lojas */}
        <TabsContent value="wallets" className="space-y-4">
          <Card className="border-slate-800/80 bg-[#0a0f1d] shadow-lg">
            <CardHeader className="border-b border-slate-800/60 pb-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <CardTitle className="text-lg font-bold flex items-center gap-2 text-white">
                    <Building className="h-5 w-5 text-emerald-400" />
                    Detalhamento de Saldo por Loja
                  </CardTitle>
                  <CardDescription className="text-slate-400 text-xs">
                    Visão geral dos saldos disponíveis, bloqueados em saque e faturamento de cada loja cadastrada.
                  </CardDescription>
                </div>

                <div className="relative min-w-[240px]">
                  <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-500" />
                  <Input
                    placeholder="Buscar loja por nome ou ID..."
                    value={searchWallets}
                    onChange={(e) => setSearchWallets(e.target.value)}
                    className="pl-8 h-9 text-xs border-slate-800 bg-[#070b14] text-slate-200"
                  />
                </div>
              </div>
            </CardHeader>

            <CardContent className="p-0">
              {loading ? (
                <div className="p-12 text-center text-slate-400">
                  <RefreshCw className="h-8 w-8 animate-spin mx-auto mb-3 text-pink-500 opacity-60" />
                  <p className="text-sm">Carregando carteiras...</p>
                </div>
              ) : filteredWallets.length === 0 ? (
                <div className="p-12 text-center text-slate-400">
                  <Building className="h-12 w-12 mx-auto mb-3 opacity-20" />
                  <p className="text-base font-semibold text-white">Nenhuma carteira encontrada</p>
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-[#070b14]/80 text-xs font-semibold uppercase tracking-wider text-slate-400 border-b border-slate-800/60">
                        <tr>
                          <th className="py-3 px-4">Loja / Cliente</th>
                          <th className="py-3 px-4">Plano</th>
                          <th className="py-3 px-4 text-right">Saldo Disponível</th>
                          <th className="py-3 px-4 text-right">Em Saque (Bloqueado)</th>
                          <th className="py-3 px-4 text-right">Total Recebido</th>
                          <th className="py-3 px-4 text-right">Total Já Sacado</th>
                          <th className="py-3 px-4 text-right">Ações</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/40">
                        {displayedWallets.map((w) => (
                          <tr key={w.id} className="hover:bg-slate-900/40 transition-colors">
                            <td className="py-3.5 px-4">
                              <div className="font-semibold text-xs text-white">
                                {w.tenants?.name || "Loja"}
                              </div>
                              <div className="text-[10px] text-slate-500 font-mono">
                                {w.tenant_id}
                              </div>
                            </td>
                            <td className="py-3.5 px-4">
                              <Badge variant="outline" className="text-[10px] uppercase border-slate-700">
                                {w.tenants?.plan || "free"}
                              </Badge>
                            </td>
                            <td className="py-3.5 px-4 text-right font-bold text-xs text-emerald-400">
                              {formatBRL(w.balance_cents)}
                            </td>
                            <td className="py-3.5 px-4 text-right font-medium text-xs text-amber-400">
                              {formatBRL(w.locked_balance_cents || 0)}
                            </td>
                            <td className="py-3.5 px-4 text-right font-medium text-xs text-blue-400">
                              {formatBRL(w.total_earned_cents)}
                            </td>
                            <td className="py-3.5 px-4 text-right font-medium text-xs text-purple-400">
                              {formatBRL(w.total_withdrawn_cents)}
                            </td>
                            <td className="py-3.5 px-4 text-right">
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                  setSelectedWallet(w);
                                  setAdjustAmount("");
                                  setAdjustReason("");
                                  setAdjustModalOpen(true);
                                }}
                                className="h-8 text-xs gap-1 border-slate-800 bg-slate-900/60 hover:bg-slate-800 text-slate-200"
                              >
                                <Edit3 className="h-3 w-3" />
                                Ajustar Saldo
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Barra de Paginação / Carregar Mais para Carteiras */}
                  {filteredWallets.length > 0 && (
                    <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-4 border-t border-slate-800/60 bg-[#070b14]/50">
                      <div className="text-xs text-slate-400">
                        Exibindo <span className="font-semibold text-white">{displayedWallets.length}</span> de{" "}
                        <span className="font-semibold text-white">{filteredWallets.length}</span> carteiras de lojas
                        {searchWallets && <span className="text-emerald-400 font-medium"> (filtradas por busca)</span>}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {filteredWallets.length > walletsVisibleCount && !searchWallets && (
                          <>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                setWalletsVisibleCount((prev) => Math.min(prev + 20, filteredWallets.length))
                              }
                              className="h-8 text-xs border-slate-800 bg-slate-900/80 hover:bg-slate-800 text-slate-200 font-medium"
                            >
                              Carregar mais (+20)
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setWalletsVisibleCount(filteredWallets.length)}
                              className="h-8 text-xs border-slate-800 bg-slate-900/80 hover:bg-slate-800 text-slate-200 font-medium"
                            >
                              Ver todas ({filteredWallets.length})
                            </Button>
                          </>
                        )}
                        {walletsVisibleCount > 20 && !searchWallets && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setWalletsVisibleCount(20)}
                            className="h-8 text-xs text-slate-400 hover:text-white"
                          >
                            Mostrar apenas 20
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Tab 3: Auditoria de Vendas & Entradas de Caixa */}
        <TabsContent value="audit" className="space-y-4">
          {/* Métricas Rápidas da Auditoria */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card className="border-slate-800/80 bg-[#0a0f1d] p-4 flex items-center justify-between shadow-md">
              <div className="space-y-1">
                <span className="text-[11px] text-slate-400 font-medium uppercase tracking-wider block">Total Entrado em Caixa</span>
                <span className="text-xl font-extrabold text-emerald-400 block font-mono">
                  {showBalance ? formatBRL(auditMetrics.total_sales_cents) : "••••"}
                </span>
                <span className="text-[10px] text-slate-500">Volume bruto de todas as vendas</span>
              </div>
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
                <Coins className="h-6 w-6" />
              </div>
            </Card>

            <Card className="border-slate-800/80 bg-[#0a0f1d] p-4 flex items-center justify-between shadow-md">
              <div className="space-y-1">
                <span className="text-[11px] text-slate-400 font-medium uppercase tracking-wider block">Vendas Concluídas</span>
                <span className="text-xl font-extrabold text-white block font-mono">
                  {auditMetrics.total_sales_count}
                </span>
                <span className="text-[10px] text-slate-500">Pedidos pagos e comprovados</span>
              </div>
              <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/20 text-blue-400">
                <ShoppingBag className="h-6 w-6" />
              </div>
            </Card>

            <Card className="border-slate-800/80 bg-[#0a0f1d] p-4 flex items-center justify-between shadow-md">
              <div className="space-y-1">
                <span className="text-[11px] text-slate-400 font-medium uppercase tracking-wider block">Total Taxas Retidas</span>
                <span className="text-xl font-extrabold text-purple-400 block font-mono">
                  {showBalance ? formatBRL(auditMetrics.total_platform_fees_cents) : "••••"}
                </span>
                <span className="text-[10px] text-slate-500">Gateway + taxa da plataforma</span>
              </div>
              <div className="p-3 rounded-xl bg-purple-500/10 border border-purple-500/20 text-purple-400">
                <Percent className="h-6 w-6" />
              </div>
            </Card>

            <Card className="border-slate-800/80 bg-[#0a0f1d] p-4 flex items-center justify-between shadow-md">
              <div className="space-y-1">
                <span className="text-[11px] text-slate-400 font-medium uppercase tracking-wider block">Ticket Médio</span>
                <span className="text-xl font-extrabold text-amber-400 block font-mono">
                  {showBalance ? formatBRL(auditMetrics.average_ticket_cents) : "••••"}
                </span>
                <span className="text-[10px] text-slate-500">Valor médio por transação</span>
              </div>
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-400">
                <TrendingUp className="h-6 w-6" />
              </div>
            </Card>
          </div>

          {/* Tabela de Vendas Auditadas */}
          <Card className="border-slate-800/80 bg-[#0a0f1d] shadow-lg">
            <CardHeader className="border-b border-slate-800/60 pb-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <CardTitle className="text-lg font-bold flex items-center gap-2 text-white">
                    <Receipt className="h-5 w-5 text-emerald-400" />
                    Auditoria de Entradas & Vendas da Plataforma
                  </CardTitle>
                  <CardDescription className="text-slate-400 text-xs">
                    Comprovante de todas as entradas de dinheiro no caixa via gateway global e vendas dos lojistas via Discord Bot.
                  </CardDescription>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto">
                  <div className="relative w-full sm:w-[260px]">
                    <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-500" />
                    <Input
                      placeholder="Buscar loja, produto, Discord, ID..."
                      value={searchAudit}
                      onChange={(e) => setSearchAudit(e.target.value)}
                      className="pl-8 h-9 text-xs border-slate-800 bg-[#070b14] text-slate-200 w-full"
                    />
                  </div>

                  {/* Filtro por Loja */}
                  <Select value={auditStoreFilter} onValueChange={setAuditStoreFilter}>
                    <SelectTrigger className="h-9 w-[150px] text-xs border-slate-800 bg-[#070b14] text-slate-200">
                      <SelectValue placeholder="Todas as Lojas" />
                    </SelectTrigger>
                    <SelectContent className="border-slate-800 bg-[#0a0f1d] text-slate-200">
                      <SelectItem value="all">Todas as Lojas</SelectItem>
                      {wallets.map((w) => (
                        <SelectItem key={w.tenant_id} value={w.tenant_id}>
                          {w.tenants?.name || w.tenant_id.slice(0, 8)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  {/* Gateway Central (Split) */}
                  <div className="flex items-center gap-1.5 h-9 px-3 rounded-md border border-slate-800 bg-[#070b14] text-xs text-purple-400 font-semibold whitespace-nowrap">
                    <Zap className="h-3.5 w-3.5" />
                    MisticPay (Split)
                  </div>
                </div>
              </div>
            </CardHeader>

            <CardContent className="p-0">
              {loading ? (
                <div className="p-12 text-center text-slate-400">
                  <RefreshCw className="h-8 w-8 animate-spin mx-auto mb-3 text-emerald-400 opacity-60" />
                  <p className="text-sm">Carregando auditoria de vendas...</p>
                </div>
              ) : filteredAuditSales.length === 0 && auditDeposits.length === 0 ? (
                <div className="p-12 text-center text-slate-400">
                  <Receipt className="h-12 w-12 mx-auto mb-3 opacity-20 text-slate-500" />
                  <p className="text-base font-semibold text-white">Nenhuma venda auditada encontrada</p>
                  <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
                    Assim que os clientes realizarem compras pelo bot ou checkout, os comprovantes de entrada de dinheiro aparecerão listados aqui em tempo real.
                  </p>
                </div>
              ) : (
                <>
                  <div className="w-full overflow-x-auto">
                    <table className="w-full text-left text-sm min-w-[920px]">
                      <thead className="bg-[#070b14]/90 text-xs font-semibold uppercase tracking-wider text-slate-400 border-b border-slate-800/80">
                        <tr>
                          <th className="py-3 px-3 whitespace-nowrap">Data / Hora</th>
                          <th className="py-3 px-3">Loja / Vendedor</th>
                          <th className="py-3 px-3">Produto & Pedido</th>
                          <th className="py-3 px-3">Comprador Discord</th>
                          <th className="py-3 px-3 text-right whitespace-nowrap">Entrada Bruta</th>
                          <th className="py-3 px-3 text-right whitespace-nowrap">Taxas Retidas</th>
                          <th className="py-3 px-3 text-right whitespace-nowrap">Líquido Loja</th>
                          <th className="py-3 px-3 text-center whitespace-nowrap">Gateway</th>
                          <th className="py-3 px-3 text-center whitespace-nowrap">Status</th>
                          <th className="py-3 px-3 text-center whitespace-nowrap">Auditoria</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/40">
                        {displayedAuditSales.map((sale) => {
                          const feeCents =
                            (sale as any).commission_cents != null
                              ? (sale as any).commission_cents
                              : sale.total_cents
                              ? Math.min(sale.total_cents, splitFixedFeeCents + Math.round(sale.total_cents * (splitPercentFee / 100)))
                              : 0;
                          const netCents =
                            (sale as any).seller_received_cents != null
                              ? (sale as any).seller_received_cents
                              : Math.max(0, sale.total_cents - feeCents);

                          return (
                            <tr key={sale.id} className="hover:bg-slate-900/40 transition-colors">
                              <td className="py-3 px-3 font-mono text-xs text-slate-300 whitespace-nowrap">
                                {sale.created_at
                                  ? format(parseISO(sale.created_at), "dd/MM/yy HH:mm", { locale: ptBR })
                                  : "—"}
                              </td>
                              <td className="py-3 px-3">
                                <div className="font-semibold text-xs text-white">
                                  {sale.tenants?.name || "Loja Desconhecida"}
                                </div>
                                <span className="text-[10px] text-slate-500 uppercase">
                                  {sale.tenants?.plan || "Plano Ativo"}
                                </span>
                              </td>
                              <td className="py-3 px-3">
                                <div className="font-semibold text-xs text-slate-200">
                                  {sale.product_name || "Produto Digital"}
                                </div>
                                <div className="text-[11px] text-slate-400 font-mono flex items-center gap-1">
                                  <Hash className="h-3 w-3 text-slate-500" />
                                  {sale.order_number ? `Pedido #${sale.order_number}` : sale.id.slice(0, 8)}
                                </div>
                              </td>
                              <td className="py-3 px-3">
                                <div className="font-mono text-xs text-blue-300">
                                  {sale.discord_username ? `@${sale.discord_username}` : "Discord User"}
                                </div>
                                {sale.discord_user_id && (
                                  <div className="text-[10px] text-slate-500 font-mono">
                                    ID: {sale.discord_user_id}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-3 text-right font-extrabold text-xs text-emerald-400 font-mono whitespace-nowrap">
                                +{formatBRL(sale.total_cents)}
                              </td>
                              <td className="py-3 px-3 text-right font-semibold text-xs text-purple-400 font-mono whitespace-nowrap">
                                +{formatBRL(feeCents)}
                              </td>
                              <td className="py-3 px-3 text-right font-medium text-xs text-slate-300 font-mono whitespace-nowrap">
                                {formatBRL(netCents)}
                              </td>
                              <td className="py-3 px-3 text-center">
                                <Badge variant="outline" className="text-[10px] uppercase font-mono border-slate-700 bg-slate-900/60 text-slate-300">
                                  {sale.payment_provider || "PIX Global"}
                                </Badge>
                              </td>
                              <td className="py-3 px-3 text-center">
                                {sale.status === "pending" || sale.status === "pending_payment" ? (
                                  <Badge className="bg-amber-500/20 text-amber-400 border border-amber-500/30 text-[10px] uppercase gap-1 font-semibold">
                                    <Clock className="h-3 w-3" />
                                    Aguardando
                                  </Badge>
                                ) : (
                                  <Badge className="bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[10px] uppercase gap-1 font-semibold">
                                    <CheckCircle2 className="h-3 w-3" />
                                    {sale.status === "delivered" ? "Entregue" : "Pago"}
                                  </Badge>
                                )}
                              </td>
                              <td className="py-3 px-3 text-center">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => {
                                    setSelectedAuditSale(sale);
                                    setAuditModalOpen(true);
                                  }}
                                  className="h-7 text-xs px-2.5 gap-1 border-slate-800 bg-slate-900/60 hover:bg-slate-800 text-slate-200"
                                >
                                  <FileText className="h-3.5 w-3.5 text-blue-400" />
                                  Comprovante
                                </Button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Barra de Paginação / Carregar Mais */}
                  {filteredAuditSales.length > 0 && (
                    <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-4 border-t border-slate-800/60 bg-[#070b14]/50">
                      <div className="text-xs text-slate-400">
                        Exibindo <span className="font-semibold text-white">{displayedAuditSales.length}</span> de{" "}
                        <span className="font-semibold text-white">{filteredAuditSales.length}</span> vendas auditadas
                        {searchAudit && <span className="text-emerald-400 font-medium"> (filtradas por busca)</span>}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {filteredAuditSales.length > auditVisibleCount && !searchAudit.trim() && (
                          <>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                setAuditVisibleCount((prev) => Math.min(prev + 20, filteredAuditSales.length))
                              }
                              className="h-8 text-xs border-slate-800 bg-slate-900/80 hover:bg-slate-800 text-slate-200 font-medium"
                            >
                              Carregar mais (+20)
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setAuditVisibleCount(filteredAuditSales.length)}
                              className="h-8 text-xs border-slate-800 bg-slate-900/80 hover:bg-slate-800 text-slate-200 font-medium"
                            >
                              Ver todas ({filteredAuditSales.length})
                            </Button>
                          </>
                        )}
                        {auditVisibleCount > 10 && !searchAudit.trim() && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setAuditVisibleCount(10)}
                            className="h-8 text-xs text-slate-400 hover:text-white"
                          >
                            Mostrar apenas 10
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* ─── 5. Modal: Gestão Completa, Auditoria & Comprovante de Saque (Tela Inteira) ─── */}
      <Dialog open={approveModalOpen} onOpenChange={setApproveModalOpen}>
        <DialogContent className="max-w-[96vw] xl:max-w-7xl w-full border-slate-800 bg-[#070b14] text-white max-h-[96vh] p-0 overflow-hidden flex flex-col shadow-2xl">
          {selectedTx && (
            <div className="flex flex-col h-full max-h-[96vh]">
              {/* Header Fixo com Status e Alternador de Abas */}
              <div className="p-3 sm:px-5 border-b border-slate-800/80 bg-[#0a0f1d] flex flex-col md:flex-row md:items-center justify-between gap-2.5 shrink-0">
                <div className="flex items-center gap-3">
                  <div className={cn(
                    "h-9 w-9 rounded-xl flex items-center justify-center shrink-0 border",
                    selectedTx.status === "completed"
                      ? "border-emerald-500/40 bg-emerald-950/40 text-emerald-400"
                      : selectedTx.status === "processing"
                      ? "border-blue-500/40 bg-blue-950/40 text-blue-400"
                      : selectedTx.status === "pending"
                      ? "border-amber-500/40 bg-amber-950/40 text-amber-400"
                      : "border-rose-500/40 bg-rose-950/40 text-rose-400"
                  )}>
                    {selectedTx.status === "completed" ? (
                      <CheckCircle2 className="h-4 w-4" />
                    ) : selectedTx.status === "processing" ? (
                      <RefreshCw className="h-4 w-4 animate-spin" />
                    ) : selectedTx.status === "pending" ? (
                      <Clock className="h-4 w-4" />
                    ) : (
                      <XCircle className="h-4 w-4" />
                    )}
                  </div>

                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <DialogTitle className="text-base font-bold text-white flex items-center gap-2">
                        Gestão de Saque #{selectedTx.id.slice(0, 8)}
                      </DialogTitle>
                      <Badge className={cn(
                        "text-[10px] font-semibold uppercase tracking-wider",
                        selectedTx.status === "completed"
                          ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                          : selectedTx.status === "processing"
                          ? "bg-blue-500/20 text-blue-300 border-blue-500/40"
                          : selectedTx.status === "pending"
                          ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                          : "bg-rose-500/20 text-rose-300 border-rose-500/40"
                      )}>
                        {selectedTx.status === "completed"
                          ? "Transferência PIX Concluída"
                          : selectedTx.status === "processing"
                          ? "Em Processamento Bancário"
                          : selectedTx.status === "pending"
                          ? "Aguardando Aprovação"
                          : "Rejeitado"}
                      </Badge>
                      {selectedTx.payment_id && (
                        <Badge className="bg-purple-500/20 text-purple-300 border border-purple-500/30 text-[10px] font-mono">
                          MisticPay
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Loja: <strong className="text-white">{selectedTx.tenants?.name || "Lojista Drika Hub"}</strong> • Solicitado em {format(new Date(selectedTx.created_at), "dd/MM/yyyy 'às' HH:mm:ss", { locale: ptBR })}
                    </p>
                  </div>
                </div>

                {/* Alternador de Abas & Ações do Topo */}
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="flex items-center gap-1 bg-[#050811] border border-slate-800 p-1 rounded-xl">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setWithdrawalModalTab("info")}
                      className={cn(
                        "h-8 text-xs font-semibold gap-1.5 px-3 rounded-lg transition-all",
                        withdrawalModalTab === "info"
                          ? "bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md shadow-blue-900/30 font-bold"
                          : "text-slate-400 hover:text-white hover:bg-slate-800/60"
                      )}
                    >
                      <FileText className="h-3.5 w-3.5" />
                      Informações & Auditoria
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setWithdrawalModalTab("receipt")}
                      className={cn(
                        "h-8 text-xs font-semibold gap-1.5 px-3 rounded-lg transition-all",
                        withdrawalModalTab === "receipt"
                          ? "bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-md shadow-emerald-900/30 font-bold"
                          : "text-slate-400 hover:text-white hover:bg-slate-800/60"
                      )}
                    >
                      <Receipt className="h-3.5 w-3.5" />
                      Comprovante Oficial PIX
                    </Button>
                  </div>

                  <Button
                    size="sm"
                    onClick={() => handleDownloadReceiptPDF(selectedTx)}
                    className="h-8 text-xs bg-emerald-600 hover:bg-emerald-700 text-white font-semibold gap-1.5 px-3 shadow-md shrink-0"
                    title="Baixar Comprovante em PDF"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Baixar PDF
                  </Button>
                </div>
              </div>

              {/* Corpo do Modal */}
              <div className="flex-1 overflow-y-auto overflow-x-hidden p-3 sm:p-4 bg-[#070b14]">
                {withdrawalModalTab === "info" ? (
                  /* ─── ABA 1: INFORMAÇÕES & AUDITORIA (GRID LARGO 2 COLUNAS) ─── */
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
                    {/* Coluna da Esquerda (7 colunas) */}
                    <div className="lg:col-span-7 space-y-2.5">
                      {/* Card Loja & Comprador */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="rounded-xl border border-slate-800 bg-[#0a0f1d] p-3 space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] uppercase text-slate-500 font-semibold block">Loja Solicitante</span>
                            <Badge className="bg-purple-500/10 text-purple-300 border border-purple-500/20 text-[10px] uppercase font-mono">
                              {selectedTx.tenants?.plan || "Plano Pro"}
                            </Badge>
                          </div>
                          <p className="font-bold text-white text-sm truncate">
                            {selectedTx.tenants?.name || "Lojista"}
                          </p>
                          <p className="text-[10px] text-slate-400 font-mono truncate">
                            ID: {selectedTx.tenant_id}
                          </p>
                          {typeof selectedTx.wallet_balance_cents === "number" && (
                            <div className="pt-2 border-t border-slate-800 flex items-center justify-between text-xs">
                              <span className="text-slate-400">Saldo Atual em Carteira:</span>
                              <span className="font-bold text-emerald-400 font-mono">{formatBRL(selectedTx.wallet_balance_cents)}</span>
                            </div>
                          )}
                        </div>

                        <div className="rounded-xl border border-slate-800 bg-[#0a0f1d] p-3 space-y-1.5">
                          <span className="text-[10px] uppercase text-slate-500 font-semibold block">Comprador Discord (Origem)</span>
                          <p className="font-bold text-blue-300 text-sm truncate font-mono">
                            {selectedTx.source_order?.discord_username ? `@${selectedTx.source_order.discord_username}` : "Usuário Discord"}
                          </p>
                          <p className="text-[10px] text-slate-400 font-mono truncate">
                            Discord ID: {selectedTx.source_order?.discord_user_id || "—"}
                          </p>
                          <div className="pt-1.5 border-t border-slate-800 flex items-center justify-between text-xs">
                            <span className="text-slate-400">Canal de Origem:</span>
                            <span className="text-slate-300 font-medium">Checkout / Bot Discord</span>
                          </div>
                        </div>
                      </div>

                      {/* Card Origem dos Recursos: Auditoria da Venda do Produto */}
                      <div className="rounded-xl border border-slate-800 bg-[#0a0f1d] p-3.5 space-y-2.5">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-2">
                          <div>
                            <span className="text-slate-400 block text-[11px]">Produto Vendido que Gerou o Saldo:</span>
                            <span className="font-bold text-white text-base flex items-center gap-2 mt-0.5">
                              <ShoppingBag className="h-4 w-4 text-emerald-400 shrink-0" />
                              {selectedTx.source_order?.product_name || "Venda Registrada do Lojista"}
                            </span>
                          </div>
                          <div className="text-left sm:text-right">
                            <span className="text-slate-400 block text-[11px]">Pedido Vinculado:</span>
                            <span className="font-mono font-bold text-amber-400 text-sm">
                              {selectedTx.source_order?.order_number ? `#${selectedTx.source_order.order_number}` : (selectedTx.source_order?.id ? `#${selectedTx.source_order.id.slice(0, 8)}` : "—")}
                            </span>
                          </div>
                        </div>

                        {/* Split Contábil da Venda */}
                        {(() => {
                          const grossCents = selectedTx.source_order?.total_cents || selectedTx.source_deposit?.amount_cents || selectedTx.amount_cents;
                          const fixedFee = splitFixedFeeCents;
                          const pctFee = Math.round(grossCents * (splitPercentFee / 100));
                          const totalSplitFee = selectedTx.source_deposit?.fee_cents ?? Math.min(grossCents, fixedFee + pctFee);
                          const netCredited = selectedTx.source_deposit?.net_amount_cents ?? Math.max(0, grossCents - totalSplitFee);

                          return (
                            <div className="space-y-2.5">
                              <div className="flex items-center justify-between">
                                <span className="text-[10px] uppercase font-semibold text-slate-400 tracking-wider block">
                                  Detalhamento do Split da Venda ({formatBRL(fixedFee)} Fixo + {splitPercentFee}%)
                                </span>
                                <span className="text-[11px] font-mono font-bold text-purple-300">
                                  Total Taxa Split: +{formatBRL(totalSplitFee)}
                                </span>
                              </div>
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                                <div className="rounded-lg border border-slate-800 bg-[#070b14] p-3">
                                  <span className="text-[11px] text-slate-400 block">Entrada no Gateway:</span>
                                  <span className="text-sm sm:text-base font-extrabold text-emerald-400 font-mono mt-0.5 block">
                                    +{formatBRL(grossCents)}
                                  </span>
                                </div>
                                <div className="rounded-lg border border-purple-500/25 bg-[#070b14] p-3">
                                  <span className="text-[11px] text-slate-400 block">Taxa Base Fixa (R$):</span>
                                  <span className="text-sm sm:text-base font-extrabold text-purple-400 font-mono mt-0.5 block">
                                    +{formatBRL(fixedFee)}
                                  </span>
                                </div>
                                <div className="rounded-lg border border-purple-500/25 bg-[#070b14] p-3">
                                  <span className="text-[11px] text-slate-400 block">Taxa Split ({splitPercentFee}%):</span>
                                  <span className="text-sm sm:text-base font-extrabold text-purple-400 font-mono mt-0.5 block">
                                    +{formatBRL(pctFee)}
                                  </span>
                                </div>
                                <div className="rounded-lg border border-slate-800 bg-[#070b14] p-3">
                                  <span className="text-[11px] text-slate-400 block">Creditado na Carteira:</span>
                                  <span className="text-sm sm:text-base font-extrabold text-white font-mono mt-0.5 block">
                                    {formatBRL(netCredited)}
                                  </span>
                                </div>
                              </div>
                            </div>
                          );
                        })()}
                      </div>

                      {/* Identificadores Técnicos da Transação */}
                      <div className="rounded-xl border border-slate-800 bg-[#0a0f1d] p-3.5 space-y-2">
                        <span className="text-[10px] uppercase text-slate-400 font-bold tracking-wider block">
                          Identificadores Técnicos & Rastreabilidade Bancária
                        </span>

                        <div className="space-y-1.5 text-xs">
                          <div className="flex items-center justify-between p-2 rounded-lg bg-[#070b14] border border-slate-800/80">
                            <span className="text-slate-400">ID da Solicitação de Saque:</span>
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-slate-200 text-xs font-semibold">{selectedTx.id}</span>
                              <Button
                                size="icon"
                                variant="ghost"
                                onClick={() => {
                                  navigator.clipboard.writeText(selectedTx.id);
                                  toast({ title: "ID copiado!", description: selectedTx.id });
                                }}
                                className="h-6 w-6 text-slate-400 hover:text-white"
                                title="Copiar ID"
                              >
                                <Copy className="h-3 w-3" />
                              </Button>
                            </div>
                          </div>

                          {(selectedTx.payment_id || selectedTx.source_order?.payment_id) && (
                            <div className="flex items-center justify-between p-2 rounded-lg bg-[#070b14] border border-slate-800/80">
                              <span className="text-slate-400">ID Gateway / Liquidação MisticPay:</span>
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-purple-300 text-xs font-bold">
                                  {selectedTx.payment_id || selectedTx.source_order?.payment_id}
                                </span>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  onClick={() => {
                                    const id = selectedTx.payment_id || selectedTx.source_order?.payment_id!;
                                    navigator.clipboard.writeText(id);
                                    toast({ title: "ID Gateway copiado!", description: id });
                                  }}
                                  className="h-6 w-6 text-slate-400 hover:text-white"
                                  title="Copiar ID Gateway"
                                >
                                  <Copy className="h-3 w-3" />
                                </Button>
                              </div>
                            </div>
                          )}

                          {selectedTx.source_order?.id && (
                            <div className="flex items-center justify-between p-2 rounded-lg bg-[#070b14] border border-slate-800/80">
                              <span className="text-slate-400">ID do Pedido de Origem:</span>
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-slate-200 text-xs">{selectedTx.source_order.id}</span>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  onClick={() => {
                                    navigator.clipboard.writeText(selectedTx.source_order!.id);
                                    toast({ title: "ID do Pedido copiado!", description: selectedTx.source_order!.id });
                                  }}
                                  className="h-6 w-6 text-slate-400 hover:text-white"
                                  title="Copiar ID do Pedido"
                                >
                                  <Copy className="h-3 w-3" />
                                </Button>
                              </div>
                            </div>
                          )}

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-[11px]">
                            <div className="p-2 rounded-lg bg-[#070b14] border border-slate-800/80 flex justify-between">
                              <span className="text-slate-400">Data Solicitação:</span>
                              <span className="text-slate-200 font-mono">
                                {format(parseISO(selectedTx.created_at), "dd/MM/yyyy HH:mm:ss", { locale: ptBR })}
                              </span>
                            </div>
                            <div className="p-2 rounded-lg bg-[#070b14] border border-slate-800/80 flex justify-between">
                              <span className="text-slate-400">Data Efetivação:</span>
                              <span className="text-emerald-400 font-mono">
                                {selectedTx.completed_at
                                  ? format(new Date(selectedTx.completed_at), "dd/MM/yyyy HH:mm:ss", { locale: ptBR })
                                  : "Aguardando aprovação"}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Coluna da Direita (5 colunas) */}
                    <div className="lg:col-span-5 space-y-2.5">
                      {/* Card de Conferência Financeira do Saque */}
                      <div className={cn(
                        "rounded-xl border p-3.5 space-y-2.5 shadow-lg",
                        selectedTx.status === "completed"
                          ? "border-emerald-500/30 bg-emerald-950/20"
                          : "border-amber-500/30 bg-amber-950/20"
                      )}>
                        <div className="flex items-center justify-between">
                          <span className={cn(
                            "text-[10px] uppercase font-bold tracking-wider",
                            selectedTx.status === "completed" ? "text-emerald-400" : "text-amber-400"
                          )}>
                            Conferência Financeira de Liquidação
                          </span>
                          <span className="text-[11px] text-slate-400 font-mono">
                            PIX Cash-Out
                          </span>
                        </div>

                        <div className="space-y-2">
                          <div className="flex justify-between text-xs">
                            <span className="text-slate-400">Valor Bruto Solicitado:</span>
                            <span className="font-semibold text-slate-200">{formatBRL(selectedTx.amount_cents)}</span>
                          </div>
                          <div className="flex justify-between text-xs">
                            <span className="text-slate-400">Taxa de Saque ({selectedTx.fee_cents > 0 ? `Fixa ${formatBRL(withdrawalFeeCents)}` : "1º Saque Semanal Grátis"}):</span>
                            <span className="font-bold text-emerald-400">
                              {selectedTx.fee_cents > 0 ? `+${formatBRL(selectedTx.fee_cents)}` : "R$ 0,00 (Isento)"}
                            </span>
                          </div>

                          <div className="border-t border-slate-800/80 pt-3 flex flex-col gap-1">
                            <span className="text-xs font-semibold text-slate-400">
                              Líquido a Transferir via PIX:
                            </span>
                            <p className={cn(
                              "text-3xl font-black font-mono",
                              selectedTx.status === "completed" ? "text-emerald-400" : "text-amber-400"
                            )}>
                              {formatBRL(selectedTx.net_amount_cents || selectedTx.amount_cents - selectedTx.fee_cents)}
                            </p>
                            <span className="text-[11px] text-slate-400">
                              Valor exato debitado do Caixa Central e enviado ao favorecido
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Card Chave PIX Destino em Destaque */}
                      <div className="rounded-xl border border-slate-800 bg-[#0a0f1d] p-3.5 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-slate-300">Chave PIX de Destino:</span>
                          <Badge className="bg-amber-500/10 text-amber-300 border border-amber-500/20 text-[10px] uppercase font-mono">
                            Tipo: {selectedTx.pix_key_type || "CPF"}
                          </Badge>
                        </div>

                        <div className="flex items-center justify-between bg-[#070b14] border border-slate-800 rounded-xl p-3 gap-2">
                          <span className="font-mono font-black text-base text-white tracking-wider truncate select-all">
                            {formatPixDisplay(selectedTx.pix_key, selectedTx.pix_key_type)}
                          </span>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleCopyPixKey(selectedTx.pix_key || "", `modal-${selectedTx.id}`)}
                            className="h-8 text-xs text-slate-300 hover:text-white hover:bg-slate-800 shrink-0 font-medium"
                          >
                            {copiedKeyId === `modal-${selectedTx.id}` ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-emerald-400 mr-1" />
                                <span className="text-emerald-400">Copiado</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5 mr-1" />
                                Copiar
                              </>
                            )}
                          </Button>
                        </div>
                      </div>

                      {/* Informações da Gateway MisticPay */}
                      <div className="rounded-xl border border-purple-500/20 bg-purple-950/10 p-3 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] uppercase font-bold text-purple-300 tracking-wider flex items-center gap-1.5">
                            <Zap className="h-3.5 w-3.5 text-purple-400" />
                            Caixa Central MisticPay
                          </span>
                          {typeof misticBalanceCents === "number" && (
                            <span className="text-xs font-mono font-bold text-emerald-400">
                              Disponível: {formatBRL(misticBalanceCents)}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-300 leading-relaxed">
                          Os saques aprovados são debitados do saldo central e enviados instantaneamente via PIX SPI direto para a conta do lojista.
                        </p>
                      </div>

                      {/* Alerta de Erro na Gateway (se houver) */}
                      {gatewayErrorAlert && (
                        <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-4 space-y-2">
                          <div className="flex items-start gap-2.5">
                            <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
                            <div>
                              <p className="font-bold text-rose-300 text-xs">Falha no Disparo Automático via Gateway</p>
                              <p className="text-slate-300 text-[11px] mt-0.5 leading-relaxed">{gatewayErrorAlert}</p>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Observações Administrativas (se pendente) */}
                      {selectedTx.status === "pending" && (
                        <div className="space-y-1.5">
                          <Label htmlFor="adminNotesModal" className="text-xs font-semibold text-slate-300">
                            Observações Administrativas (Opcional)
                          </Label>
                          <Input
                            id="adminNotesModal"
                            placeholder="Ex: Pagamento autorizado após auditoria do pedido #3464"
                            value={adminNotes}
                            onChange={(e) => setAdminNotes(e.target.value)}
                            className="text-xs border-slate-800 bg-[#0a0f1d] text-white"
                          />
                        </div>
                      )}

                      {/* Painel de Ações */}
                      <div className="pt-2 space-y-2">
                        {selectedTx.status === "pending" ? (
                          <>
                            <Button
                              type="button"
                              onClick={() => handleApproveSubmit(false)}
                              disabled={processingAction}
                              className="w-full h-10 text-xs gap-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-bold shadow-lg shadow-emerald-950/40"
                            >
                              {processingAction ? (
                                <RefreshCw className="h-4 w-4 animate-spin" />
                              ) : (
                                <CheckCircle2 className="h-4 w-4" />
                              )}
                              Enviar PIX Automático ({formatBRL(selectedTx.net_amount_cents || selectedTx.amount_cents - selectedTx.fee_cents)})
                            </Button>

                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => {
                                setApproveModalOpen(false);
                                setRejectModalOpen(true);
                              }}
                              disabled={processingAction}
                              className="w-full h-8 text-xs border-rose-500/30 text-rose-400 hover:bg-rose-500/10 font-medium"
                            >
                              Rejeitar Saque
                            </Button>

                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => handleCopyWithdrawalReport(selectedTx)}
                              className="w-full h-8 text-xs border-slate-800 bg-slate-900 text-slate-300 hover:text-white hover:bg-slate-800 gap-1.5"
                            >
                              <Copy className="h-3.5 w-3.5" />
                              Copiar Relatório Completo
                            </Button>
                          </>
                        ) : selectedTx.status === "processing" ? (
                          <div className="space-y-2">
                            <div className="rounded-xl border border-blue-500/30 bg-blue-950/20 p-3 text-xs text-blue-200 leading-relaxed">
                              Este saque já foi enviado à gateway ({selectedTx.payment_id || "em fila"}) e aguarda confirmação bancária. Não dispare outro PIX para evitar duplicidade.
                            </div>
                            <Button
                              type="button"
                              disabled={processingAction}
                              onClick={async () => {
                                setProcessingAction(true);
                                try {
                                  const res = await supabase.functions.invoke("manage-wallet", {
                                    body: { action: "admin_retry_pending_withdrawals", force: true },
                                  });
                                  if (res.error) throw res.error;
                                  toast({
                                    title: "Conciliação executada",
                                    description: "Status consultado diretamente na gateway.",
                                  });
                                  await loadData(true);
                                  setApproveModalOpen(false);
                                } catch (e: any) {
                                  toast({
                                    title: "Erro ao conciliar status",
                                    description: e?.message || "Falha ao consultar gateway",
                                    variant: "destructive",
                                  });
                                } finally {
                                  setProcessingAction(false);
                                }
                              }}
                              className="w-full h-9 text-xs bg-blue-600 hover:bg-blue-700 text-white font-semibold gap-1.5"
                            >
                              <RefreshCw className={cn("h-3.5 w-3.5", processingAction && "animate-spin")} />
                              Conciliar Status na Gateway
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              disabled={refundingAuditTxId === selectedTx.id}
                              onClick={() => handleRefundFailedWithdrawal(selectedTx.id)}
                              className="w-full h-8 text-xs border-rose-500/30 text-rose-400 hover:bg-rose-500/10 gap-1.5"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              Estornar Saldo (Valida na MisticPay)
                            </Button>

                            {stuckPendingRefund?.txId === selectedTx.id && (
                              <div className="rounded-xl border border-amber-500/40 bg-amber-950/25 p-3 space-y-2.5 text-xs">
                                <div className="flex items-start gap-2 text-amber-200">
                                  <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                                  <div className="space-y-1">
                                    <p className="font-bold text-amber-300">
                                      MisticPay travada em &ldquo;{stuckPendingRefund.state}&rdquo;
                                    </p>
                                    <p className="text-[11px] leading-relaxed text-amber-100/90">
                                      Confira no painel da MisticPay que este PIX não foi liquidado e o valor retornou ao seu saldo. Se confirmado, clique abaixo para forçar o estorno para a carteira do cliente (bloqueado se o PIX tiver sido pago).
                                    </p>
                                  </div>
                                </div>
                                <Button
                                  type="button"
                                  disabled={refundingAuditTxId === selectedTx.id}
                                  onClick={() => handleRefundFailedWithdrawal(selectedTx.id, stuckPendingRefund.state, true)}
                                  className="w-full h-8 text-xs bg-amber-600 hover:bg-amber-500 text-white font-bold gap-1.5"
                                >
                                  {refundingAuditTxId === selectedTx.id ? (
                                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <AlertTriangle className="h-3.5 w-3.5" />
                                  )}
                                  Forçar Estorno Manual (Já conferi na MisticPay)
                                </Button>
                              </div>
                            )}
                          </div>
                        ) : selectedTx.status === "completed" ? (
                          <div className="space-y-2">
                            <Button
                              type="button"
                              onClick={() => handleDownloadReceiptPDF(selectedTx)}
                              className="w-full h-9 text-xs bg-emerald-600 hover:bg-emerald-700 text-white font-semibold gap-1.5 shadow-md"
                            >
                              <Download className="h-3.5 w-3.5" />
                              Baixar Comprovante Oficial em PDF
                            </Button>

                            <div className="grid grid-cols-2 gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                onClick={() => setWithdrawalModalTab("receipt")}
                                className="h-8 text-xs border-slate-700 bg-slate-900 text-emerald-300 hover:bg-slate-800 gap-1.5"
                              >
                                <Receipt className="h-3.5 w-3.5" />
                                Ver Comprovante
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                onClick={() => handleCopyReceiptText(selectedTx)}
                                className="h-8 text-xs border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 gap-1.5"
                              >
                                {copiedReceiptText ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                                {copiedReceiptText ? "Copiado!" : "Copiar Texto"}
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-2">
                            <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 p-3 text-xs text-rose-200 leading-relaxed">
                              Saque rejeitado/estornado: {selectedTx.rejection_reason || "Saldo devolvido à carteira da loja."}
                            </div>
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => handleCopyWithdrawalReport(selectedTx)}
                              className="w-full h-8 text-xs border-slate-800 bg-slate-900 text-slate-300 hover:text-white hover:bg-slate-800 gap-1.5"
                            >
                              <Copy className="h-3.5 w-3.5" />
                              Copiar Relatório Completo
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  /* ─── ABA 2: COMPROVANTE OFICIAL PIX (DESIGN BANCÁRIO COMPACTO) ─── */
                  <div className="max-w-4xl mx-auto">
                    {/* Header Institucional do Comprovante com Logo */}
                    <div className="rounded-2xl border border-slate-800 bg-[#0a0f1d] p-3.5 sm:p-4 shadow-xl space-y-2.5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
                        <div className="flex items-center gap-3">
                          <img
                            src={drikaBannerLogo}
                            alt="Drika Hub"
                            className="h-7 sm:h-8 w-auto object-contain"
                          />
                        </div>
                        <div className="text-left sm:text-right">
                          <span className="text-xs uppercase font-bold text-slate-300 block tracking-wider">
                            Comprovante Oficial de Transferência PIX
                          </span>
                          <span className="text-[11px] text-slate-400 block mt-0.5">
                            Emissão: {format(new Date(), "dd/MM/yyyy 'às' HH:mm:ss", { locale: ptBR })} • Via Oficial
                          </span>
                        </div>
                      </div>

                      {/* Card de Liquidação com Destaque */}
                      <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/20 p-3 sm:p-3.5 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Badge className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[11px] font-semibold gap-1.5 py-0.5 px-2.5">
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                            Transferência PIX Concluída com Sucesso
                          </Badge>
                          <span className="text-xs text-emerald-400/90 font-mono font-semibold">
                            {selectedTx.completed_at
                              ? format(new Date(selectedTx.completed_at), "dd/MM/yyyy 'às' HH:mm:ss", { locale: ptBR })
                              : "Liquidado via Gateway"}
                          </span>
                        </div>

                        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-1">
                          <div>
                            <span className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block">
                              Valor Líquido Transferido:
                            </span>
                            <p className="text-2xl sm:text-3xl font-black text-emerald-400 font-mono leading-tight">
                              {formatBRL(selectedTx.net_amount_cents && selectedTx.net_amount_cents > 0 ? selectedTx.net_amount_cents : selectedTx.amount_cents)}
                            </p>
                          </div>
                          <p className="text-xs text-slate-400">
                            Solicitado: {formatBRL(selectedTx.amount_cents)} | Taxa: {formatBRL(selectedTx.fee_cents || 0)}
                          </p>
                        </div>
                      </div>

                      {/* Informações Bancárias (Favorecido & Origem) */}
                      {(() => {
                        const recipientDisplay = resolveWithdrawalRecipientDisplay({
                          ...selectedTx,
                          store_name: selectedTx.tenants?.name,
                        });
                        return (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                            {/* Favorecido */}
                            <div className="rounded-xl border border-slate-800 bg-[#070b14] p-3 space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                                  Dados do Favorecido (Destino)
                                </span>
                                {syncingRecipientId === selectedTx.id ? (
                                  <span className="inline-flex items-center gap-1 text-[10px] text-purple-300">
                                    <RefreshCw className="h-3 w-3 animate-spin" />
                                    Consultando MisticPay...
                                  </span>
                                ) : recipientDisplay.hasVerifiedRecipient ? (
                                  <Badge className="bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] py-0 px-2">
                                    Verificado SPI
                                  </Badge>
                                ) : recipientSyncNote ? (
                                  <span className="text-[10px] text-amber-300/90" title={recipientSyncNote}>
                                    Titular indisponível na gateway
                                  </span>
                                ) : null}
                              </div>
                              <p className="font-bold text-white text-sm truncate" title={recipientDisplay.favorecidoName}>
                                {recipientDisplay.favorecidoName}
                              </p>
                              <div className="text-slate-300 space-y-1 pt-0.5">
                                {recipientDisplay.formattedDocument && (
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-slate-400">CPF / CNPJ:</span>
                                    <span className="font-mono text-slate-200 font-semibold">
                                      {recipientDisplay.formattedDocument}
                                    </span>
                                  </div>
                                )}
                                {recipientDisplay.bankLabel && (
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-slate-400">Instituição:</span>
                                    <span className="text-slate-200 font-semibold text-right truncate max-w-[240px]" title={recipientDisplay.bankLabel}>
                                      {recipientDisplay.bankLabel}
                                    </span>
                                  </div>
                                )}
                                {recipientDisplay.storeSubName && (
                                  <div className="flex items-center justify-between gap-2 text-slate-400">
                                    <span>Loja na Plataforma:</span>
                                    <span className="text-slate-300">{recipientDisplay.storeSubName}</span>
                                  </div>
                                )}
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-slate-400">Chave PIX:</span>
                                  <span className="font-mono text-emerald-400 font-bold text-xs truncate max-w-[240px]" title={formatPixDisplay(selectedTx.pix_key, selectedTx.pix_key_type)}>
                                    {formatPixDisplay(selectedTx.pix_key, selectedTx.pix_key_type)}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between text-slate-400">
                                  <span>Tipo de Chave:</span>
                                  <span className="uppercase text-slate-200 font-semibold">{selectedTx.pix_key_type || "PIX"}</span>
                                </div>
                              </div>
                            </div>

                            {/* Origem */}
                            <div className="rounded-xl border border-slate-800 bg-[#070b14] p-3 space-y-1.5">
                              <span className="text-[10px] uppercase font-bold text-slate-400 block tracking-wider">
                                Origem dos Recursos (Pagador)
                              </span>
                              <p className="font-bold text-white text-sm">
                                Drika Hub Soluções Digitais
                              </p>
                              <div className="text-slate-300 space-y-1 pt-0.5">
                                <div className="flex items-center justify-between text-slate-400">
                                  <span>Conta / Origem:</span>
                                  <span className="text-slate-200 font-medium">Caixa Central Drika Hub</span>
                                </div>
                                <div className="flex items-center justify-between text-slate-400">
                                  <span>Gateway Liquidante:</span>
                                  <span className="text-purple-400 font-semibold">MisticPay / SPI Banco Central</span>
                                </div>
                                <div className="flex items-center justify-between text-slate-400">
                                  <span>Data da Solicitação:</span>
                                  <span className="text-slate-300 font-mono">
                                    {format(parseISO(selectedTx.created_at), "dd/MM/yyyy HH:mm:ss", { locale: ptBR })}
                                  </span>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })()}

                      {/* Identificadores e Auditoria */}
                      <div className="rounded-xl border border-slate-800 bg-[#070b14] p-3 space-y-1.5">
                        <span className="text-[10px] uppercase text-slate-400 font-bold tracking-wider block">
                          Identificadores Técnicos de Auditoria
                        </span>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                          <div className="flex items-center justify-between p-1.5 px-2.5 rounded-lg bg-[#0a0f1d] border border-slate-800/80 gap-2">
                            <span className="text-slate-400 shrink-0">ID Transação:</span>
                            <div className="flex items-center gap-1 min-w-0">
                              <span className="font-mono text-slate-200 text-[11px] font-semibold truncate" title={selectedTx.id}>{selectedTx.id}</span>
                              <Button
                                size="icon"
                                variant="ghost"
                                onClick={() => {
                                  navigator.clipboard.writeText(selectedTx.id);
                                  toast({ title: "ID copiado!", description: selectedTx.id });
                                }}
                                className="h-5 w-5 text-slate-400 hover:text-white shrink-0"
                                title="Copiar ID"
                              >
                                <Copy className="h-3 w-3" />
                              </Button>
                            </div>
                          </div>

                          <div className="flex items-center justify-between p-1.5 px-2.5 rounded-lg bg-[#0a0f1d] border border-slate-800/80 gap-2">
                            <span className="text-slate-400 shrink-0">ID Gateway (MisticPay):</span>
                            <div className="flex items-center gap-1 min-w-0">
                              <span className="font-mono text-purple-300 text-[11px] font-bold truncate" title={selectedTx.payment_id || ""}>
                                {selectedTx.payment_id || "Sistema Interno"}
                              </span>
                              {selectedTx.payment_id && (
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  onClick={() => {
                                    navigator.clipboard.writeText(selectedTx.payment_id!);
                                    toast({ title: "ID do PIX copiado!", description: selectedTx.payment_id! });
                                  }}
                                  className="h-5 w-5 text-slate-400 hover:text-white shrink-0"
                                  title="Copiar ID PIX"
                                >
                                  <Copy className="h-3 w-3" />
                                </Button>
                              )}
                            </div>
                          </div>

                          {selectedTx.end_to_end_id && (
                            <div className="md:col-span-2 flex items-center justify-between p-1.5 px-2.5 rounded-lg bg-[#0a0f1d] border border-slate-800/80 gap-2">
                              <span className="text-slate-400 shrink-0">ID End-to-End (BACEN):</span>
                              <div className="flex items-center gap-1 min-w-0">
                                <span className="font-mono text-emerald-300 text-[11px] font-bold truncate">
                                  {selectedTx.end_to_end_id}
                                </span>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  onClick={() => {
                                    navigator.clipboard.writeText(selectedTx.end_to_end_id!);
                                    toast({ title: "EndToEndId copiado!", description: selectedTx.end_to_end_id! });
                                  }}
                                  className="h-5 w-5 text-slate-400 hover:text-white shrink-0"
                                  title="Copiar EndToEndId"
                                >
                                  <Copy className="h-3 w-3" />
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Selo de Autenticação Digital */}
                      <div className="rounded-xl border border-slate-800 bg-[#070b14] p-2.5 px-3 space-y-1 text-xs">
                        <div className="flex items-center justify-between text-slate-400 font-semibold text-[11px]">
                          <span>AUTENTICAÇÃO DIGITAL & AUDITORIA</span>
                          <span className="text-emerald-400 font-mono">CONFORME BACEN / SPI</span>
                        </div>
                        <p className="font-mono text-[10px] text-slate-300 truncate">
                          Código: {selectedTx.id.replace(/-/g, "").toUpperCase()}#{(selectedTx.payment_id || "SYS-OK").replace(/-/g, "").slice(0, 16).toUpperCase()}
                        </p>
                      </div>

                      {/* Ações do Comprovante */}
                      <div className="flex flex-col sm:flex-row gap-2.5 pt-0.5">
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => handleCopyReceiptText(selectedTx)}
                          className="border-slate-800 bg-slate-900 text-slate-200 hover:bg-slate-800 text-xs gap-2 flex-1 h-9"
                        >
                          {copiedReceiptText ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                          {copiedReceiptText ? "Copiado!" : "Copiar Texto do Comprovante"}
                        </Button>

                        <Button
                          type="button"
                          onClick={() => handleDownloadReceiptPDF(selectedTx)}
                          className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs gap-2 flex-1 h-9 shadow-lg shadow-emerald-950/40"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Baixar Comprovante Oficial em PDF
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ─── 6. Modal: Rejeitar Saque ─── */}
      <Dialog open={rejectModalOpen} onOpenChange={setRejectModalOpen}>
        <DialogContent className="sm:max-w-md border-slate-800 bg-[#0a0f1d] text-white">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-xl font-bold text-rose-500">
              <XCircle className="h-5 w-5" />
              Rejeitar Solicitação de Saque
            </DialogTitle>
            <DialogDescription className="text-slate-400 text-xs">
              O saldo total será imediatamente devolvido à carteira da loja.
            </DialogDescription>
          </DialogHeader>

          {selectedTx && (
            <div className="space-y-4 py-2 text-sm">
              <div className="rounded-lg bg-rose-950/30 border border-rose-500/20 p-3 text-xs text-rose-200">
                Ao rejeitar, o valor bruto de <strong>{formatBRL(selectedTx.amount_cents)}</strong> retornará
                integralmente ao saldo disponível de <strong>{selectedTx.tenants?.name || "Loja"}</strong>.
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="rejectionReason" className="text-xs font-semibold text-slate-200">
                  Motivo da Rejeição (Visível para o cliente) *
                </Label>
                <Input
                  id="rejectionReason"
                  placeholder="Ex: Chave PIX inexistente / Dados divergentes"
                  value={rejectionReason}
                  onChange={(e) => setRejectionReason(e.target.value)}
                  className="text-xs border-slate-800 bg-[#070b14] text-white"
                  required
                />
              </div>

              <DialogFooter className="pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setRejectModalOpen(false)}
                  disabled={processingAction}
                  className="border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
                >
                  Cancelar
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  onClick={handleRejectSubmit}
                  disabled={processingAction || !rejectionReason.trim()}
                  className="gap-2 font-semibold bg-rose-600 hover:bg-rose-700 text-white"
                >
                  {processingAction ? (
                    <RefreshCw className="h-4 w-4 animate-spin" />
                  ) : (
                    <XCircle className="h-4 w-4" />
                  )}
                  Confirmar Rejeição e Estornar Saldo
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ─── 7. Modal: Ajustar Saldo Manual ─── */}
      <Dialog open={adjustModalOpen} onOpenChange={setAdjustModalOpen}>
        <DialogContent className="sm:max-w-md border-slate-800 bg-[#0a0f1d] text-white">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-xl font-bold text-white">
              <Edit3 className="h-5 w-5 text-emerald-400" />
              Ajuste Administrativo de Saldo
            </DialogTitle>
            <DialogDescription className="text-slate-400 text-xs">
              Adicione créditos ou faça débitos na carteira da loja selecionada.
            </DialogDescription>
          </DialogHeader>

          {selectedWallet && (
            <form onSubmit={handleAdjustSubmit} className="space-y-4 py-2 text-sm">
              <div className="rounded-lg bg-[#070b14] border border-slate-800 p-3 flex justify-between items-center text-xs">
                <div>
                  <span className="text-slate-400">Loja:</span>
                  <p className="font-bold text-white text-sm">{selectedWallet.tenants?.name || "Loja"}</p>
                </div>
                <div className="text-right">
                  <span className="text-slate-400">Saldo Atual:</span>
                  <p className="font-bold text-emerald-400 text-sm">{formatBRL(selectedWallet.balance_cents)}</p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-slate-200">Tipo de Ajuste</Label>
                  <Select value={adjustType} onValueChange={(v: "credit" | "debit") => setAdjustType(v)}>
                    <SelectTrigger className="text-xs border-slate-800 bg-[#070b14] text-white">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="border-slate-800 bg-[#0a0f1d] text-white">
                      <SelectItem value="credit">Crédito (+)</SelectItem>
                      <SelectItem value="debit">Débito (-)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-slate-200">Valor (R$)</Label>
                  <Input
                    placeholder="0,00"
                    value={adjustAmount}
                    onChange={(e) => setAdjustAmount(e.target.value)}
                    className="text-xs font-semibold border-slate-800 bg-[#070b14] text-white"
                    required
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="adjustReason" className="text-xs font-semibold text-slate-200">
                  Justificativa / Motivo do Ajuste *
                </Label>
                <Input
                  id="adjustReason"
                  placeholder="Ex: Correção de lançamento / Bonificação"
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  className="text-xs border-slate-800 bg-[#070b14] text-white"
                  required
                />
              </div>

              <DialogFooter className="pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setAdjustModalOpen(false)}
                  disabled={processingAction}
                  className="border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  disabled={processingAction || !adjustAmount.trim() || !adjustReason.trim()}
                  className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                >
                  {processingAction ? (
                    <RefreshCw className="h-4 w-4 animate-spin" />
                  ) : (
                    <Check className="h-4 w-4" />
                  )}
                  Aplicar Ajuste
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* ─── 8. Modal: Detalhes & Comprovante de Auditoria da Venda ─── */}
      <Dialog open={auditModalOpen} onOpenChange={setAuditModalOpen}>
        <DialogContent className="sm:max-w-2xl border-slate-800 bg-[#0a0f1d] text-white">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-xl font-bold text-white">
              <Receipt className="h-5 w-5 text-emerald-400" />
              Comprovante & Auditoria de Entrada
            </DialogTitle>
            <DialogDescription className="text-slate-400 text-xs">
              Conferência contábil do pagamento e divisão (split) do saldo entre loja e plataforma.
            </DialogDescription>
          </DialogHeader>

          {selectedAuditSale && (
            <div className="space-y-4 py-2 text-xs">
              {/* Status Header */}
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-3.5 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  <span className="font-semibold text-white">Venda Confirmada & Auditada</span>
                </div>
                <Badge className="bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[10px] uppercase font-mono">
                  {selectedAuditSale.payment_provider || "PIX"}
                </Badge>
              </div>

              {/* Informações da Loja & Comprador */}
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-slate-800 bg-[#070b14] p-3 space-y-1">
                  <span className="text-[10px] uppercase text-slate-500 font-semibold block">Loja Vendedora</span>
                  <p className="font-bold text-white text-xs truncate">
                    {selectedAuditSale.tenants?.name || "Loja"}
                  </p>
                  <p className="text-[10px] text-slate-400 font-mono truncate">
                    ID: {selectedAuditSale.tenant_id}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-800 bg-[#070b14] p-3 space-y-1">
                  <span className="text-[10px] uppercase text-slate-500 font-semibold block">Comprador Discord</span>
                  <p className="font-bold text-blue-300 text-xs truncate font-mono">
                    {selectedAuditSale.discord_username ? `@${selectedAuditSale.discord_username}` : "Usuário Discord"}
                  </p>
                  <p className="text-[10px] text-slate-400 font-mono truncate">
                    ID: {selectedAuditSale.discord_user_id || "—"}
                  </p>
                </div>
              </div>

              {/* Detalhes do Pedido & Split Financeiro */}
              <div className="rounded-xl border border-slate-800 bg-[#070b14] p-4 space-y-3">
                <div className="flex justify-between items-center border-b border-slate-800 pb-2">
                  <div>
                    <span className="text-slate-400 block text-[11px]">Produto:</span>
                    <span className="font-bold text-white text-sm">
                      {selectedAuditSale.product_name}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-slate-400 block text-[11px]">Número do Pedido:</span>
                    <span className="font-mono font-bold text-amber-400 text-xs">
                      {selectedAuditSale.order_number ? `#${selectedAuditSale.order_number}` : selectedAuditSale.id.slice(0, 8)}
                    </span>
                  </div>
                </div>

                {/* Divisão do Dinheiro (Split) */}
                {(() => {
                  const gross = selectedAuditSale.total_cents || 0;
                  const fixed = splitFixedFeeCents;
                  const pct = Math.round(gross * (splitPercentFee / 100));
                  const totalFee = Math.min(gross, fixed + pct);
                  const net = Math.max(0, gross - totalFee);
                  return (
                    <div className="space-y-1.5 pt-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-400">Entrada Bruta no Caixa:</span>
                        <span className="font-mono font-extrabold text-emerald-400 text-sm">
                          +{formatBRL(gross)}
                        </span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-400">Taxa Base Fixa (R$):</span>
                        <span className="font-mono font-bold text-purple-400">
                          +{formatBRL(fixed)}
                        </span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-400">Taxa Percentual ({splitPercentFee}%):</span>
                        <span className="font-mono font-bold text-purple-400">
                          +{formatBRL(pct)}
                        </span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-300 font-semibold">Total Taxa Split Retida:</span>
                        <span className="font-mono font-bold text-purple-300">
                          +{formatBRL(totalFee)}
                        </span>
                      </div>
                      <div className="flex justify-between text-xs border-t border-slate-800/80 pt-1.5">
                        <span className="font-semibold text-slate-200">Crédito Líquido na Carteira da Loja:</span>
                        <span className="font-mono font-bold text-white">
                          {formatBRL(net)}
                        </span>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Dados Técnicos de Pagamento */}
              <div className="rounded-xl border border-slate-800 bg-[#070b14] p-3.5 space-y-2">
                <span className="text-[10px] uppercase text-slate-500 font-semibold block">
                  Identificadores Técnicos da Transação
                </span>

                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-400">ID do Pedido:</span>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-slate-200 max-w-[200px] truncate">{selectedAuditSale.id}</span>
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => handleCopyAuditText(selectedAuditSale.id, "order-id")}
                        className="h-6 w-6 text-slate-400 hover:text-white"
                        title="Copiar ID"
                      >
                        {copiedAuditId === "order-id" ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                      </Button>
                    </div>
                  </div>

                  {selectedAuditSale.payment_id && (
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-400">ID Gateway / Transação:</span>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-slate-200 max-w-[200px] truncate">{selectedAuditSale.payment_id}</span>
                        <Button
                          size="icon"
                          variant="ghost"
                          onClick={() => handleCopyAuditText(selectedAuditSale.payment_id!, "pay-id")}
                          className="h-6 w-6 text-slate-400 hover:text-white"
                          title="Copiar ID do Pagamento"
                        >
                          {copiedAuditId === "pay-id" ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                        </Button>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-400">Data e Hora do Registro:</span>
                    <span className="font-mono text-slate-300">
                      {selectedAuditSale.created_at
                        ? format(parseISO(selectedAuditSale.created_at), "dd/MM/yyyy 'às' HH:mm:ss", { locale: ptBR })
                        : "—"}
                    </span>
                  </div>
                </div>
              </div>

              <DialogFooter className="pt-2 gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    const gross = selectedAuditSale.total_cents || 0;
                    const fixedFee = splitFixedFeeCents;
                    const pctFee = Math.round(gross * (splitPercentFee / 100));
                    const totalFee = selectedAuditSale.commission_cents || (fixedFee + pctFee);
                    const netStore = gross - totalFee;
                    const report = `--- COMPROVANTE DE AUDITORIA ---
Loja: ${selectedAuditSale.tenants?.name || "Loja"}
Pedido: #${selectedAuditSale.order_number || selectedAuditSale.id.slice(0, 8)}
Produto: ${selectedAuditSale.product_name}
Cliente: @${selectedAuditSale.discord_username || "desconhecido"} (${selectedAuditSale.discord_user_id || "N/A"})
Valor Bruto: ${formatBRL(gross)}
Taxa Base Fixa (R$): ${formatBRL(fixedFee)}
Taxa Percentual (${splitPercentFee}%): ${formatBRL(pctFee)}
Total Taxa Split Retida: ${formatBRL(totalFee)}
Líquido Loja: ${formatBRL(netStore)}
Gateway: ${selectedAuditSale.payment_provider || "PIX"}
ID Transação: ${selectedAuditSale.payment_id || selectedAuditSale.id}
Data: ${selectedAuditSale.created_at}`;
                    handleCopyAuditText(report, "full-report");
                  }}
                  className="border-slate-800 bg-slate-900 text-slate-200 hover:bg-slate-800 text-xs gap-1.5"
                >
                  {copiedAuditId === "full-report" ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedAuditId === "full-report" ? "Relatório Copiado!" : "Copiar Relatório"}
                </Button>

                <Button
                  type="button"
                  onClick={() => setAuditModalOpen(false)}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs"
                >
                  Concluir
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ─── Modal de Saque da Dona (Lucro da Plataforma - Taxa Zero) ─── */}
      <Dialog open={ownerWithdrawModalOpen} onOpenChange={setOwnerWithdrawModalOpen}>
        <DialogContent className="sm:max-w-lg border-emerald-500/30 bg-[#0a0f1d] text-white">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg font-bold text-white">
              <Coins className="h-5 w-5 text-emerald-400" />
              Sacar Lucro da Plataforma (MisticPay)
            </DialogTitle>
            <DialogDescription className="text-slate-400 text-xs">
              Transfira seu lucro disponível direto da conta MisticPay Central para seu PIX, com taxa zero (R$ 0,00) e desconto automático do lucro exibido.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleOwnerWithdrawSubmit} className="space-y-4 py-2">
            {/* Resumo de saldos */}
            <div className="rounded-xl border border-slate-800 bg-[#070b14] p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Lucro Disponível p/ Saque:</span>
                <span className="font-mono font-black text-emerald-400 text-sm">
                  {formatBRL(platformProfitCents)}
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-slate-800/80 pt-1.5">
                <span className="text-slate-400">Saldo Disponível MisticPay:</span>
                <span className="font-mono font-bold text-purple-300">
                  {typeof misticBalanceCents === "number" ? formatBRL(misticBalanceCents) : "Consultando..."}
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-slate-800/80 pt-1.5">
                <span className="text-slate-400">Saldo Retido MisticPay (Recebíveis):</span>
                <span className="font-mono font-bold text-amber-300">
                  {typeof misticRetainedBalanceCents === "number" ? formatBRL(misticRetainedBalanceCents) : "Consultando..."}
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-slate-800/80 pt-1.5">
                <span className="text-slate-400">Total Físico MisticPay (Disp. + Retido):</span>
                <span className="font-mono font-bold text-white">
                  {typeof misticTotalBalanceCents === "number" ? formatBRL(misticTotalBalanceCents) : "Consultando..."}
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-slate-800/80 pt-1.5">
                <span className="text-slate-400">Comprometido dos Clientes:</span>
                <span className="font-mono font-semibold text-amber-300">
                  {formatBRL(clientsCommittedCents)}
                </span>
              </div>
              {realCashSurplusCents !== null && (
                <div className="flex items-center justify-between border-t border-slate-800/80 pt-1.5">
                  <span className="text-slate-300 font-medium">Excedente Real Livre (Total − Clientes):</span>
                  <span className={cn("font-mono font-black", realCashSurplusCents >= 0 ? "text-emerald-400" : "text-rose-400")}>
                    {formatBRL(realCashSurplusCents)}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between border-t border-slate-800/80 pt-1.5">
                <span className="text-slate-400">Taxa de Saque (Dona):</span>
                <span className="font-bold text-emerald-400">R$ 0,00 (Isenta)</span>
              </div>
            </div>

            {/* Aviso preventivo caso valor encoste no saldo comprometido dos clientes */}
            {typeof misticBalanceCents === "number" &&
              parseBRLToCents(ownerWithdrawAmountInput) > safeOwnerMaxCents &&
              parseBRLToCents(ownerWithdrawAmountInput) <= physicalOwnerMaxCents && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-950/20 p-3 flex items-start gap-2.5 text-xs text-amber-200">
                  <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    Atenção: o máximo sem tocar no saldo comprometido dos clientes na MisticPay é{" "}
                    <strong>{formatBRL(safeOwnerMaxCents)}</strong> (caso já tenha havido saques manuais direto no app da MisticPay antes).
                  </span>
                </div>
              )}

            {/* Valor */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="ownerWithdrawAmount" className="text-xs font-semibold text-slate-200">
                  Valor do Saque (R$)
                </Label>
                <div className="flex items-center gap-1.5">
                  {[
                    { label: "50%", val: Math.floor(physicalOwnerMaxCents * 0.5) },
                    { label: "Seguro", val: safeOwnerMaxCents },
                    { label: "Máx Lucro", val: physicalOwnerMaxCents },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      disabled={preset.val < 100}
                      onClick={() => setOwnerWithdrawAmountInput((preset.val / 100).toFixed(2).replace(".", ","))}
                      className="px-2 py-0.5 rounded bg-slate-800 hover:bg-emerald-900/60 text-[10px] font-semibold text-slate-300 hover:text-emerald-300 border border-slate-700 disabled:opacity-40 transition-colors"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="relative">
                <span className="absolute left-3 top-2.5 text-sm text-slate-400 font-semibold">R$</span>
                <Input
                  id="ownerWithdrawAmount"
                  placeholder="0,00"
                  value={ownerWithdrawAmountInput}
                  onChange={(e) => setOwnerWithdrawAmountInput(e.target.value)}
                  className="pl-9 font-mono font-bold text-base border-slate-800 bg-[#070b14] text-white"
                  required
                />
              </div>
              {parseBRLToCents(ownerWithdrawAmountInput) >= 100 && (
                <p className="text-[11px] text-emerald-400">
                  Você receberá exatos <strong>{formatBRL(parseBRLToCents(ownerWithdrawAmountInput))}</strong> na sua conta (Taxa R$ 0,00).
                </p>
              )}
            </div>

            {/* Tipo e Chave PIX */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-slate-200">Tipo da Chave</Label>
                <Select value={ownerPixTypeInput} onValueChange={(v: any) => setOwnerPixTypeInput(v)}>
                  <SelectTrigger className="border-slate-800 bg-[#070b14] text-white text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="border-slate-800 bg-[#0a0f1d] text-white">
                    <SelectItem value="cpf">CPF</SelectItem>
                    <SelectItem value="cnpj">CNPJ</SelectItem>
                    <SelectItem value="email">E-mail</SelectItem>
                    <SelectItem value="telefone">Telefone</SelectItem>
                    <SelectItem value="aleatoria">Chave Aleatória</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="sm:col-span-2 space-y-1.5">
                <Label htmlFor="ownerPixKey" className="text-xs font-semibold text-slate-200">
                  Chave PIX de Destino
                </Label>
                <Input
                  id="ownerPixKey"
                  placeholder="Digite sua chave PIX..."
                  value={ownerPixKeyInput}
                  onChange={(e) => setOwnerPixKeyInput(e.target.value)}
                  className="font-mono text-xs border-slate-800 bg-[#070b14] text-white"
                  required
                />
              </div>
            </div>

            {/* Descrição opcional */}
            <div className="space-y-1.5">
              <Label htmlFor="ownerWithdrawDesc" className="text-xs font-semibold text-slate-200">
                Descrição (Opcional)
              </Label>
              <Input
                id="ownerWithdrawDesc"
                placeholder="Ex: Retirada de lucro semanal"
                value={ownerWithdrawDescInput}
                onChange={(e) => setOwnerWithdrawDescInput(e.target.value)}
                className="text-xs border-slate-800 bg-[#070b14] text-white"
              />
            </div>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setOwnerWithdrawModalOpen(false)}
                disabled={submittingOwnerWithdraw}
                className="border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800 text-xs"
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                disabled={submittingOwnerWithdraw || platformProfitCents < 100}
                className="gap-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-xs"
              >
                {submittingOwnerWithdraw ? (
                  <>
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    Enviando PIX na MisticPay...
                  </>
                ) : (
                  <>
                    <Send className="h-3.5 w-3.5" />
                    Confirmar Saque Sem Taxa
                  </>
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ─── Modal de Configuração de Regras de Saque ─── */}
      <Dialog open={rulesModalOpen} onOpenChange={setRulesModalOpen}>
        <DialogContent className="sm:max-w-md border-slate-800 bg-[#0a0f1d] text-white">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg font-bold text-white">
              <Settings2 className="h-5 w-5 text-pink-500" />
              Configurar Regras de Saque da Plataforma
            </DialogTitle>
            <DialogDescription className="text-slate-400 text-xs">
              Defina o valor mínimo de saque dos clientes e a política de cobrança semanal.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveWithdrawalRules} className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="minWithdrawal" className="text-xs font-semibold text-slate-200">
                Valor Mínimo de Saque (R$)
              </Label>
              <div className="relative">
                <span className="absolute left-3 top-2.5 text-sm text-slate-400 font-semibold">R$</span>
                <Input
                  id="minWithdrawal"
                  placeholder="10,00"
                  value={editMinWithdrawalInput}
                  onChange={(e) => setEditMinWithdrawalInput(e.target.value)}
                  className="pl-9 font-semibold text-sm border-slate-800 bg-[#070b14] text-white"
                  required
                />
              </div>
              <p className="text-[11px] text-slate-400">
                Lojistas só poderão solicitar saques a partir desta quantia acumulada na carteira.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="weeklyFree" className="text-xs font-semibold text-slate-200">
                Saques Gratuitos por Semana
              </Label>
              <Input
                id="weeklyFree"
                type="number"
                min="0"
                max="10"
                value={editWeeklyFreeInput}
                onChange={(e) => setEditWeeklyFreeInput(e.target.value)}
                className="font-semibold text-sm border-slate-800 bg-[#070b14] text-white"
                required
              />
              <p className="text-[11px] text-slate-400">
                Quantidade de saques semanais 100% isentos de taxa para o cliente (padrão: 1).
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="withdrawalFee" className="text-xs font-semibold text-slate-200">
                Taxa para Saque Adicional na Semana (R$)
              </Label>
              <div className="relative">
                <span className="absolute left-3 top-2.5 text-sm text-slate-400 font-semibold">R$</span>
                <Input
                  id="withdrawalFee"
                  placeholder="1,00"
                  value={editWithdrawalFeeInput}
                  onChange={(e) => setEditWithdrawalFeeInput(e.target.value)}
                  className="pl-9 font-semibold text-sm border-slate-800 bg-[#070b14] text-white"
                  required
                />
              </div>
              <p className="text-[11px] text-slate-400">
                Cobrada e descontada diretamente do PIX a partir do 2º saque solicitado na mesma semana.
              </p>
            </div>

            <div className="rounded-xl border border-blue-500/20 bg-blue-950/20 p-3 flex items-start gap-2.5 text-xs text-blue-200">
              <Info className="h-4 w-4 text-blue-400 shrink-0 mt-0.5" />
              <span>
                As novas regras são aplicadas imediatamente para todos os lojistas do sistema na próxima solicitação de saque.
              </span>
            </div>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setRulesModalOpen(false)}
                disabled={savingRules}
                className="border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800 text-xs"
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                disabled={savingRules}
                className="gap-2 bg-gradient-to-r from-pink-600 to-rose-600 hover:from-pink-500 hover:to-rose-500 text-white font-semibold text-xs"
              >
                {savingRules ? (
                  <>
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    Salvando...
                  </>
                ) : (
                  <>
                    <Check className="h-3.5 w-3.5" />
                    Salvar Regras de Saque
                  </>
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
