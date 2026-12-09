import { lazy } from "react";
import { Hash, Users } from "lucide-react";
import { TabbedHubPage, type HubTabItem } from "@/components/layout/TabbedHubPage";

const ChannelsPage = lazy(() => import("@/pages/ChannelsPage"));
const RolesPage = lazy(() => import("@/pages/RolesPage"));

const TABS: HubTabItem[] = [
  { value: "channels", label: "Canais", icon: Hash, Component: ChannelsPage },
  { value: "roles", label: "Cargos", icon: Users, Component: RolesPage },
];

const ServerSetupHubPage = () => (
  <TabbedHubPage
    title="Canais & Cargos"
    description="Defina os canais de vendas, logs e tickets e gerencie cargos automáticos do Discord."
    icon={Hash}
    tabs={TABS}
    defaultTab="channels"
    gradientClassName="from-cyan-500/10 via-transparent to-primary/10"
  />
);

export default ServerSetupHubPage;
