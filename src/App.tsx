// DrikaHub
import { lazy, Suspense } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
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
const StorePage = lazy(() => import("./pages/StorePage"));
const MarketplacePage = lazy(() => import("./pages/MarketplacePage"));
const ChannelsPage = lazy(() => import("./pages/ChannelsPage"));
const CouponsPage = lazy(() => import("./pages/CouponsPage"));
const PaymentsPage = lazy(() => import("./pages/PaymentsPage"));
const TicketsPage = lazy(() => import("./pages/TicketsPage"));
const FinancePage = lazy(() => import("./pages/FinancePage"));
const WalletPage = lazy(() => import("./pages/WalletPage"));
const ApprovalsPage = lazy(() => import("./pages/ApprovalsPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));
const CustomizationPage = lazy(() => import("./pages/CustomizationPage"));
const BotCustomizationPage = lazy(() => import("./pages/BotCustomizationPage"));
const ResourcesPage = lazy(() => import("./pages/ResourcesPage"));
const RolesPage = lazy(() => import("./pages/RolesPage"));
const WelcomePage = lazy(() => import("./pages/WelcomePage"));
const AutomationsPage = lazy(() => import("./pages/AutomationsPage"));
const ProtectionPage = lazy(() => import("./pages/ProtectionPage"));
const VerificationPage = lazy(() => import("./pages/VerificationPage"));
const VerifiedMembersPage = lazy(() => import("./pages/VerifiedMembersPage"));
const ECloudPage = lazy(() => import("./pages/ECloudPage"));
const SupportPage = lazy(() => import("./pages/SupportPage"));
const TutorialsPage = lazy(() => import("./pages/TutorialsPage"));
const GiveawaysPage = lazy(() => import("./pages/GiveawaysPage"));
const EmbedsPage = lazy(() => import("./pages/EmbedsPage"));
const DmTemplatesPage = lazy(() => import("./pages/DmTemplatesPage"));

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
      <Route path="/marketplace" element={<MarketplacePage />} />
      <Route path="/channels" element={<ChannelsPage />} />
      <Route path="/coupons" element={<CouponsPage />} />

      <Route path="/payments" element={<PaymentsPage />} />
      <Route path="/tickets" element={<TicketsPage />} />
      <Route path="/finance" element={<FinancePage />} />
      <Route path="/wallet" element={<WalletPage />} />
      <Route path="/approvals" element={<ApprovalsPage />} />
      <Route path="/settings" element={<SettingsPage />} />
      <Route path="/customization" element={<CustomizationPage />} />
      <Route path="/bot-customization" element={<BotCustomizationPage />} />
      <Route path="/resources" element={<ResourcesPage />} />
      <Route path="/roles" element={<RolesPage />} />
      <Route path="/welcome" element={<WelcomePage />} />
      <Route path="/automations" element={<AutomationsPage />} />
      <Route path="/protection" element={<ProtectionPage />} />
      <Route path="/verification" element={<VerificationPage />} />
      <Route path="/verified-members" element={<VerifiedMembersPage />} />
      <Route path="/ecloud" element={<ECloudPage />} />
      <Route path="/support" element={<SupportPage />} />
      <Route path="/tutorials" element={<TutorialsPage />} />
      <Route path="/giveaways" element={<GiveawaysPage />} />
      <Route path="/embeds" element={<EmbedsPage />} />
      <Route path="/dm-templates" element={<DmTemplatesPage />} />
    </Route>
    <Route path="*" element={<NotFound />} />
  </Routes>
);

import { ThemeProvider } from "next-themes";
import { LanguageProvider } from "@/i18n/LanguageContext";

const App = () => (
  <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false}>
    <LanguageProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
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