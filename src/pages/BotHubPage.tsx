import { lazy } from "react";
import { Bot, Palette, LayoutTemplate, Mail, Puzzle } from "lucide-react";
import { TabbedHubPage, type HubTabItem } from "@/components/layout/TabbedHubPage";

const BotCustomizationPage = lazy(() => import("@/pages/BotCustomizationPage"));
const CustomizationPage = lazy(() => import("@/pages/CustomizationPage"));
const EmbedsPage = lazy(() => import("@/pages/EmbedsPage"));
const DmTemplatesPage = lazy(() => import("@/pages/DmTemplatesPage"));
const ModulesTab = lazy(() =>
  import("@/components/resources/ModulesTab").then((m) => ({ default: m.ModulesTab }))
);

const TABS: HubTabItem[] = [
  { value: "bot", label: "Perfil do Bot", icon: Bot, Component: BotCustomizationPage },
  { value: "server", label: "Servidor & Status", icon: Palette, Component: CustomizationPage },
  { value: "embeds", label: "Embeds", icon: LayoutTemplate, Component: EmbedsPage },
  { value: "dm-templates", label: "Mensagens DM", icon: Mail, Component: DmTemplatesPage },
  { value: "modules", label: "Módulos", icon: Puzzle, Component: ModulesTab },
];

const BotHubPage = () => (
  <TabbedHubPage
    title="Bot & Mensagens"
    description="Personalize identidade do bot, aparência do servidor, embeds e templates enviados na DM."
    icon={Bot}
    tabs={TABS}
    defaultTab="bot"
    gradientClassName="from-indigo-500/10 via-transparent to-primary/10"
  />
);

export default BotHubPage;
