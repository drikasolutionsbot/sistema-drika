import { useState, useEffect, useCallback } from "react";
import { Plus, Search, ChevronUp, ChevronDown, Package, Loader2, Copy, GripVertical, Trash2, Infinity as InfinityIcon } from "lucide-react";
import TrashIcon from "@/components/ui/trash-icon";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { supabase } from "@/integrations/supabase/client";
import { useTenant } from "@/contexts/TenantContext";
import { toast } from "@/hooks/use-toast";
import { EmojiPicker } from "./EmojiPicker";
import { AddStockModal, parseTxtStockItem } from "./AddStockModal";
import { ProductFeeExplainer } from "./ProductFeeExplainer";

interface AutoMessage {
  id: string;
  content: string;
}

interface ProductField {
  id: string;
  product_id: string;
  tenant_id: string;
  name: string;
  description: string | null;
  emoji: string | null;
  icon_url: string | null;
  banner_url: string | null;
  price_cents: number;
  compare_price_cents: number | null;
  sort_order: number;
  enable_credits: boolean;
  is_subscription: boolean;
  show_stock: boolean;
  show_sold: boolean;
  enable_instructions: boolean;
  require_role_id: string | null;
  min_quantity: number;
  max_quantity: number | null;
  delivery_quantity: number;
  pre_purchase_messages: AutoMessage[];
  post_purchase_messages: AutoMessage[];
}

interface ProductDetailFieldsProps {
  productId: string;
  onFieldsChange?: (fields: ProductField[]) => void;
}

/* ── Field Geral sub-tab ── */
const FieldGeralTab = ({
  field,
  updateField,
}: {
  field: ProductField;
  updateField: (id: string, updates: Partial<ProductField>) => void;
}) => {
  const nameMaxLen = 256;
  const descMaxLen = 1024;
  const [priceDisplay, setPriceDisplay] = useState((field.price_cents / 100).toFixed(2).replace(".", ","));
  const [comparePriceDisplay, setComparePriceDisplay] = useState(
    field.compare_price_cents ? (field.compare_price_cents / 100).toFixed(2).replace(".", ",") : ""
  );

  useEffect(() => {
    setPriceDisplay((field.price_cents / 100).toFixed(2).replace(".", ","));
    setComparePriceDisplay(field.compare_price_cents ? (field.compare_price_cents / 100).toFixed(2).replace(".", ",") : "");
  }, [field.id]);

  return (
    <div className="space-y-5">
      {/* Name + Emoji */}
      <div className="grid grid-cols-1 md:grid-cols-[1fr_180px] gap-4">
        <div className="space-y-2">
          <Label className="text-sm font-bold">
            Nome da Variedade{" "}
            <span className="font-normal text-muted-foreground">
              ({(field.name || "").length}/{nameMaxLen})
            </span>
          </Label>
          <Input
            value={field.name}
            onChange={(e) => {
              if (e.target.value.length <= nameMaxLen) updateField(field.id, { name: e.target.value });
            }}
            className="bg-muted border-border"
          />
        </div>
        <div className="space-y-2">
          <Label className="text-sm font-bold">
            Emoji <span className="font-normal text-muted-foreground">(Opcional)</span>
          </Label>
          <EmojiPicker
            value={field.emoji}
            onChange={(val) => updateField(field.id, { emoji: val })}
          />
        </div>
      </div>

      {/* Description */}
      <div className="space-y-2">
        <Label className="text-sm font-bold">
          Descrição{" "}
          <span className="font-normal text-muted-foreground">
            ({(field.description || "").length}/{descMaxLen})
          </span>
        </Label>
        <Textarea
          value={field.description || ""}
          onChange={(e) => {
            if (e.target.value.length <= descMaxLen) updateField(field.id, { description: e.target.value });
          }}
          placeholder="Descrição da variedade..."
          className="bg-muted border-border min-h-[100px] resize-y"
        />
      </div>

      {/* Price */}
      <div className="space-y-2">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
          <div className="space-y-2">
            <Label className="text-sm font-bold">Preço</Label>
            <Input
              type="text"
              inputMode="decimal"
              placeholder="0,00"
              value={priceDisplay}
              onChange={(e) => setPriceDisplay(e.target.value)}
              onBlur={() => {
                const raw = priceDisplay.replace(/[^0-9.,]/g, "").replace(",", ".");
                const num = parseFloat(raw);
                const cents = isNaN(num) ? 0 : Math.max(0, Math.round(num * 100));
                updateField(field.id, { price_cents: cents });
                setPriceDisplay((cents / 100).toFixed(2).replace(".", ","));
              }}
              className="bg-muted border-border"
            />
          </div>
          <div className="space-y-2">
            <Label className="text-sm font-bold">
              Preço de Comparação <span className="font-normal text-muted-foreground">(Opcional)</span>
            </Label>
            <Input
              type="text"
              inputMode="decimal"
              placeholder="0,00"
              value={comparePriceDisplay}
              onChange={(e) => setComparePriceDisplay(e.target.value)}
              onBlur={() => {
                const raw = comparePriceDisplay.replace(/[^0-9.,]/g, "").replace(",", ".");
                const num = parseFloat(raw);
                if (!raw || isNaN(num) || num <= 0) {
                  updateField(field.id, { compare_price_cents: null });
                  setComparePriceDisplay("");
                } else {
                  const cents = Math.round(num * 100);
                  updateField(field.id, { compare_price_cents: cents });
                  setComparePriceDisplay((cents / 100).toFixed(2).replace(".", ","));
                }
              }}
              className="bg-muted border-border"
            />
          </div>
        </div>
        {(() => {
          const raw = (priceDisplay || "").replace(/[^0-9.,]/g, "").replace(",", ".");
          const num = parseFloat(raw);
          const livePriceCents = isNaN(num) ? field.price_cents : Math.max(0, Math.round(num * 100));
          return livePriceCents <= 0 ? (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 flex items-start gap-2 text-xs text-amber-300">
              <span>⚠️</span>
              <span>
                <strong>Preço R$ 0,00:</strong> qualquer compra nesta variedade será entregue gratuitamente sem gerar cobrança PIX.
              </span>
            </div>
          ) : null;
        })()}
      </div>

      {/* Explicação de taxas & recebimento líquido da variedade */}
      <ProductFeeExplainer
        priceCents={(() => {
          const raw = (priceDisplay || "").replace(/[^0-9.,]/g, "").replace(",", ".");
          const num = parseFloat(raw);
          return isNaN(num) ? (field.price_cents || 0) : Math.round(num * 100);
        })()}
      />

      {/* Toggles */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-bold">Habilitar Créditos</p>
            <p className="text-xs text-muted-foreground">Permitir pagamento com créditos</p>
          </div>
          <Switch
            checked={field.enable_credits}
            onCheckedChange={(val) => updateField(field.id, { enable_credits: val })}
          />
        </div>
      </div>
    </div>
  );
};

/* ── Field Estoque sub-tab ── */
const FieldEstoqueTab = ({
  field,
  tenantId,
  updateField,
  onStockChange,
}: {
  field: ProductField;
  tenantId: string | null;
  updateField: (id: string, updates: Partial<ProductField>) => void;
  onStockChange?: (count: number) => void;
}) => {
  const [stockCount, setStockCount] = useState(0);
  const [infiniteStock, setInfiniteStock] = useState(false);
  const [togglingInfinite, setTogglingInfinite] = useState(false);
  const [loading, setLoading] = useState(true);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [stockItems, setStockItems] = useState<Array<{ id: string; content: string; created_at: string; is_infinite?: boolean }>>([]);
  const [stockSearch, setStockSearch] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [togglingItemId, setTogglingItemId] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);

  const handleToggleItemInfinite = async (item: { id: string; is_infinite?: boolean }) => {
    if (!tenantId) return;
    const nextVal = !item.is_infinite;
    setTogglingItemId(item.id);
    try {
      const { data, error } = await supabase.functions.invoke("manage-product-fields", {
        body: {
          action: "toggle_item_infinite",
          tenant_id: tenantId,
          stock_item_id: item.id,
          infinite_stock: nextVal,
        },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      setStockItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, is_infinite: nextVal } : i)));
      toast({
        title: nextVal ? "Item marcado como Estoque Infinito (∞)! ✅" : "Item voltou ao estoque normal",
      });
    } catch (e: any) {
      toast({ title: "Erro ao atualizar item", description: e.message, variant: "destructive" });
    } finally {
      setTogglingItemId(null);
    }
  };

  const fetchStock = useCallback(async () => {
    if (!tenantId || !field.product_id) return;
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("manage-product-fields", {
        body: { action: "get_stock", tenant_id: tenantId, product_id: field.product_id, field_id: field.id },
      });
      if (!error && !data?.error) {
        const count = data?.stock || 0;
        setStockCount(count);
        setStockItems(data?.items || []);
        if (typeof data?.infinite_stock === "boolean") {
          setInfiniteStock(data.infinite_stock);
        }
        onStockChange?.(count);
      }
    } catch (e) {
      console.error(e);
    }
    setLoading(false);
  }, [tenantId, field.product_id]);

  const handleToggleInfiniteStock = async (checked: boolean) => {
    if (!tenantId) return;
    setTogglingInfinite(true);
    setInfiniteStock(checked);
    try {
      const { data, error } = await supabase.functions.invoke("manage-product-fields", {
        body: {
          action: "set_infinite_stock",
          tenant_id: tenantId,
          product_id: field.product_id,
          field_id: field.id,
          infinite_stock: checked,
        },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      toast({
        title: checked ? `Estoque Infinito (∞) ativado em "${field.name}"! ✅` : `Estoque Infinito desativado em "${field.name}"`,
        description: checked
          ? "Somente esta variedade terá estoque infinito (as outras variedades continuam normais)."
          : "Esta variedade voltou ao consumo normal de estoque por venda.",
      });
    } catch (e: any) {
      setInfiniteStock(!checked);
      toast({ title: "Erro ao alterar Estoque Infinito", description: e.message, variant: "destructive" });
    } finally {
      setTogglingInfinite(false);
    }
  };

  useEffect(() => {
    fetchStock();
  }, [fetchStock]);

  const handleDeleteItem = async (itemId: string) => {
    if (!tenantId) return;
    setDeletingId(itemId);
    try {
      const { error } = await supabase.functions.invoke("manage-product-fields", {
        body: { action: "delete_stock_item", tenant_id: tenantId, stock_item_id: itemId },
      });
      if (!error) {
        setStockItems((prev) => prev.filter((i) => i.id !== itemId));
        setStockCount((prev) => {
          const newCount = prev - 1;
          onStockChange?.(newCount);
          return newCount;
        });
        toast({ title: "Item removido!" });
      }
    } catch (e: any) {
      toast({ title: "Erro ao remover", variant: "destructive" });
    }
    setDeletingId(null);
  };

  const handleClearStock = async () => {
    if (!tenantId) return;
    setClearing(true);
    try {
      const { error } = await supabase.functions.invoke("manage-product-fields", {
        body: { action: "clear_stock", tenant_id: tenantId, product_id: field.product_id, field_id: field.id },
      });
      if (!error) {
        setStockItems([]);
        setStockCount(0);
        onStockChange?.(0);
        toast({ title: "Estoque limpo! ✅" });
      }
    } catch (e: any) {
      toast({ title: "Erro ao limpar estoque", variant: "destructive" });
    }
    setClearing(false);
  };

  const filteredItems = stockSearch
    ? stockItems.filter((i) => i.content.toLowerCase().includes(stockSearch.toLowerCase()))
    : stockItems;

  return (
    <div className="space-y-5">
      {/* Controle de Estoque */}
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <div className="w-0.5 h-5 bg-foreground rounded-full" />
          <h4 className="text-sm font-bold">Controle de Estoque</h4>
        </div>

        <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5">
          <div className="space-y-0.5">
            <p className="text-sm font-bold flex items-center gap-1.5 text-emerald-400">
              <InfinityIcon className="h-4 w-4" />
              Estoque Infinito (∞) somente na variedade "{field.name}"
            </p>
            <p className="text-xs text-muted-foreground">
              Afeta apenas esta variedade específica. Os arquivos .txt ou itens desta variedade serão reenviados em todas as vendas sem esgotar.
            </p>
          </div>
          <Switch
            checked={infiniteStock}
            disabled={togglingInfinite}
            onCheckedChange={handleToggleInfiniteStock}
          />
        </div>

        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-bold">Estoque Fictício</p>
            <p className="text-xs text-muted-foreground">Ativar estoque fictício para esta variedade</p>
          </div>
          <Switch
            checked={field.show_stock}
            onCheckedChange={(val) => updateField(field.id, { show_stock: val })}
          />
        </div>

        {field.show_stock && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
            <div className="space-y-2">
              <Label className="text-xs font-bold">Quantidade mínima</Label>
              <Input
                type="number"
                min={0}
                value={field.min_quantity ?? 1}
                onChange={(e) => updateField(field.id, { min_quantity: parseInt(e.target.value) || 0 })}
                className="bg-muted border-border h-9"
              />
            </div>
            <div className="space-y-2">
              <Label className="text-xs font-bold">Quantidade máxima</Label>
              <Input
                type="number"
                min={0}
                value={field.max_quantity ?? ""}
                onChange={(e) => {
                  const val = e.target.value ? parseInt(e.target.value) : null;
                  updateField(field.id, { max_quantity: val });
                }}
                placeholder="Sem limite"
                className="bg-muted border-border h-9"
              />
            </div>
          </div>
        )}

        <div className="rounded-lg border border-border bg-muted/30 p-3 flex items-start gap-2">
          <span className="text-muted-foreground mt-0.5">ℹ️</span>
          <p className="text-xs text-muted-foreground">
            O estoque fictício permite definir uma quantidade fixa para este campo, independente do estoque real.
          </p>
        </div>
      </div>

      {/* Quantidade por Entrega */}
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <div className="w-0.5 h-5 bg-foreground rounded-full" />
          <h4 className="text-sm font-bold">Quantidade por Entrega</h4>
        </div>
        <div className="space-y-2">
          <Label className="text-xs font-bold">Itens enviados por compra (1 a 500)</Label>
          <Input
            type="number"
            min={1}
            max={500}
            value={field.delivery_quantity}
            onChange={(e) => {
              const parsed = parseInt(e.target.value, 10);
              const clamped = Math.max(1, Math.min(500, isNaN(parsed) ? 1 : parsed));
              updateField(field.id, { delivery_quantity: clamped });
            }}
            className="bg-muted border-border h-9 max-w-[200px]"
          />
          <p className="text-[11px] text-muted-foreground">
            Define quantos itens do estoque serão enviados ao comprador por cada unidade adquirida nesta variação.
          </p>
          {(field.delivery_quantity || 1) > 1 && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 flex items-start gap-2 text-xs text-amber-300">
              <span>⚠️</span>
              <span>
                <strong>Atenção:</strong> cada unidade comprada enviará{" "}
                <strong>{field.delivery_quantity} itens</strong> do estoque automaticamente (ex: 1x compra ={" "}
                {field.delivery_quantity} itens, 2x = {(field.delivery_quantity || 1) * 2} itens).
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Estoque Real */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-0.5 h-5 bg-foreground rounded-full" />
            <h4 className="text-sm font-bold">
              Estoque ({infiniteStock ? `∞ • ${stockCount} fixo(s)` : stockCount})
            </h4>
          </div>
          <div className="flex gap-2">
            {stockCount > 0 && (
              <Button
                variant="outline"
                size="sm"
                className="text-xs h-7 text-destructive hover:text-destructive hover:bg-destructive/10 border-destructive/30"
                onClick={handleClearStock}
                disabled={clearing}
              >
                {clearing ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : <Trash2 className="h-3 w-3 mr-1" />}
                Limpar Tudo
              </Button>
            )}
            <Button variant="outline" size="sm" className="text-xs h-7" onClick={fetchStock}>
              <span className="mr-1">↻</span> Atualizar
            </Button>
          </div>
        </div>

        <Input
          placeholder="Pesquisar item no estoque..."
          value={stockSearch}
          onChange={(e) => setStockSearch(e.target.value)}
          className="bg-muted border-border h-9"
        />

        {loading ? (
          <div className="flex justify-center py-6">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-muted-foreground">
            <Package className="h-8 w-8 mb-2 opacity-30" />
            <p className="text-sm font-medium">{stockSearch ? "Nenhum item encontrado" : "Estoque vazio"}</p>
            <p className="text-xs mt-1">{stockSearch ? "Tente outro termo de busca" : "Adicione itens abaixo"}</p>
          </div>
        ) : (
          <div className="max-h-[300px] overflow-y-auto rounded-lg border border-border divide-y divide-border">
            {filteredItems.map((item) => {
              const parsed = parseTxtStockItem(item.content);
              return (
              <div
                key={item.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2.5 hover:bg-muted/50 transition-colors group"
              >
                <div className="flex-1 min-w-0 flex items-center gap-2 flex-wrap">
                  {parsed.isTxtFile ? (
                    <>
                      <span className="text-xs font-semibold text-primary">📄 {parsed.filename}</span>
                      <span className="text-[10px] text-muted-foreground shrink-0">
                        (Arquivo TXT • {Math.max(1, Math.ceil(parsed.size / 1024))} KB)
                      </span>
                    </>
                  ) : (
                    <p className="text-sm font-mono truncate">{item.content}</p>
                  )}
                  {(item.is_infinite || infiniteStock) && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded border border-emerald-500/40 text-emerald-400 bg-emerald-500/10 shrink-0">
                      ∞ Infinito
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-end gap-1 shrink-0">
                  <Button
                    variant={item.is_infinite ? "default" : "outline"}
                    size="sm"
                    className={`h-7 px-2 text-[11px] gap-1 ${
                      item.is_infinite
                        ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 hover:bg-emerald-500/30"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                    onClick={() => handleToggleItemInfinite(item)}
                    disabled={togglingItemId === item.id}
                  >
                    {togglingItemId === item.id ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <InfinityIcon className="h-3.5 w-3.5" />
                    )}
                    <span>{item.is_infinite ? "Infinito" : "Tornar ∞"}</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 shrink-0 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 text-muted-foreground hover:text-destructive transition-all"
                    onClick={() => handleDeleteItem(item.id)}
                    disabled={deletingId === item.id}
                  >
                    {deletingId === item.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                  </Button>
                </div>
              </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Adicionar Itens */}
      <button
        onClick={() => setAddModalOpen(true)}
        className="w-full rounded-xl border border-border bg-muted/30 p-4 text-sm text-muted-foreground hover:border-foreground/20 hover:text-foreground transition-colors flex items-center justify-center gap-2"
      >
        <Plus className="h-4 w-4" /> Adicionar Itens 📋
      </button>

      {tenantId && (
        <AddStockModal
          open={addModalOpen}
          onOpenChange={setAddModalOpen}
          productId={field.product_id}
          tenantId={tenantId}
          fieldId={field.id}
          initialInfiniteStock={infiniteStock}
          onAdded={() => {
            fetchStock();
            setAddModalOpen(false);
          }}
        />
      )}
    </div>
  );
};

/* ── Field Mensagens Automáticas sub-tab ── */
const FieldMensagensTab = ({
  field,
  updateField,
}: {
  field: ProductField;
  updateField: (id: string, updates: Partial<ProductField>) => void;
}) => {
  const preMessages: AutoMessage[] = Array.isArray(field.pre_purchase_messages) ? field.pre_purchase_messages : [];
  const postMessages: AutoMessage[] = Array.isArray(field.post_purchase_messages) ? field.post_purchase_messages : [];

  const addMessage = (type: "pre" | "post") => {
    const newMsg: AutoMessage = { id: crypto.randomUUID(), content: "" };
    if (type === "pre") {
      updateField(field.id, { pre_purchase_messages: [...preMessages, newMsg] });
    } else {
      updateField(field.id, { post_purchase_messages: [...postMessages, newMsg] });
    }
  };

  const updateMessage = (type: "pre" | "post", msgId: string, content: string) => {
    const list = type === "pre" ? preMessages : postMessages;
    const updated = list.map((m) => (m.id === msgId ? { ...m, content } : m));
    if (type === "pre") {
      updateField(field.id, { pre_purchase_messages: updated });
    } else {
      updateField(field.id, { post_purchase_messages: updated });
    }
  };

  const removeMessage = (type: "pre" | "post", msgId: string) => {
    const list = type === "pre" ? preMessages : postMessages;
    const updated = list.filter((m) => m.id !== msgId);
    if (type === "pre") {
      updateField(field.id, { pre_purchase_messages: updated });
    } else {
      updateField(field.id, { post_purchase_messages: updated });
    }
  };

  const renderMessages = (type: "pre" | "post", messages: AutoMessage[]) => (
    <div className="space-y-2">
      {messages.map((msg, idx) => (
        <div key={msg.id} className="flex items-start gap-2">
          <Textarea
            value={msg.content}
            onChange={(e) => updateMessage(type, msg.id, e.target.value)}
            placeholder={`Mensagem ${idx + 1}...`}
            className="bg-muted border-border min-h-[60px] resize-y text-sm flex-1"
          />
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 mt-1 text-muted-foreground hover:text-destructive"
            onClick={() => removeMessage(type, msg.id)}
          >
            <TrashIcon className="h-4 w-4" />
          </Button>
        </div>
      ))}
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <div className="w-0.5 h-5 bg-foreground rounded-full" />
        <h4 className="text-sm font-bold">Mensagens Automáticas</h4>
      </div>

      {/* Antes da Compra */}
      <div className="space-y-3">
        <div>
          <p className="text-sm font-bold">Mensagens Antes da Compra</p>
          <p className="text-xs text-muted-foreground">
            Selecione as mensagens automáticas que serão enviadas antes da compra deste produto
          </p>
        </div>
        {renderMessages("pre", preMessages)}
        <Button variant="outline" size="sm" className="text-xs" onClick={() => addMessage("pre")}>
          <Plus className="h-3.5 w-3.5 mr-1.5" />
          Adicionar Mensagens
        </Button>
      </div>

      {/* Depois da Compra */}
      <div className="space-y-3">
        <div>
          <p className="text-sm font-bold">Mensagens Depois da Compra</p>
          <p className="text-xs text-muted-foreground">
            Selecione as mensagens automáticas que serão enviadas depois da compra deste produto
          </p>
        </div>
        {renderMessages("post", postMessages)}
        <Button variant="outline" size="sm" className="text-xs" onClick={() => addMessage("post")}>
          <Plus className="h-3.5 w-3.5 mr-1.5" />
          Adicionar Mensagens
        </Button>
      </div>
    </div>
  );
};

/* ── Expanded content for a single field ── */
const FieldExpandedContent = ({
  field,
  tenantId,
  saving,
  updateField,
  saveField,
  deleteField,
}: {
  field: ProductField;
  tenantId: string | null;
  saving: boolean;
  updateField: (id: string, updates: Partial<ProductField>) => void;
  saveField: (field: ProductField) => void;
  deleteField: (id: string) => void;
}) => {
  const [dirty, setDirty] = useState(false);
  const [stockCount, setStockCount] = useState(0);

  const handleUpdate = (id: string, updates: Partial<ProductField>) => {
    updateField(id, updates);
    setDirty(true);
  };

  // Fetch stock count for tab label (per-variation)
  useEffect(() => {
    if (!tenantId || !field.product_id) return;
    supabase.functions.invoke("manage-product-fields", {
      body: { action: "get_stock", tenant_id: tenantId, product_id: field.product_id, field_id: field.id },
    }).then(({ data }) => {
      if (data?.stock !== undefined) setStockCount(data.stock);
    });
  }, [tenantId, field.product_id]);

  return (
    <div className="border-t border-border p-3 sm:p-4">
      <Tabs defaultValue="geral">
        <div className="overflow-x-auto scrollbar-none pb-1 mb-3">
          <TabsList className="bg-muted inline-flex flex-nowrap sm:flex-wrap gap-1 w-max sm:w-auto justify-start h-auto p-1">
            <TabsTrigger value="geral" className="whitespace-nowrap shrink-0 text-xs sm:text-sm">Geral</TabsTrigger>
            <TabsTrigger value="estoque" className="whitespace-nowrap shrink-0 text-xs sm:text-sm">Estoque ({stockCount})</TabsTrigger>
            <TabsTrigger value="mensagens" className="whitespace-nowrap shrink-0 text-xs sm:text-sm">Mensagens Automáticas</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="geral" className="space-y-5">
          <FieldGeralTab field={field} updateField={handleUpdate} />
        </TabsContent>

        <TabsContent value="estoque">
          <FieldEstoqueTab
            field={field}
            tenantId={tenantId}
            updateField={handleUpdate}
            onStockChange={setStockCount}
          />
        </TabsContent>

        <TabsContent value="mensagens">
          <FieldMensagensTab field={field} updateField={handleUpdate} />
        </TabsContent>
      </Tabs>

      {/* Bottom bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-end pt-4 mt-4 border-t border-border gap-2.5 sm:gap-3">
        <span className="text-xs sm:text-sm text-muted-foreground sm:mr-auto">
          {dirty ? "Alterações não salvas" : ""}
        </span>
        <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto">
          <Button
            variant="ghost"
            size="sm"
            className="w-full sm:w-auto"
            onClick={() => setDirty(false)}
          >
            Limpar
          </Button>
          <Button
            size="sm"
            onClick={() => {
              saveField(field);
              setDirty(false);
            }}
            disabled={saving}
            className="w-full sm:w-auto bg-foreground text-background hover:bg-foreground/90"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : null}
            Salvar
          </Button>
        </div>
      </div>
    </div>
  );
};

/* ── Main component ── */
export const ProductDetailFields = ({ productId, onFieldsChange }: ProductDetailFieldsProps) => {
  const { tenantId } = useTenant();
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [fields, setFields] = useState<ProductField[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const fetchFields = useCallback(async () => {
    if (!tenantId || !productId) return;
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("manage-product-fields", {
        body: { action: "list", tenant_id: tenantId, product_id: productId },
      });
      if (error) throw error;
      if (data?.fields) setFields(data.fields);
    } catch (e: any) {
      console.error(e);
    }
    setLoading(false);
  }, [tenantId, productId]);

  useEffect(() => {
    fetchFields();
  }, [fetchFields]);

  useEffect(() => {
    onFieldsChange?.(fields);
  }, [fields]);

  const toggle = (id: string) => setExpandedId(expandedId === id ? null : id);

  const addField = async () => {
    if (!tenantId) return;
    try {
      const { data, error } = await supabase.functions.invoke("manage-product-fields", {
        body: {
          action: "create",
          tenant_id: tenantId,
          product_id: productId,
          field: { name: "Nova Variedade", description: "Descrição da variedade", price_cents: 0, sort_order: fields.length },
        },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      setFields([...fields, data]);
      setExpandedId(data.id);
    } catch (e: any) {
      toast({ title: "Erro ao criar variedade", description: e.message, variant: "destructive" });
    }
  };

  const updateField = (id: string, updates: Partial<ProductField>) => {
    setFields(fields.map((f) => (f.id === id ? { ...f, ...updates } : f)));
  };

  const saveField = async (field: ProductField) => {
    setSaving(true);
    try {
      const { error } = await supabase.functions.invoke("manage-product-fields", {
        body: {
          action: "update",
          tenant_id: tenantId,
          field_id: field.id,
          field: {
            name: field.name,
            description: field.description,
            emoji: field.emoji,
            icon_url: field.icon_url,
            banner_url: field.banner_url,
            price_cents: Math.max(0, Math.round(Number(field.price_cents) || 0)),
            compare_price_cents: field.compare_price_cents,
            enable_credits: field.enable_credits,
            is_subscription: field.is_subscription,
            show_stock: field.show_stock,
            show_sold: field.show_sold,
            enable_instructions: field.enable_instructions,
            require_role_id: field.require_role_id,
            min_quantity: field.min_quantity,
            max_quantity: field.max_quantity,
            delivery_quantity: Math.max(1, Math.min(500, Math.round(Number(field.delivery_quantity) || 1))),
            pre_purchase_messages: field.pre_purchase_messages || [],
            post_purchase_messages: field.post_purchase_messages || [],
          },
        },
      });
      if (error) throw error;
      toast({ title: "Variedade salva! ✅" });
    } catch (e: any) {
      toast({ title: "Erro ao salvar", description: e.message, variant: "destructive" });
    }
    setSaving(false);
  };

  const deleteField = async (id: string) => {
    try {
      const { error } = await supabase.functions.invoke("manage-product-fields", {
        body: { action: "delete", tenant_id: tenantId, field_id: id },
      });
      if (error) throw error;
      setFields(fields.filter((f) => f.id !== id));
      if (expandedId === id) setExpandedId(null);
      toast({ title: "Variedade removida" });
    } catch (e: any) {
      toast({ title: "Erro ao remover variedade", description: e.message, variant: "destructive" });
    }
  };

  const moveField = async (index: number, direction: "up" | "down") => {
    const newIndex = direction === "up" ? index - 1 : index + 1;
    if (newIndex < 0 || newIndex >= fields.length) return;
    const reordered = [...fields];
    [reordered[index], reordered[newIndex]] = [reordered[newIndex], reordered[index]];
    const updated = reordered.map((f, i) => ({ ...f, sort_order: i }));
    setFields(updated);

    // Persist both changed sort_orders
    try {
      await Promise.all([
        supabase.functions.invoke("manage-product-fields", {
          body: { action: "update", tenant_id: tenantId, field_id: updated[index].id, field: { sort_order: index } },
        }),
        supabase.functions.invoke("manage-product-fields", {
          body: { action: "update", tenant_id: tenantId, field_id: updated[newIndex].id, field: { sort_order: newIndex } },
        }),
      ]);
    } catch (e) {
      console.error("Erro ao reordenar", e);
    }
  };

  const duplicateField = async (field: ProductField) => {
    if (!tenantId) return;
    try {
      const { data, error } = await supabase.functions.invoke("manage-product-fields", {
        body: {
          action: "create",
          tenant_id: tenantId,
          product_id: productId,
          field: {
            name: `${field.name} (cópia)`,
            description: field.description,
            emoji: field.emoji,
            price_cents: field.price_cents,
            compare_price_cents: field.compare_price_cents,
            sort_order: fields.length,
          },
        },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      setFields([...fields, data]);
      toast({ title: "Variedade duplicada!" });
    } catch (e: any) {
      toast({ title: "Erro ao duplicar", description: e.message, variant: "destructive" });
    }
  };

  const filtered = fields.filter((f) =>
    f.name.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-4">
      {/* Search */}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          placeholder="Pesquisar variedades..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="pl-9 bg-muted border-border"
        />
      </div>

      {/* Add button */}
      <button
        onClick={addField}
        className="w-full rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground hover:border-foreground/20 hover:text-foreground transition-colors flex items-center justify-center gap-2"
      >
        Adicionar Variedade <Plus className="h-4 w-4" />
      </button>

      {/* Fields list */}
      {loading ? (
        <div className="flex justify-center py-8">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : filtered.length > 0 ? (
        <div className="space-y-2">
          <h4 className="text-sm font-bold">Variedades</h4>
          {filtered.map((field, idx) => {
            const isExpanded = expandedId === field.id;
            const realIndex = fields.findIndex((f) => f.id === field.id);
            return (
              <div key={field.id} className="rounded-xl border border-border bg-card overflow-hidden">
                {/* Header */}
                <div className="flex items-center">
                  <div className="flex flex-col items-center px-1 gap-0.5">
                    <button
                      onClick={() => moveField(realIndex, "up")}
                      disabled={realIndex === 0}
                      className="p-0.5 text-muted-foreground hover:text-foreground transition-colors disabled:opacity-20 disabled:cursor-not-allowed"
                    >
                      <ChevronUp className="h-3.5 w-3.5" />
                    </button>
                    <GripVertical className="h-3.5 w-3.5 text-muted-foreground/40" />
                    <button
                      onClick={() => moveField(realIndex, "down")}
                      disabled={realIndex === fields.length - 1}
                      className="p-0.5 text-muted-foreground hover:text-foreground transition-colors disabled:opacity-20 disabled:cursor-not-allowed"
                    >
                      <ChevronDown className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <button
                    onClick={() => toggle(field.id)}
                    className="flex-1 flex items-center gap-3 px-2 py-3 hover:bg-muted/50 transition-colors"
                  >
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted shrink-0 text-lg overflow-hidden">
                      {field.icon_url ? (
                        <img src={field.icon_url} alt={field.name} className="h-8 w-8 object-cover rounded-lg" />
                      ) : field.emoji ? field.emoji : <Package className="h-4 w-4 text-muted-foreground" />}
                    </div>
                    <div className="text-left min-w-0 flex-1">
                      <p className="text-sm font-bold">{field.name}</p>
                      <p className="text-xs text-muted-foreground truncate">{field.description}</p>
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-emerald-400">
                          R$ {(field.price_cents / 100).toFixed(2).replace(".", ",")}
                        </span>
                        {field.compare_price_cents && field.compare_price_cents > 0 && (
                          <span className="text-xs text-muted-foreground line-through">
                            R$ {(field.compare_price_cents / 100).toFixed(2).replace(".", ",")}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>

                  {/* Action buttons */}
                  <div className="flex items-center gap-0.5 sm:gap-1 px-1.5 sm:px-3 shrink-0">
                    <button
                      onClick={() => toggle(field.id)}
                      className="p-1.5 text-muted-foreground hover:text-foreground transition-colors"
                    >
                      {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    </button>
                    <button
                      onClick={() => duplicateField(field)}
                      className="p-1.5 text-muted-foreground hover:text-foreground transition-colors"
                      title="Duplicar"
                    >
                      <Copy className="h-4 w-4" />
                    </button>
                    <button
                      onClick={() => deleteField(field.id)}
                      className="p-1.5 text-destructive hover:text-destructive/80 transition-colors"
                      title="Excluir"
                    >
                      <TrashIcon className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Expanded content */}
                {isExpanded && (
                  <FieldExpandedContent
                    field={field}
                    tenantId={tenantId}
                    saving={saving}
                    updateField={updateField}
                    saveField={saveField}
                    deleteField={deleteField}
                  />
                )}
              </div>
            );
          })}
        </div>
      ) : fields.length === 0 ? (
        <div className="text-center py-8 text-muted-foreground">
          <p className="text-sm">Nenhuma variedade adicionada ainda</p>
          <p className="text-xs mt-1">Variedades são opções do produto (ex: 30 dias, 90 dias, 1 mês)</p>
        </div>
      ) : (
        <div className="text-center py-8 text-muted-foreground">
          <p className="text-sm">Nenhuma variedade encontrada</p>
        </div>
      )}
    </div>
  );
};
