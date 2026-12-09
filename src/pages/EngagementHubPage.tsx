import { lazy } from "react";
import { Gift, Zap } from "lucide-react";
import { TabbedHubPage, type HubTabItem } from "@/components/layout/TabbedHubPage";

const GiveawaysPage = lazy(() => import("@/pages/GiveawaysPage"));
const AutomationsPage = lazy(() => import("@/pages/AutomationsPage"));

const TABS: HubTabItem[] = [
  { value: "giveaways", label: "Sorteios", icon: Gift, Component: GiveawaysPage },
  { value: "automations", label: "Automações", icon: Zap, Component: AutomationsPage },
];

const EngagementHubPage = () => (
  <TabbedHubPage
    title="Sorteios & Automações"
    description="Crie sorteios no Discord e configure ações automáticas por gatilhos e canais."
    icon={Gift}
    tabs={TABS}
    defaultTab="giveaways"
    gradientClassName="from-amber-500/10 via-transparent to-primary/10"
  />
);

export default EngagementHubPage;
