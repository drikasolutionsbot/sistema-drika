import { Search, Plus, Package, Filter, MoreVertical, Copy, ArrowUp, ArrowDown, Infinity as InfinityIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface Category {
  id: string;
  name: string;
}

interface Product {
  id: string;
  name: string;
  type: string;
  price_cents: number;
  compare_price_cents?: number | null;
  stock: number | null;
  infinite_stock?: boolean;
  active: boolean;
  description: string | null;
  category_id?: string | null;
  position?: number;
}

interface ProductListProps {
  products: Product[];
  isLoading: boolean;
  search: string;
  onSearchChange: (value: string) => void;
  selectedId: string | null;
  onSelect: (product: Product) => void;
  onNewProduct: () => void;
  categories?: Category[];
  selectedCategoryId?: string | null;
  onCategoryChange?: (id: string | null) => void;
  fieldCounts?: Record<string, number>;
  onDuplicate?: (product: Product) => void;
  onToggleInfinite?: (product: Product) => void;
  onMoveUp?: (product: Product) => void;
  onMoveDown?: (product: Product) => void;
}

export const ProductList = ({
  products,
  isLoading,
  search,
  onSearchChange,
  selectedId,
  onSelect,
  onNewProduct,
  categories = [],
  selectedCategoryId,
  onCategoryChange,
  fieldCounts = {},
  onDuplicate,
  onToggleInfinite,
  onMoveUp,
  onMoveDown,
}: ProductListProps) => {
  const filtered = products
    .filter((p) => p.name.toLowerCase().includes(search.toLowerCase()))
    .filter((p) => !selectedCategoryId || p.category_id === selectedCategoryId);

  return (
    <div className="flex flex-col lg:h-full lg:border-r lg:border-border">
      {/* Header */}
      <div className="p-3.5 sm:p-4 border-b border-border space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-0.5 h-5 bg-foreground rounded-full shrink-0" />
            <h3 className="text-sm font-semibold text-foreground truncate">Lista de produtos</h3>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={onNewProduct}
            className="h-8 px-2.5 rounded-xl text-xs font-semibold gap-1.5 shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Adicionar</span>
          </Button>
        </div>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Pesquisar produtos..."
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            className="pl-9 h-9 bg-muted border-none text-sm"
          />
        </div>
        {categories.length > 0 && onCategoryChange && (
          <Select
            value={selectedCategoryId ?? "all"}
            onValueChange={(val) => onCategoryChange(val === "all" ? null : val)}
          >
            <SelectTrigger className="h-8 bg-muted border-none text-xs">
              <Filter className="h-3 w-3 mr-1.5 text-muted-foreground" />
              <SelectValue placeholder="Todas categorias" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas categorias</SelectItem>
              {categories.map((cat) => (
                <SelectItem key={cat.id} value={cat.id}>{cat.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {/* Product list */}
      <div className="flex-1 overflow-y-auto min-h-0 custom-scrollbar">
        {isLoading ? (
          <div className="p-3 space-y-2">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-14 rounded-lg" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-muted-foreground p-6">
            <Package className="h-10 w-10 mb-2 opacity-40" />
            <p className="text-sm">Nenhum produto encontrado</p>
          </div>
        ) : (
          <div className="p-2 space-y-0.5">
            {filtered.map((product) => {
              const isInfinite = Boolean(product.infinite_stock);
              const hasStock = isInfinite || (product.stock !== null && product.stock > 0);
              const variationCount = fieldCounts[product.id] ?? 0;

              return (
                <button
                  key={product.id}
                  onClick={() => onSelect(product)}
                  className={cn(
                    "w-full flex items-center gap-3 sm:gap-4 rounded-xl px-3 py-2.5 sm:px-4 sm:py-3 text-left transition-all duration-300 relative overflow-hidden group border",
                    selectedId === product.id
                      ? "bg-primary/20 border-primary/30 shadow-[0_0_20px_rgba(var(--primary),0.1)]"
                      : "bg-white/[0.02] border-white/5 hover:bg-white/[0.05] hover:border-white/10"
                  )}
                >
                  {selectedId === product.id && (
                    <div className="absolute inset-0 bg-gradient-to-r from-primary/10 to-transparent pointer-events-none" />
                  )}
                  <div className={cn(
                    "flex h-10 w-10 items-center justify-center rounded-xl shrink-0 transition-colors relative z-10",
                    selectedId === product.id 
                      ? "bg-primary/20 text-primary border border-primary/30 shadow-inner"
                      : "bg-white/5 border border-white/10 text-muted-foreground group-hover:text-primary/70 group-hover:bg-primary/10 group-hover:border-primary/20"
                  )}>
                    <Package className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium truncate">{product.name}</p>
                    <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                      {product.active ? (
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 border-red-500/40 text-red-400 bg-red-500/10">
                          Postado
                        </Badge>
                      ) : null}
                      {hasStock ? (
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 border-emerald-500/40 text-emerald-400 bg-emerald-500/10">
                          {isInfinite ? "Estoque ∞" : "Em estoque"}
                        </Badge>
                      ) : null}
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {variationCount} variações
                    </p>
                  </div>
                  
                  <div className="ml-auto flex items-center" onClick={(e) => e.stopPropagation()}>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button className="h-8 w-8 inline-flex items-center justify-center rounded-md hover:bg-background/80 text-muted-foreground hover:text-foreground opacity-100 lg:opacity-0 lg:group-hover:opacity-100 transition-opacity">
                          <MoreVertical className="h-4 w-4" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-48">
                        <DropdownMenuItem onClick={() => onMoveUp?.(product)}>
                          <ArrowUp className="mr-2 h-4 w-4" />
                          Mover para cima
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => onMoveDown?.(product)}>
                          <ArrowDown className="mr-2 h-4 w-4" />
                          Mover para baixo
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => onToggleInfinite?.(product)}>
                          <InfinityIcon className="mr-2 h-4 w-4 text-emerald-400" />
                          {isInfinite ? "Desativar Estoque Infinito" : "Ativar Estoque Infinito (∞)"}
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => onDuplicate?.(product)}>
                          <Copy className="mr-2 h-4 w-4" />
                          Duplicar produto
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
