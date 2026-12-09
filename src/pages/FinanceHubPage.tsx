import { lazy } from "react";
import { BarChart3, Wallet, Plug, Clock } from "lucide-react";
import { TabbedHubPage, type HubTabItem } from "@/components/layout/TabbedHubPage";

const FinancePage = lazy(() => import("@/pages/FinancePage"));
const WalletPage = lazy(() => import("@/pages/WalletPage"));
const PaymentsPage = lazy(() => import("@/pages/PaymentsPage"));
const ApprovalsPage = lazy(() => import("@/pages/ApprovalsPage"));

const TABS: HubTabItem[] = [
  { value: "sales", label: "Vendas & Relatórios", icon: BarChart3, Component: FinancePage },
  { value: "wallet", label: "Carteira & Saques", icon: Wallet, Component: WalletPage },
  { value: "gateways", label: "Gateways PIX", icon: Plug, Component: PaymentsPage },
  { value: "approvals", label: "Aprovações", icon: Clock, Component: ApprovalsPage },
];

const FinanceHubPage = () => (
  <TabbedHubPage
    title="Financeiro"
    description="Acompanhe vendas, saldo da carteira, gateways de pagamento e aprovações manuais."
    icon={BarChart3}
    tabs={TABS}
    defaultTab="sales"
    gradientClassName="from-emerald-500/10 via-transparent to-primary/10"
  />
);

export default FinanceHubPage;
