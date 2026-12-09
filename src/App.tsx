// DrikaHub
import { lazy, Suspense } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate, useSearchParams } from "react-router-dom";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import { AdminProvider } from "@/contexts/AdminContext";
import { TenantProvider } from "@/contexts/TenantContext";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { AdminLayout } from "@/components/layout/AdminLayout";
import LoginPage from "./pages/LoginPage";
import AdminLoginPage from "./pages/admin/AdminLoginPage";
import LandingPage from "./pages/LandingPage";
import NotFound from "./pages/NotFound";
import { getTokenSession } from "@/lib/tokenSession";

const ResetPasswordPage = lazy(() => import("./pages/ResetPasswordPage"));
const SignupPage = lazy(() => import("./pages/SignupPage"));
const OnboardingPage = lazy(() => import("./pages/OnboardingPage"));
const TermsPage = lazy(() => import("./pages/TermsPage"));
const PrivacyPage = lazy(() => import("./pages/PrivacyPage"));
const PreviewPage = lazy(() => import("./pages/PreviewPage"));
const VerifyResultPage = lazy(() => import("./pages/VerifyResultPage"));
const VerifyRedirectPage = lazy(() => import("./pages/VerifyRedirectPage"));
const TranscriptPage = lazy(() => import("./pages/TranscriptPage"));

// Admin pages (code-split)
const AdminDashboardPage = lazy(() => import("./pages/admin/AdminDashboardPage"));
const AdminPaymentsPage = lazy(() => import("./pages/admin/AdminPaymentsPage"));
const AdminWalletPage = lazy(() => import("./pages/admin/AdminWalletPage"));
const AdminClientsPage = lazy(() => import("./pages/admin/AdminClientsPage"));
const AdminSupportPage = lazy(() => import("./pages/admin/AdminSupportPage"));
const AdminLandingConfigPage = lazy(() => import("./pages/admin/AdminLandingConfigPage"));
const AdminAnalyticsPage = lazy(() => import("./pages/admin/AdminAnalyticsPage"));
const AdminAuditLogsPage = lazy(() => import("./pages/admin/AdminAuditLogsPage"));
const AdminPermissionsPage = lazy(() => import("./pages/admin/AdminPermissionsPage"));
const AdminMarketplacePage = lazy(() => import("./pages/admin/AdminMarketplacePage"));
const AdminTutorialsPage = lazy(() => import("./pages/admin/AdminTutorialsPage"));
const AdminFeedbacksPage = lazy(() => import("./pages/admin/AdminFeedbacksPage"));
const AdminBotConfigPage = lazy(() => import("./pages/admin/AdminBotConfigPage"));
const AdminGlobalMarketplacePage = lazy(() => import("./pages/admin/AdminGlobalMarketplacePage"));

// Dashboard pages (code-split)
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const AIAssistantPage = lazy(() => import("./pages/AIAssistantPage"));
const WalletLegacyRedirect = () => {
  const [searchParams] = useSearchParams();
  const isPix = searchParams.get("tab") === "pix" || searchParams.get("subtab") === "pix";
  return <Navigate to={isPix ? "/finance?tab=wallet&subtab=pix" : "/finance?tab=wallet"} replace />;
};

const StorePage = lazy(() => import("./pages/StorePage"));
const FinanceHubPage = lazy(() => import("./pages/FinanceHubPage"));
const TicketsPage = lazy(() => import("./pages/TicketsPage"));
const SecurityHubPage = lazy(() => import("./pages/SecurityHubPage"));
const EngagementHubPage = lazy(() => import("./pages/EngagementHubPage"));
const BotHubPage = lazy(() => import("./pages/BotHubPage"));
const ServerSetupHubPage = lazy(() => import("./pages/ServerSetupHubPage"));
const VerifiedMembersPage = lazy(() => import("./pages/VerifiedMembersPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));
const SupportPage = lazy(() => import("./pages/SupportPage"));
const TutorialsPage = lazy(() => import("./pages/TutorialsPage"));

const PageLoader = () => (
  <div className="flex h-screen items-center justify-center bg-background">
    <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
  </div>
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      staleTime: 60 * 1000,
      gcTime: 10 * 60 * 1000,
      retry: 1,
    },
  },
});

const ProtectedRoute = ({ children }: { children: React.ReactNode }) => {
  const { user, loading } = useAuth();
  const tokenSession = getTokenSession();
  if (loading && !tokenSession) return <div className="flex h-screen items-center justify-center bg-background"><div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" /></div>;
  if (!user && !tokenSession) {
    const isAdminRoute = window.location.pathname.startsWith("/admin");
    return <Navigate to={isAdminRoute ? "/admin/login" : "/login"} replace />;
  }
  return <>{children}</>;
};
const PublicRoute = ({ children }: { children: React.ReactNode }) => {
  const { user, loading } = useAuth();
  const tokenSession = getTokenSession();
  const params = new URLSearchParams(window.location.search);
  const forceSwitch = params.get("switch") === "1" || params.get("landing") === "1";
  if (!forceSwitch && tokenSession) return <Navigate to="/dashboard" replace />;
  if (loading) return null;
  if (!forceSwitch && user) return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
};

const AppRoutes = () => (
  <Routes>
    <Route path="/login" element={<PublicRoute><LoginPage /></PublicRoute>} />
    <Route path="/reset-password" element={<ResetPasswordPage />} />
    <Route path="/signup" element={<PublicRoute><SignupPage /></PublicRoute>} />
    <Route path="/termos" element={<TermsPage />} />
    <Route path="/taxas" element={<TermsPage />} />
    <Route path="/privacidade" element={<PrivacyPage />} />
    <Route path="/verify/result" element={<VerifyResultPage />} />
    <Route path="/verify/:slug" element={<VerifyRedirectPage />} />
    <Route path="/admin/login" element={<AdminLoginPage />} />
    <Route path="/onboarding" element={<ProtectedRoute><OnboardingPage /></ProtectedRoute>} />
    <Route path="/" element={<PublicRoute><LandingPage /></PublicRoute>} />
    <Route path="/preview" element={<PreviewPage />} />
    <Route path="/transcript/:channelId" element={<TranscriptPage />} />
    <Route path="/transcript" element={<TranscriptPage />} />

    {/* Admin routes - completely separate */}
    <Route element={<ProtectedRoute><AdminProvider><AdminLayout /></AdminProvider></ProtectedRoute>}>
      <Route path="/admin" element={<AdminDashboardPage />} />
      <Route path="/admin/pagamentos" element={<AdminPaymentsPage />} />
      <Route path="/admin/carteira" element={<AdminWalletPage />} />
      <Route path="/admin/clientes" element={<AdminClientsPage />} />
      <Route path="/admin/suporte" element={<AdminSupportPage />} />
      <Route path="/admin/landing" element={<AdminLandingConfigPage />} />
      <Route path="/admin/analytics" element={<AdminAnalyticsPage />} />
      <Route path="/admin/logs" element={<AdminAuditLogsPage />} />
      <Route path="/admin/permissoes" element={<AdminPermissionsPage />} />
      <Route path="/admin/tutoriais" element={<AdminTutorialsPage />} />
      <Route path="/admin/marketplace" element={<AdminMarketplacePage />} />
      <Route path="/admin/feedbacks" element={<AdminFeedbacksPage />} />

      <Route path="/admin/bot-config" element={<AdminBotConfigPage />} />
      <Route path="/admin/marketplace-global" element={<AdminGlobalMarketplacePage />} />
    </Route>

    {/* Dashboard routes */}
    <Route element={<ProtectedRoute><TenantProvider><DashboardLayout /></TenantProvider></ProtectedRoute>}>
      <Route path="/dashboard" element={<DashboardPage />} />
      <Route path="/ai-assistant" element={<AIAssistantPage />} />
      <Route path="/store" element={<StorePage />} />
      <Route path="/finance" element={<FinanceHubPage />} />
      <Route path="/tickets" element={<TicketsPage />} />
      <Route path="/security" element={<SecurityHubPage />} />
      <Route path="/engagement" element={<EngagementHubPage />} />
      <Route path="/bot-hub" element={<BotHubPage />} />
      <Route path="/server-setup" element={<ServerSetupHubPage />} />
      <Route path="/verified-members" element={<VerifiedMembersPage />} />
      <Route path="/support" element={<SupportPage />} />
      <Route path="/tutorials" element={<TutorialsPage />} />
      <Route path="/settings" element={<SettingsPage />} />

      {/* Legacy redirects preserving bookmarks and notifications */}
      <Route path="/marketplace" element={<Navigate to="/store?tab=marketplace" replace />} />
      <Route path="/coupons" element={<Navigate to="/store?tab=coupons" replace />} />
      <Route path="/wallet" element={<WalletLegacyRedirect />} />
      <Route path="/payments" element={<Navigate to="/finance?tab=gateways" replace />} />
      <Route path="/approvals" element={<Navigate to="/finance?tab=approvals" replace />} />
      <Route path="/welcome" element={<Navigate to="/security?tab=welcome" replace />} />
      <Route path="/verification" element={<Navigate to="/security?tab=verification" replace />} />
      <Route path="/protection" element={<Navigate to="/security?tab=protection" replace />} />
      <Route path="/ecloud" element={<Navigate to="/security?tab=ecloud" replace />} />
      <Route path="/giveaways" element={<Navigate to="/engagement?tab=giveaways" replace />} />
      <Route path="/automations" element={<Navigate to="/engagement?tab=automations" replace />} />
      <Route path="/bot-customization" element={<Navigate to="/bot-hub?tab=bot" replace />} />
      <Route path="/customization" element={<Navigate to="/bot-hub?tab=server" replace />} />
      <Route path="/embeds" element={<Navigate to="/bot-hub?tab=embeds" replace />} />
      <Route path="/dm-templates" element={<Navigate to="/bot-hub?tab=dm-templates" replace />} />
      <Route path="/resources" element={<Navigate to="/bot-hub?tab=modules" replace />} />
      <Route path="/channels" element={<Navigate to="/server-setup?tab=channels" replace />} />
      <Route path="/roles" element={<Navigate to="/server-setup?tab=roles" replace />} />
    </Route>
    <Route path="*" element={<NotFound />} />
  </Routes>
);

import { ThemeProvider } from "next-themes";
import { LanguageProvider } from "@/i18n/LanguageContext";
import { AntiInspectGuard } from "@/components/security/AntiInspectGuard";

const App = () => (
  <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false}>
    <LanguageProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <AntiInspectGuard />
          <Toaster />
          <Sonner />
          <BrowserRouter>
            <AuthProvider>
              <Suspense fallback={<PageLoader />}>
                <AppRoutes />
              </Suspense>
            </AuthProvider>
          </BrowserRouter>
        </TooltipProvider>
      </QueryClientProvider>
    </LanguageProvider>
  </ThemeProvider>
);

export default App;