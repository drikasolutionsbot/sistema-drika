import { useState, useEffect, lazy, Suspense } from "react";
import { useSearchParams } from "react-router-dom";
import { Package, Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import StoreGeneralSettings from "@/components/store/StoreGeneralSettings";
import StoreCheckoutSettings from "@/components/store/StoreCheckoutSettings";
import StoreCartSettings from "@/components/store/StoreCartSettings";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ProductList } from "@/components/store/ProductList";
import { ProductDetail } from "@/components/store/ProductDetail";
import { ProductSelectModal } from "@/components/store/ProductSelectModal";
import { CategoryManager, type Category } from "@/components/store/CategoryManager";
import CouponsPage from "@/pages/CouponsPage";

const MarketplacePage = lazy(() => import("@/pages/MarketplacePage"));
const STORE_TABS = new Set(["products", "categories", "general", "cart", "checkout", "coupons", "marketplace"]);
import { supabase } from "@/integrations/supabase/client";
import { useTenant } from "@/contexts/TenantContext";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";

interface Product {
  id: string;
  name: string;
  type: string;
  price_cents: number;
  compare_price_cents?: number | null;
  stock: number | null;
  active: boolean;
  description: string | null;
  icon_url?: string | null;
  banner_url?: string | null;
  auto_delivery?: boolean;
  infinite_stock?: boolean;
  category_id?: string | null;
  enable_credits?: boolean;
  show_stock?: boolean;
  show_sold?: boolean;
  enable_instructions?: boolean;
  role_id?: string | null;
  button_style?: import("@/components/discord/DiscordButtonStylePicker").DiscordButtonStyle;
  embed_config?: Record<string, unknown>;
  position?: number;
}

const StorePage = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab") || "products";
  const activeTab = STORE_TABS.has(rawTab) ? rawTab : "products";
  const [search, setSearch] = useState("");
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [selectModalOpen, setSelectModalOpen] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const { tenantId, tenant } = useTenant();
  const queryClient = useQueryClient();

  const { data: products = [], isLoading } = useQuery<Product[]>({
    queryKey: ["products", tenantId],
    queryFn: async () => {
      if (!tenantId) return [];
      const { data, error } = await supabase.functions.invoke("manage-products", {
        body: { action: "list", tenant_id: tenantId },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      return data ?? [];
    },
    enabled: !!tenantId,
  });

  const { data: fieldCounts = {} } = useQuery<Record<string, number>>({
    queryKey: ["product-field-counts", tenantId],
    queryFn: async () => {
      if (!tenantId) return {};
      const { data, error } = await supabase.functions.invoke("manage-product-fields", {
        body: { action: "count_by_product", tenant_id: tenantId },
      });
      if (error || data?.error) return {};
      return data ?? {};
    },
    enabled: !!tenantId,
  });

  useEffect(() => {
    if (!tenantId) return;
    supabase.functions.invoke("manage-categories", {
      body: { action: "list", tenant_id: tenantId },
    }).then(({ data, error }) => {
      if (!error && !data?.error) setCategories(data || []);
    });
  }, [tenantId]);

  const handleSave = async (product: Product): Promise<boolean> => {
    const { data, error } = await supabase.functions.invoke("manage-products", {
      body: {
        action: "update",
        tenant_id: tenantId,
        product_id: product.id,
        product: {
          name: product.name,
          description: product.description,
          price_cents: product.price_cents,
          compare_price_cents: product.compare_price_cents,
          type: product.type,
          active: product.active,
          icon_url: product.icon_url,
          banner_url: product.banner_url,
          auto_delivery: product.auto_delivery,
          infinite_stock: Boolean(product.infinite_stock),
          category_id: product.category_id,
          enable_credits: product.enable_credits,
          show_stock: product.show_stock,
          show_sold: product.show_sold,
          enable_instructions: product.enable_instructions,
          button_style: product.button_style,
          embed_config: product.embed_config,
          role_id: product.role_id,
          payment_provider_key: (product as any).payment_provider_key ?? null,
          language: (product as any).language ?? null,
          currency: (product as any).currency ?? "BRL",
        },
      },
    });

    if (error || data?.error) {
      toast({ title: "Erro ao salvar", description: error?.message || data?.error, variant: "destructive" });
      return false;
    }

    toast({ title: "Produto salvo com sucesso!" });
    setSelectedProduct(data as Product);
    await queryClient.invalidateQueries({ queryKey: ["products"] });
    return true;
  };

  const handleNewProduct = () => setSelectModalOpen(true);

  const handleSelectProduct = (product: Product) => {
    setSelectedProduct(product);
    setSelectModalOpen(false);
  };

  const handleCreateNew = async () => {
    if (!tenantId) return;
    const { data, error } = await supabase.functions.invoke("manage-products", {
      body: { action: "create", tenant_id: tenantId },
    });

    if (error || data?.error) {
      toast({ title: "Erro ao criar produto", description: error?.message || data?.error, variant: "destructive" });
    } else {
      queryClient.invalidateQueries({ queryKey: ["products"] });
      setSelectedProduct(data as Product);
      setSelectModalOpen(false);
    }
  };

  const handleDelete = async (productId: string) => {
    if (!tenantId) return;
    const { data, error } = await supabase.functions.invoke("manage-products", {
      body: { action: "delete", tenant_id: tenantId, product_id: productId },
    });
    if (error || data?.error) {
      toast({ title: "Erro ao excluir produto", description: error?.message || data?.error, variant: "destructive" });
    } else {
      setSelectedProduct(null);
      queryClient.invalidateQueries({ queryKey: ["products"] });
      toast({ title: "Produto excluído!" });
    }
  };

  const handleDuplicateProduct = async (product: Product) => {
    if (!tenantId) return;
    toast({ title: "Duplicando produto..." });
    const { data, error } = await supabase.functions.invoke("manage-products", {
      body: { action: "duplicate", tenant_id: tenantId, product_id: product.id },
    });
    
    if (error || data?.error) {
      toast({ title: "Erro ao duplicar", description: error?.message || data?.error, variant: "destructive" });
    } else {
      toast({ title: "Produto duplicado com sucesso!" });
      queryClient.invalidateQueries({ queryKey: ["products"] });
      setSelectedProduct(data as Product);
    }
  };

  const handleToggleInfiniteProduct = async (product: Product) => {
    if (!tenantId) return;
    const nextInfinite = !product.infinite_stock;
    const { data, error } = await supabase.functions.invoke("manage-product-fields", {
      body: {
        action: "set_infinite_stock",
        tenant_id: tenantId,
        product_id: product.id,
        infinite_stock: nextInfinite,
      },
    });
    if (error || data?.error) {
      toast({ title: "Erro ao atualizar estoque infinito", description: error?.message || data?.error, variant: "destructive" });
      return;
    }
    toast({
      title: nextInfinite
        ? `Estoque Infinito (∞) ativado em "${product.name}"! ✅`
        : `Estoque Infinito desativado em "${product.name}"`,
    });
    if (selectedProduct?.id === product.id) {
      setSelectedProduct({ ...selectedProduct, infinite_stock: nextInfinite });
    }
    await queryClient.invalidateQueries({ queryKey: ["products"] });
  };

  const handleMove = async (product: Product, direction: "up" | "down") => {
    if (!tenantId) return;
    // Usamos a lista completa para reordenar, ignorando filtros atuais de categoria/busca para evitar bagunça
    const currentIndex = products.findIndex((p) => p.id === product.id);
    if (currentIndex === -1) return;
    
    const targetIndex = direction === "up" ? currentIndex - 1 : currentIndex + 1;
    if (targetIndex < 0 || targetIndex >= products.length) return;

    const targetProduct = products[targetIndex];
    
    const newProducts = [...products];
    newProducts[currentIndex] = targetProduct;
    newProducts[targetIndex] = product;
    
    const updates = newProducts.map((p, idx) => ({ id: p.id, position: idx }));
    
    queryClient.setQueryData(["products", tenantId], newProducts);

    const { error, data } = await supabase.functions.invoke("manage-products", {
      body: { action: "reorder", tenant_id: tenantId, updates },
    });

    if (error || data?.error) {
      toast({ title: "Erro ao reordenar", description: error?.message || data?.error, variant: "destructive" });
      queryClient.invalidateQueries({ queryKey: ["products"] });
    }
  };

  return (
    <div className="relative min-h-[calc(100vh-100px)]">
      {/* Ambient background blobs to make glassmorphism visible */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none -z-10">
        <div className="absolute top-[-5%] left-[-5%] w-[40%] h-[40%] bg-primary/20 rounded-full blur-[120px] opacity-70" />
        <div className="absolute bottom-[-5%] right-[-5%] w-[50%] h-[50%] bg-emerald-500/10 rounded-full blur-[120px] opacity-70" />
        <div className="absolute top-[30%] left-[60%] w-[30%] h-[30%] bg-blue-500/15 rounded-full blur-[120px] opacity-60" />
      </div>

      <div className="space-y-4 sm:space-y-6 animate-fade-in relative z-0">
        <div className="relative rounded-2xl sm:rounded-[24px] overflow-hidden p-4 sm:p-6 pb-4 sm:pb-5 border border-white/10 bg-white/[0.03] backdrop-blur-2xl shadow-2xl">
          <div className="absolute inset-0 bg-gradient-to-r from-primary/10 via-transparent to-emerald-500/10" />
          <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
            <div className="flex items-center gap-3 sm:gap-4 min-w-0">
              <div className="flex h-11 w-11 sm:h-14 sm:w-14 shrink-0 items-center justify-center rounded-xl sm:rounded-[18px] bg-primary/10 border border-primary/20 shadow-[0_0_20px_rgba(var(--primary),0.15)]">
                <Package className="h-5 w-5 sm:h-7 sm:w-7 text-primary" />
              </div>
              <div className="min-w-0">
                <h1 className="font-display text-xl sm:text-3xl font-bold tracking-tight text-white/95">Loja</h1>
                <p className="text-xs sm:text-sm text-muted-foreground/80 font-medium truncate">
                  Configure a loja da <strong>{tenant?.name || "..."}</strong>.
                </p>
              </div>
            </div>
            <Button
              onClick={handleNewProduct}
              size="sm"
              className="w-full sm:w-auto gap-2 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 shadow-lg shrink-0"
            >
              <Plus className="h-4 w-4" />
              Novo Produto
            </Button>
          </div>
        </div>

      <Tabs
        value={activeTab}
        onValueChange={(nextTab) => {
          const sp = new URLSearchParams(searchParams);
          sp.set("tab", nextTab);
          setSearchParams(sp, { replace: true });
        }}
      >
        <div className="overflow-x-auto scrollbar-none pb-1">
          <TabsList className="bg-white/5 border border-white/10 backdrop-blur-md rounded-2xl inline-flex flex-nowrap sm:flex-wrap gap-1 w-max sm:w-auto justify-start p-1.5 h-auto">
            <TabsTrigger value="products" className="whitespace-nowrap shrink-0 rounded-xl px-3 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm data-[state=active]:bg-primary/20 data-[state=active]:text-primary data-[state=active]:shadow-[0_0_15px_rgba(var(--primary),0.2)]">Produtos</TabsTrigger>
            <TabsTrigger value="categories" className="whitespace-nowrap shrink-0 rounded-xl px-3 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm data-[state=active]:bg-primary/20 data-[state=active]:text-primary data-[state=active]:shadow-[0_0_15px_rgba(var(--primary),0.2)]">Categorias</TabsTrigger>
            <TabsTrigger value="general" className="whitespace-nowrap shrink-0 rounded-xl px-3 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm data-[state=active]:bg-primary/20 data-[state=active]:text-primary data-[state=active]:shadow-[0_0_15px_rgba(var(--primary),0.2)]">Geral</TabsTrigger>
            <TabsTrigger value="cart" className="whitespace-nowrap shrink-0 rounded-xl px-3 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm data-[state=active]:bg-primary/20 data-[state=active]:text-primary data-[state=active]:shadow-[0_0_15px_rgba(var(--primary),0.2)]">Carrinho</TabsTrigger>
            <TabsTrigger value="checkout" className="whitespace-nowrap shrink-0 rounded-xl px-3 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm data-[state=active]:bg-primary/20 data-[state=active]:text-primary data-[state=active]:shadow-[0_0_15px_rgba(var(--primary),0.2)]">Checkout</TabsTrigger>
            <TabsTrigger value="coupons" className="whitespace-nowrap shrink-0 rounded-xl px-3 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm data-[state=active]:bg-primary/20 data-[state=active]:text-primary data-[state=active]:shadow-[0_0_15px_rgba(var(--primary),0.2)]">Cupons</TabsTrigger>
            <TabsTrigger value="marketplace" className="whitespace-nowrap shrink-0 rounded-xl px-3 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm data-[state=active]:bg-primary/20 data-[state=active]:text-primary data-[state=active]:shadow-[0_0_15px_rgba(var(--primary),0.2)]">Marketplace</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="products" className="mt-4">
          <div className="rounded-2xl sm:rounded-[24px] border border-white/10 bg-white/[0.03] backdrop-blur-2xl overflow-hidden lg:h-[calc(100vh-190px)] lg:min-h-[600px] shadow-2xl relative">
            <div className="absolute top-0 right-0 w-64 h-64 bg-primary/10 rounded-full blur-3xl -z-10 translate-x-1/3 -translate-y-1/3" />
            <div className="grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)] lg:h-full relative z-10">
              {/* Em mobile, esconde a lista quando um produto está selecionado */}
              <div className={selectedProduct ? "hidden lg:block lg:h-full min-h-0 lg:overflow-hidden" : "block lg:h-full min-h-0 lg:overflow-hidden"}>
                  <ProductList
                  products={products}
                  isLoading={isLoading}
                  search={search}
                  onSearchChange={setSearch}
                  selectedId={selectedProduct?.id ?? null}
                  onSelect={setSelectedProduct}
                  onNewProduct={handleNewProduct}
                  categories={categories}
                  selectedCategoryId={selectedCategoryId}
                  onCategoryChange={setSelectedCategoryId}
                  fieldCounts={fieldCounts}
                  onDuplicate={handleDuplicateProduct}
                  onToggleInfinite={handleToggleInfiniteProduct}
                  onMoveUp={(p) => handleMove(p, "up")}
                  onMoveDown={(p) => handleMove(p, "down")}
                />
              </div>

              <div className={selectedProduct ? "block lg:h-full min-h-0 lg:overflow-hidden" : "hidden lg:block lg:h-full min-h-0 lg:overflow-hidden"}>
                {selectedProduct ? (
                  <ProductDetail
                    key={selectedProduct.id}
                    product={selectedProduct}
                    onBack={() => setSelectedProduct(null)}
                    onSave={handleSave}
                    onDelete={handleDelete}
                    categories={categories}
                    onProductUpdated={(updates) => {
                      setSelectedProduct((prev) => (prev ? { ...prev, ...updates } : prev));
                      queryClient.invalidateQueries({ queryKey: ["products"] });
                    }}
                  />
                ) : (
                  <div className="hidden lg:flex flex-col items-center justify-center h-full text-muted-foreground p-12">
                    <Package className="h-16 w-16 mb-4 opacity-20" />
                    <p className="text-lg font-medium">Selecione um produto</p>
                    <p className="text-sm mt-1">Escolha um produto da lista para editar</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="categories" className="mt-4">
          <div className="rounded-2xl sm:rounded-[24px] border border-white/10 bg-white/[0.03] backdrop-blur-2xl p-3.5 sm:p-6 shadow-2xl relative overflow-hidden">
            <div className="absolute top-0 right-0 w-64 h-64 bg-primary/10 rounded-full blur-3xl -z-10 translate-x-1/3 -translate-y-1/3" />
            <div className="relative z-10">
              <CategoryManager
                categories={categories}
                onCategoriesChange={setCategories}
              />
            </div>
          </div>
        </TabsContent>

        <TabsContent value="general" className="mt-4">
          <div className="rounded-2xl sm:rounded-[24px] border border-white/10 bg-white/[0.03] backdrop-blur-2xl p-3.5 sm:p-6 shadow-2xl relative overflow-hidden">
            <div className="absolute top-0 right-0 w-64 h-64 bg-primary/10 rounded-full blur-3xl -z-10 translate-x-1/3 -translate-y-1/3" />
            <div className="relative z-10">
              <StoreGeneralSettings />
            </div>
          </div>
        </TabsContent>

        <TabsContent value="cart" className="mt-4">
          <div className="max-w-4xl">
            <StoreCartSettings />
          </div>
        </TabsContent>

        <TabsContent value="checkout" className="mt-4">
          <div className="rounded-2xl sm:rounded-[24px] border border-white/10 bg-white/[0.03] backdrop-blur-2xl p-3.5 sm:p-6 shadow-2xl relative overflow-hidden">
            <div className="absolute top-0 right-0 w-64 h-64 bg-emerald-500/10 rounded-full blur-3xl -z-10 translate-x-1/3 -translate-y-1/3" />
            <div className="relative z-10">
              <StoreCheckoutSettings />
            </div>
          </div>
        </TabsContent>

        <TabsContent value="coupons" className="mt-4">
          <div className="rounded-2xl sm:rounded-[24px] border border-white/10 bg-white/[0.03] backdrop-blur-2xl p-3.5 sm:p-6 shadow-2xl relative overflow-hidden">
            <div className="absolute top-0 right-0 w-64 h-64 bg-primary/10 rounded-full blur-3xl -z-10 translate-x-1/3 -translate-y-1/3" />
            <div className="relative z-10">
              <CouponsPage />
            </div>
          </div>
        </TabsContent>

        <TabsContent value="marketplace" className="mt-4">
          {activeTab === "marketplace" && (
            <Suspense
              fallback={
                <div className="flex items-center justify-center min-h-[280px] rounded-[24px] border border-white/10 bg-white/[0.03]">
                  <Loader2 className="h-6 w-6 animate-spin text-primary" />
                </div>
              }
            >
              <MarketplacePage />
            </Suspense>
          )}
        </TabsContent>
      </Tabs>

      <ProductSelectModal
        open={selectModalOpen}
        onOpenChange={setSelectModalOpen}
        products={products}
        onSelect={handleSelectProduct}
        onCreateNew={handleCreateNew}
      />
      </div>
    </div>
  );
};

export default StorePage;
