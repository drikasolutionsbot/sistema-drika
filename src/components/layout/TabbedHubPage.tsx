import { Suspense, type ComponentType } from "react";
import { useSearchParams } from "react-router-dom";
import { Loader2, type LucideIcon } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

export interface HubTabItem {
  value: string;
  label: string;
  icon?: LucideIcon;
  Component: ComponentType;
}

interface TabbedHubPageProps {
  title: string;
  description: string;
  icon: LucideIcon;
  tabs: HubTabItem[];
  defaultTab?: string;
  gradientClassName?: string;
}

const HubTabFallback = () => (
  <div className="flex items-center justify-center min-h-[320px] rounded-[24px] border border-white/10 bg-white/[0.02] backdrop-blur-xl">
    <div className="flex flex-col items-center gap-3">
      <Loader2 className="h-6 w-6 animate-spin text-primary" />
      <span className="text-xs text-muted-foreground">Carregando seção...</span>
    </div>
  </div>
);

export const TabbedHubPage = ({
  title,
  description,
  icon: HeaderIcon,
  tabs,
  defaultTab,
  gradientClassName = "from-primary/10 via-transparent to-emerald-500/10",
}: TabbedHubPageProps) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const fallbackTab = defaultTab || tabs[0]?.value || "";
  const requestedTab = searchParams.get("tab") || "";
  const activeTab = tabs.some((t) => t.value === requestedTab) ? requestedTab : fallbackTab;

  const handleTabChange = (nextTab: string) => {
    const sp = new URLSearchParams(searchParams);
    sp.set("tab", nextTab);
    sp.delete("subtab");
    setSearchParams(sp, { replace: true });
  };

  return (
    <div className="space-y-4 sm:space-y-6 animate-fade-in">
      <div className="relative rounded-2xl sm:rounded-[24px] overflow-hidden p-4 sm:p-6 border border-white/10 bg-white/[0.03] backdrop-blur-2xl shadow-xl">
        <div className={cn("absolute inset-0 bg-gradient-to-r", gradientClassName)} />
        <div className="relative z-10 flex items-center gap-3 sm:gap-4">
          <div className="flex h-11 w-11 sm:h-13 sm:w-13 shrink-0 items-center justify-center rounded-xl sm:rounded-2xl bg-primary/15 border border-primary/25 shadow-[0_0_20px_rgba(var(--primary),0.15)]">
            <HeaderIcon className="h-5 w-5 sm:h-6 sm:w-6 text-primary" />
          </div>
          <div className="min-w-0">
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-foreground">
              {title}
            </h1>
            <p className="text-xs sm:text-sm text-muted-foreground mt-0.5 truncate">
              {description}
            </p>
          </div>
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={handleTabChange}>
        <div className="overflow-x-auto scrollbar-none pb-1">
          <TabsList className="bg-white/5 border border-white/10 backdrop-blur-md rounded-2xl inline-flex flex-wrap sm:flex-nowrap gap-1 w-full sm:w-auto justify-start p-1.5 h-auto">
            {tabs.map((tab) => {
              const TabIcon = tab.icon;
              return (
                <TabsTrigger
                  key={tab.value}
                  value={tab.value}
                  className="rounded-xl px-3 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm gap-2 data-[state=active]:bg-primary/20 data-[state=active]:text-primary data-[state=active]:shadow-[0_0_15px_rgba(var(--primary),0.2)]"
                >
                  {TabIcon && <TabIcon className="h-3.5 w-3.5 shrink-0" />}
                  <span>{tab.label}</span>
                </TabsTrigger>
              );
            })}
          </TabsList>
        </div>

        {tabs.map((tab) => (
          <TabsContent key={tab.value} value={tab.value} className="mt-4">
            {activeTab === tab.value && (
              <Suspense fallback={<HubTabFallback />}>
                <tab.Component />
              </Suspense>
            )}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
};
