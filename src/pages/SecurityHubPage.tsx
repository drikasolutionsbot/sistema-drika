import { lazy } from "react";
import { Shield, ShieldCheck, Cloud, Sparkles } from "lucide-react";
import { TabbedHubPage, type HubTabItem } from "@/components/layout/TabbedHubPage";

const WelcomePage = lazy(() => import("@/pages/WelcomePage"));
const VerificationPage = lazy(() => import("@/pages/VerificationPage"));
const ProtectionPage = lazy(() => import("@/pages/ProtectionPage"));
const ECloudPage = lazy(() => import("@/pages/ECloudPage"));

const TABS: HubTabItem[] = [
  { value: "welcome", label: "Boas-vindas", icon: Sparkles, Component: WelcomePage },
  { value: "verification", label: "Verificação", icon: ShieldCheck, Component: VerificationPage },
  { value: "protection", label: "Proteção Anti-Raid", icon: Shield, Component: ProtectionPage },
  { value: "ecloud", label: "eCloud & Backup", icon: Cloud, Component: ECloudPage },
];

const SecurityHubPage = () => (
  <TabbedHubPage
    title="Segurança & eCloud"
    description="Configure recepção de novos membros, verificação OAuth2, proteção anti-raid e eCloud."
    icon={Shield}
    tabs={TABS}
    defaultTab="welcome"
    gradientClassName="from-blue-500/10 via-transparent to-primary/10"
  />
);

export default SecurityHubPage;
