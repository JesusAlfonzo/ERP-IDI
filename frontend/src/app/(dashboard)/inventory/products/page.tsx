"use client";

import {
  useState,
  useEffect,
  useCallback,
  useMemo,
  Suspense,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { InventoryClientService } from "@/services/inventory.service";
import { ProductService } from "@/services/product.service";
import { AuthService } from "@/services/auth.service";
import { usePagination } from "@/hooks/use-pagination";
import { TablePagination } from "@/components/common/TablePagination";
import type { Product, Category, StockBatch } from "@/types/inventory";
import { cn } from "@/lib/utils";
import { toast } from "@/utils/toast";

import {
  Package,
  Plus,
  Search,
  RefreshCw,
  FlaskConical,
  Layers,
  X,
  CheckCircle2,
  AlertTriangle,
  AlertOctagon,
  Boxes,
  Calendar,
  MapPin,
  ExternalLink,
  SlidersHorizontal,
  Ban,
  RotateCcw,
  Loader2,
} from "lucide-react";

import { Card, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type ActiveTab =
  | "activos"
  | "disponibles"
  | "bajo_stock"
  | "agotados"
  | "reactivos"
  | "deshabilitados";

const PRODUCT_STATUS_ROLES = ["ADMINISTRADOR", "COMPRAS", "ALMACENISTA"];

interface ProductBatchWithSku extends StockBatch {
  sku: string;
  productId: number;
  brandName?: string | null;
}

interface ProductGroup {
  groupKey: string;
  name: string;
  categoryId: number;
  categoryName: string;
  baseUnitAbbreviation: string;
  baseUnitName: string;
  baseUnitId?: number;
  isReagent: boolean;
  requiresExpiration: boolean;
  isActive: boolean;
  description?: string | null;
  totalStock: number;
  minStockAlert: number;
  totalBatchesCount: number;
  brands: string[];
  primaryProduct: Product;
  skus: Product[];
  allBatches: ProductBatchWithSku[];
}

function groupProductsByProduct(list: Product[]): ProductGroup[] {
  const map = new Map<string, ProductGroup>();

  for (const p of list) {
    const catId = Number(p.categoryId || p.category?.id || 0);
    const normalizedName = (p.name || "").trim().toLowerCase();
    const groupKey = `${normalizedName}::${catId}`;

    const stock = Number(p.totalStock ?? 0);
    const minAlert = Number(p.minStockAlert ?? 0);
    const skuLabel = p.sku || `#${p.id}`;
    const brandName = p.brand?.name || null;
    const batchesWithSku: ProductBatchWithSku[] = (p.batches || []).map((b) => ({
      ...b,
      sku: skuLabel,
      productId: p.id,
      brandName,
    }));

    const existing = map.get(groupKey);
    if (!existing) {
      map.set(groupKey, {
        groupKey,
        name: p.name,
        categoryId: catId,
        categoryName: p.category?.name || "Sin categoría",
        baseUnitAbbreviation:
          p.baseUnit?.abbreviation || p.baseUnit?.name || "UND",
        baseUnitName: p.baseUnit?.name || "Unidad",
        baseUnitId: p.baseUnitId || p.baseUnit?.id,
        isReagent: Boolean(p.isReagent || p.isLabReagent),
        requiresExpiration:
          Boolean(p.isReagent || p.isLabReagent) ||
          p.requiresExpiration !== false,
        isActive: p.isActive !== false,
        description: p.description,
        totalStock: stock,
        minStockAlert: minAlert,
        totalBatchesCount: batchesWithSku.length,
        brands: brandName ? [brandName] : [],
        primaryProduct: p,
        skus: [p],
        allBatches: batchesWithSku,
      });
    } else {
      existing.totalStock += stock;
      existing.minStockAlert += minAlert;
      existing.totalBatchesCount += batchesWithSku.length;
      if (p.isReagent || p.isLabReagent) existing.isReagent = true;
      if (
        Boolean(p.isReagent || p.isLabReagent) ||
        p.requiresExpiration !== false
      ) {
        existing.requiresExpiration = true;
      }
      if (!existing.description && p.description) {
        existing.description = p.description;
      }
      if (brandName && !existing.brands.includes(brandName)) {
        existing.brands.push(brandName);
      }
      existing.skus.push(p);
      existing.allBatches.push(...batchesWithSku);
    }
  }

  return Array.from(map.values()).sort((a, b) =>
    a.name.localeCompare(b.name, "es")
  );
}

function ProductsPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [canManageStatus] = useState(() => {
    if (typeof window === "undefined") return false;
    const roles = AuthService.getCurrentUser()?.roles ?? [];
    return roles.some((role) => PRODUCT_STATUS_ROLES.includes(role));
  });

  // Filtros
  const [activeTab, setActiveTab] = useState<ActiveTab>("activos");
  const [lowStockCriticalOnly, setLowStockCriticalOnly] = useState(
    () => searchParams.get("lowStockOnly") === "true"
  );
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");

  // Slide-Over Drawer (Nivel 2: Ficha Unificada de Producto -> SKUs y Lotes)
  const [selectedGroupKey, setSelectedGroupKey] = useState<string | null>(null);
  const [selectedGroupTab, setSelectedGroupTab] = useState<"skus" | "lotes">(
    "skus"
  );
  const [drawerSkuFilter, setDrawerSkuFilter] = useState<string>("ALL");
  const [isDetailOpen, setIsDetailOpen] = useState(false);

  // Modal de Confirmación de Deshabilitar / Reactivar
  const [statusTargetProduct, setStatusTargetProduct] =
    useState<Product | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [catalogsData, productsData] = await Promise.all([
        InventoryClientService.getCatalogs().catch(() => ({
          categories: [],
          brands: [],
          units: [],
        })),
        InventoryClientService.getCatalog({ includeInactive: true }).catch(
          () => []
        ),
      ]);

      setCategories(catalogsData.categories || []);
      setProducts(productsData || []);
    } catch {
      // Manejado globalmente
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let isMounted = true;
    if (!AuthService.isAuthenticated()) {
      router.replace("/login");
      return;
    }
    const init = async () => {
      if (isMounted) await loadData();
    };
    void init();
    return () => {
      isMounted = false;
    };
  }, [router, loadData]);

  // Separación de activos vs deshabilitados y agrupación por Producto (con todos sus SKUs y lotes)
  const activeProducts = useMemo(
    () => products.filter((p) => p.isActive !== false),
    [products]
  );
  const inactiveProducts = useMemo(
    () => products.filter((p) => p.isActive === false),
    [products]
  );

  const groupedActiveProducts = useMemo(
    () => groupProductsByProduct(activeProducts),
    [activeProducts]
  );
  const groupedInactiveProducts = useMemo(
    () => groupProductsByProduct(inactiveProducts),
    [inactiveProducts]
  );

  // Métricas rápidas para KPIs y Tabs (por producto consolidado)
  const totalActiveProducts = groupedActiveProducts.length;
  const inactiveCount = groupedInactiveProducts.length;
  const availableCount = useMemo(
    () =>
      groupedActiveProducts.filter(
        (g) => g.totalStock > g.minStockAlert
      ).length,
    [groupedActiveProducts]
  );
  const lowStockCount = useMemo(
    () =>
      groupedActiveProducts.filter(
        (g) => g.totalStock > 0 && g.totalStock <= g.minStockAlert
      ).length,
    [groupedActiveProducts]
  );
  const depletedCount = useMemo(
    () => groupedActiveProducts.filter((g) => g.totalStock <= 0).length,
    [groupedActiveProducts]
  );
  const reagentsCount = useMemo(
    () => groupedActiveProducts.filter((g) => g.isReagent).length,
    [groupedActiveProducts]
  );

  // Filtrado reactivo en memoria (0ms lag) sobre productos agrupados
  const filteredProducts = useMemo(() => {
    const baseList =
      activeTab === "deshabilitados"
        ? groupedInactiveProducts
        : groupedActiveProducts;

    return baseList.filter((g) => {
      const total = g.totalStock;
      const minAlert = g.minStockAlert;

      // Filtro directo desde notificación (?lowStockOnly=true)
      if (lowStockCriticalOnly && activeTab !== "deshabilitados") {
        if (!(total <= minAlert)) return false;
      }

      // Pestaña
      if (activeTab === "disponibles" && !(total > minAlert)) return false;
      if (activeTab === "bajo_stock" && !(total > 0 && total <= minAlert))
        return false;
      if (activeTab === "agotados" && !(total <= 0)) return false;
      if (activeTab === "reactivos" && !g.isReagent) return false;

      // Categoría
      if (categoryFilter && String(g.categoryId) !== categoryFilter) {
        return false;
      }

      // Buscador (nombre, descripción, marca, cualquier SKU, código de barras o lote)
      if (search.trim()) {
        const q = search.toLowerCase().trim();
        const nameMatch = g.name.toLowerCase().includes(q);
        const descMatch = (g.description || "").toLowerCase().includes(q);
        const brandMatch = g.brands.some((b) => b.toLowerCase().includes(q));
        const skuOrBarMatch = g.skus.some(
          (s) =>
            (s.sku || "").toLowerCase().includes(q) ||
            (s.barcode || "").toLowerCase().includes(q)
        );
        const lotMatch = g.allBatches.some((b) =>
          (b.lotNumber || "").toLowerCase().includes(q)
        );
        if (
          !nameMatch &&
          !descMatch &&
          !brandMatch &&
          !skuOrBarMatch &&
          !lotMatch
        ) {
          return false;
        }
      }

      return true;
    });
  }, [
    groupedActiveProducts,
    groupedInactiveProducts,
    activeTab,
    lowStockCriticalOnly,
    categoryFilter,
    search,
  ]);

  const selectedProductGroup = useMemo(() => {
    if (!selectedGroupKey) return null;
    const pool =
      activeTab === "deshabilitados"
        ? groupedInactiveProducts
        : groupedActiveProducts;
    return (
      pool.find((g) => g.groupKey === selectedGroupKey) ||
      groupedActiveProducts.find((g) => g.groupKey === selectedGroupKey) ||
      groupedInactiveProducts.find((g) => g.groupKey === selectedGroupKey) ||
      null
    );
  }, [
    selectedGroupKey,
    activeTab,
    groupedActiveProducts,
    groupedInactiveProducts,
  ]);

  const pagination = usePagination(filteredProducts, { initialPageSize: 10 });
  const { resetPage } = pagination;

  useEffect(() => {
    resetPage();
  }, [activeTab, lowStockCriticalOnly, categoryFilter, search, resetPage]);

  const hasActiveFilters = Boolean(
    search.trim() || categoryFilter || lowStockCriticalOnly
  );

  const handleClearFilters = () => {
    setSearch("");
    setCategoryFilter("");
    setLowStockCriticalOnly(false);
  };

  const handleSelectTab = (tab: ActiveTab) => {
    setActiveTab(tab);
    if (lowStockCriticalOnly) {
      setLowStockCriticalOnly(false);
    }
  };

  const handleConfirmToggleStatus = async () => {
    if (!statusTargetProduct) return;
    const nextIsActive = statusTargetProduct.isActive === false;
    setUpdatingStatus(true);
    try {
      await ProductService.updateProductStatus(
        statusTargetProduct.id,
        nextIsActive
      );

      setProducts((prev) =>
        prev.map((item) =>
          String(item.id) === String(statusTargetProduct.id)
            ? { ...item, isActive: nextIsActive }
            : item
        )
      );

      toast.success(
        nextIsActive
          ? `Insumo "${statusTargetProduct.name}" reactivado correctamente.`
          : `Insumo "${statusTargetProduct.name}" deshabilitado. Ya no generará alertas de stock.`
      );
      setStatusTargetProduct(null);
    } catch (err: unknown) {
      const error = err as {
        response?: { data?: { message?: string } };
        message?: string;
      };
      toast.error(
        error?.response?.data?.message ||
          error?.message ||
          "No se pudo actualizar el estado del insumo."
      );
    } finally {
      setUpdatingStatus(false);
    }
  };

  const getStockBadge = (
    totalStock: number = 0,
    minStockAlert: number = 0,
    isActive: boolean = true
  ) => {
    if (!isActive) {
      return {
        label: "Deshabilitado",
        variant: "secondary" as const,
        className:
          "bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-500/20",
      };
    }
    if (totalStock <= 0) {
      return {
        label: "Agotado",
        variant: "destructive" as const,
        className:
          "bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/20",
      };
    }
    if (totalStock <= minStockAlert) {
      return {
        label: "Bajo Stock",
        variant: "warning" as const,
        className:
          "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20",
      };
    }
    return {
      label: "Disponible",
      variant: "success" as const,
      className:
        "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20",
    };
  };

  const getBatchStatusVariant = (
    status: string
  ): "success" | "warning" | "destructive" | "secondary" | "default" => {
    switch (status) {
      case "DISPONIBLE":
        return "success";
      case "EN_CUARENTENA":
      case "CUARENTENA":
        return "warning";
      case "DEFECTUOSO":
      case "RECHAZADO":
      case "VENCIDO":
        return "destructive";
      case "AGOTADO":
        return "secondary";
      default:
        return "default";
    }
  };

  const formatExpirationDate = (dateStr: string | null) => {
    if (!dateStr) return "Sin expiración";
    try {
      const d = new Date(dateStr);
      return d.toLocaleDateString("es-VE", {
        year: "numeric",
        month: "short",
        day: "numeric",
      });
    } catch {
      return dateStr;
    }
  };

  const handleOpenDetail = (group: ProductGroup) => {
    setSelectedGroupKey(group.groupKey);
    setSelectedGroupTab("skus");
    setDrawerSkuFilter("ALL");
    setIsDetailOpen(true);
  };

  return (
    <div className="space-y-6">
      {/* ========================================================
          ENCABEZADO ESTANDARIZADO
         ======================================================== */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <Package className="w-6 h-6 text-primary" />
            Inventario
          </h1>
          <p className="text-xs text-muted-foreground">
            Control de existencias físicas, reactivos clínicos y trazabilidad de lotes
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap self-start sm:self-auto">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={loadData}
            disabled={loading}
            className="h-9 gap-1.5 text-xs cursor-pointer shadow-2xs"
            title="Actualizar listado de productos"
          >
            <RefreshCw
              className={cn("w-3.5 h-3.5", loading && "animate-spin")}
            />
            <span>Actualizar</span>
          </Button>

          <Button
            asChild
            className="h-9 gap-1.5 text-xs font-bold shadow-2xs cursor-pointer bg-primary text-primary-foreground hover:bg-primary/90"
          >
            <Link href="/inventory/products/new">
              <Plus className="w-4 h-4" />
              <span>Registrar Insumo</span>
            </Link>
          </Button>
        </div>
      </div>

      {/* ========================================================
          4 TARJETAS KPI ESTANDARIZADAS
         ======================================================== */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* KPI 1: Insumos Activos */}
        <Card className="p-4 border-border shadow-2xs hover:border-primary/40 transition-all flex items-center justify-between">
          <div className="space-y-1">
            <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider block">
              Insumos Activos
            </span>
            <div className="text-2xl font-bold font-mono text-foreground">
              {totalActiveProducts}
            </div>
            <span className="text-[11px] text-muted-foreground block">
              {inactiveCount > 0
                ? `${inactiveCount} deshabilitado(s) en archivo`
                : "Ítems activos en catálogo"}
            </span>
          </div>
          <div className="w-11 h-11 rounded-xl bg-blue-500/10 border border-blue-500/20 text-blue-600 flex items-center justify-center shrink-0">
            <Package className="w-5 h-5" />
          </div>
        </Card>

        {/* KPI 2: Stock Disponible */}
        <Card className="p-4 border-border shadow-2xs hover:border-emerald-500/40 transition-all flex items-center justify-between">
          <div className="space-y-1">
            <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider block">
              Stock Disponible
            </span>
            <div className="text-2xl font-bold font-mono text-emerald-600 dark:text-emerald-400">
              {availableCount}
            </div>
            <span className="text-[11px] text-muted-foreground block">
              Existencias sobre el mínimo
            </span>
          </div>
          <div className="w-11 h-11 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
        </Card>

        {/* KPI 3: Bajo Stock */}
        <Card className="p-4 border-border shadow-2xs hover:border-amber-500/40 transition-all flex items-center justify-between">
          <div className="space-y-1">
            <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider block">
              Bajo Stock
            </span>
            <div className="text-2xl font-bold font-mono text-amber-600 dark:text-amber-400">
              {lowStockCount}
            </div>
            <span className="text-[11px] text-muted-foreground block">
              En punto de reposición
            </span>
          </div>
          <div className="w-11 h-11 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
        </Card>

        {/* KPI 4: Agotados */}
        <Card className="p-4 border-border shadow-2xs hover:border-rose-500/40 transition-all flex items-center justify-between">
          <div className="space-y-1">
            <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider block">
              Agotados
            </span>
            <div className="text-2xl font-bold font-mono text-rose-600 dark:text-rose-400">
              {depletedCount}
            </div>
            <span className="text-[11px] text-muted-foreground block">
              Sin existencias físicas (0)
            </span>
          </div>
          <div className="w-11 h-11 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
            <AlertOctagon className="w-5 h-5" />
          </div>
        </Card>
      </div>

      {/* ========================================================
          PESTAÑAS, BUSCADOR Y FILTROS
         ======================================================== */}
      <Card className="p-4 border-border shadow-2xs space-y-3.5">
        {/* Pestañas de estado */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 border-b border-border text-xs">
          <button
            type="button"
            onClick={() => handleSelectTab("activos")}
            className={cn(
              "px-3.5 py-1.5 rounded-lg font-semibold transition-all cursor-pointer flex items-center gap-2 shrink-0",
              activeTab === "activos" && !lowStockCriticalOnly
                ? "bg-primary text-primary-foreground shadow-2xs"
                : "text-muted-foreground hover:text-foreground hover:bg-muted"
            )}
          >
            <span>Activos</span>
            <Badge
              variant={
                activeTab === "activos" && !lowStockCriticalOnly
                  ? "secondary"
                  : "outline"
              }
              className="text-[10px] px-1.5 py-0 font-mono"
            >
              {totalActiveProducts}
            </Badge>
          </button>

          <button
            type="button"
            onClick={() => handleSelectTab("disponibles")}
            className={cn(
              "px-3.5 py-1.5 rounded-lg font-semibold transition-all cursor-pointer flex items-center gap-2 shrink-0",
              activeTab === "disponibles"
                ? "bg-emerald-600 text-white shadow-2xs"
                : "text-muted-foreground hover:text-foreground hover:bg-muted"
            )}
          >
            <span>Disponibles</span>
            <Badge
              variant={activeTab === "disponibles" ? "secondary" : "outline"}
              className="text-[10px] px-1.5 py-0 font-mono"
            >
              {availableCount}
            </Badge>
          </button>

          <button
            type="button"
            onClick={() => handleSelectTab("bajo_stock")}
            className={cn(
              "px-3.5 py-1.5 rounded-lg font-semibold transition-all cursor-pointer flex items-center gap-2 shrink-0",
              activeTab === "bajo_stock"
                ? "bg-amber-600 text-white shadow-2xs"
                : "text-muted-foreground hover:text-foreground hover:bg-muted"
            )}
          >
            <span>Bajo Stock</span>
            <Badge
              variant={activeTab === "bajo_stock" ? "secondary" : "outline"}
              className="text-[10px] px-1.5 py-0 font-mono"
            >
              {lowStockCount}
            </Badge>
          </button>

          <button
            type="button"
            onClick={() => handleSelectTab("agotados")}
            className={cn(
              "px-3.5 py-1.5 rounded-lg font-semibold transition-all cursor-pointer flex items-center gap-2 shrink-0",
              activeTab === "agotados"
                ? "bg-rose-600 text-white shadow-2xs"
                : "text-muted-foreground hover:text-foreground hover:bg-muted"
            )}
          >
            <span>Agotados</span>
            <Badge
              variant={activeTab === "agotados" ? "secondary" : "outline"}
              className="text-[10px] px-1.5 py-0 font-mono"
            >
              {depletedCount}
            </Badge>
          </button>

          <button
            type="button"
            onClick={() => handleSelectTab("reactivos")}
            className={cn(
              "px-3.5 py-1.5 rounded-lg font-semibold transition-all cursor-pointer flex items-center gap-2 shrink-0",
              activeTab === "reactivos"
                ? "bg-purple-600 text-white shadow-2xs"
                : "text-muted-foreground hover:text-foreground hover:bg-muted"
            )}
          >
            <FlaskConical className="w-3.5 h-3.5" />
            <span>Reactivos</span>
            <Badge
              variant={activeTab === "reactivos" ? "secondary" : "outline"}
              className="text-[10px] px-1.5 py-0 font-mono"
            >
              {reagentsCount}
            </Badge>
          </button>

          <button
            type="button"
            onClick={() => handleSelectTab("deshabilitados")}
            className={cn(
              "px-3.5 py-1.5 rounded-lg font-semibold transition-all cursor-pointer flex items-center gap-2 shrink-0 ml-auto",
              activeTab === "deshabilitados"
                ? "bg-slate-700 text-white shadow-2xs"
                : "text-muted-foreground hover:text-foreground hover:bg-muted"
            )}
          >
            <Ban className="w-3.5 h-3.5" />
            <span>Deshabilitados</span>
            <Badge
              variant={activeTab === "deshabilitados" ? "secondary" : "outline"}
              className="text-[10px] px-1.5 py-0 font-mono"
            >
              {inactiveCount}
            </Badge>
          </button>
        </div>

        {lowStockCriticalOnly && activeTab !== "deshabilitados" && (
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/20 text-xs text-amber-800 dark:text-amber-300">
            <span className="flex items-center gap-2 font-medium">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              Mostrando únicamente insumos activos en stock crítico (bajo mínimo o agotados).
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setLowStockCriticalOnly(false)}
              className="h-7 text-xs gap-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              Quitar filtro
            </Button>
          </div>
        )}

        {/* Barra de Búsqueda y Filtros */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-1">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por SKU, nombre, descripción o código de barras..."
              className="pl-9 h-9 text-xs bg-background"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="h-9 bg-background border border-input rounded-md px-2.5 text-xs font-semibold text-foreground focus:ring-2 focus:ring-ring cursor-pointer"
            >
              <option value="">Todas las categorías</option>
              {categories.map((c) => (
                <option key={c.id} value={String(c.id)}>
                  {c.name}
                </option>
              ))}
            </select>

            {hasActiveFilters && (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleClearFilters}
                className="h-9 text-xs text-muted-foreground hover:text-foreground gap-1.5 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
                <span>Limpiar filtros</span>
              </Button>
            )}
          </div>
        </div>
      </Card>

      {/* ========================================================
          TABLA PRINCIPAL DE INVENTARIO
         ======================================================== */}
      <Card className="border-border shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader className="bg-muted/40 text-[11px] uppercase tracking-wider">
              <TableRow>
                <TableHead className="min-w-[280px] py-3 px-4 font-semibold">
                  Producto / Insumo
                </TableHead>
                <TableHead className="w-40 py-3 px-4 font-semibold">
                  Categoría
                </TableHead>
                <TableHead className="w-28 py-3 px-4 text-center font-semibold">
                  SKUs / Pres.
                </TableHead>
                <TableHead className="w-36 py-3 px-4 text-right font-semibold">
                  Stock Total
                </TableHead>
                <TableHead className="w-24 py-3 px-4 text-center font-semibold">
                  Lotes
                </TableHead>
                <TableHead className="w-32 py-3 px-4 text-center font-semibold">
                  Estado
                </TableHead>
                <TableHead className="w-36 py-3 px-4 text-right font-semibold">
                  Acciones
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell
                    colSpan={7}
                    className="py-12 text-center text-muted-foreground text-xs"
                  >
                    <RefreshCw className="w-6 h-6 animate-spin mx-auto text-primary mb-2" />
                    Cargando existencias del inventario...
                  </TableCell>
                </TableRow>
              ) : filteredProducts.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={7}
                    className="py-12 text-center text-muted-foreground text-xs"
                  >
                    <Package className="w-8 h-8 text-muted-foreground/60 mx-auto mb-2" />
                    {hasActiveFilters
                      ? "No se encontraron productos que coincidan con los filtros aplicados."
                      : "No hay productos registrados en esta categoría."}
                  </TableCell>
                </TableRow>
              ) : (
                pagination.paginatedItems.map((g, index) => {
                  const badge = getStockBadge(
                    g.totalStock,
                    g.minStockAlert,
                    g.isActive
                  );

                  return (
                    <TableRow
                      key={`${g.groupKey}-${index}`}
                      onClick={() => handleOpenDetail(g)}
                      className={cn(
                        "hover:bg-muted/40 transition-colors cursor-pointer",
                        !g.isActive && "opacity-75 bg-muted/20"
                      )}
                    >
                      {/* Producto */}
                      <TableCell className="py-3 px-4 max-w-xs sm:max-w-md">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-xs text-foreground">
                            {g.name}
                          </span>
                          {g.isReagent && (
                            <Badge
                              variant="purple"
                              className="text-[10px] gap-1 shrink-0 py-0 px-1.5"
                            >
                              <FlaskConical className="w-2.5 h-2.5" />
                              Reactivo
                            </Badge>
                          )}
                          {!g.requiresExpiration && (
                            <Badge
                              variant="outline"
                              className="text-[10px] shrink-0 py-0 px-1.5 text-muted-foreground"
                            >
                              No perecedero
                            </Badge>
                          )}
                        </div>
                        <div className="text-[11px] text-muted-foreground truncate mt-0.5">
                          {g.brands.length > 0
                            ? `Marcas: ${g.brands.join(", ")}`
                            : g.description || "Sin marca especificada"}
                        </div>
                      </TableCell>

                      {/* Categoría */}
                      <TableCell className="py-3 px-4 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5">
                          <Layers className="w-3.5 h-3.5 text-muted-foreground/70 shrink-0" />
                          <span>{g.categoryName}</span>
                        </span>
                      </TableCell>

                      {/* SKUs / Presentaciones */}
                      <TableCell className="py-3 px-4 text-center">
                        <Badge
                          variant="indigo"
                          className="font-mono text-[10px]"
                        >
                          {g.skus.length}{" "}
                          {g.skus.length === 1 ? "SKU" : "SKUs"}
                        </Badge>
                      </TableCell>

                      {/* Stock Físico Total Consolidado */}
                      <TableCell className="py-3 px-4 text-right font-mono font-bold text-xs text-foreground">
                        {g.totalStock}{" "}
                        <span className="text-[10px] font-normal text-muted-foreground font-sans">
                          {g.baseUnitAbbreviation}
                        </span>
                      </TableCell>

                      {/* Lotes */}
                      <TableCell className="py-3 px-4 text-center">
                        <Badge
                          variant="outline"
                          className="font-mono text-[10px] bg-muted/30"
                        >
                          {g.totalBatchesCount}{" "}
                          {g.totalBatchesCount === 1 ? "lote" : "lotes"}
                        </Badge>
                      </TableCell>

                      {/* Estado */}
                      <TableCell className="py-3 px-4 text-center">
                        <Badge
                          variant="outline"
                          className={cn(
                            "text-[11px] font-semibold py-0.5",
                            badge.className
                          )}
                        >
                          {badge.label}
                        </Badge>
                      </TableCell>

                      {/* Acciones */}
                      <TableCell
                        className="py-3 px-4 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleOpenDetail(g)}
                            className="h-7 text-xs font-semibold gap-1.5 bg-indigo-50/80 hover:bg-indigo-100 dark:bg-indigo-950/30 dark:hover:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border-indigo-200/80 dark:border-indigo-800/50 cursor-pointer shadow-2xs"
                            title="Ver ficha consolidada: todos sus SKUs y lotes"
                          >
                            <Boxes className="w-3.5 h-3.5" />
                            <span>Ver Ficha</span>
                          </Button>

                          {g.skus.length === 1 && (
                            <Button
                              asChild
                              variant="ghost"
                              size="icon-sm"
                              className="h-7 w-7 text-muted-foreground hover:text-foreground cursor-pointer"
                              title="Ir a página técnica del insumo"
                            >
                              <Link
                                href={`/inventory/products/${g.primaryProduct.id}`}
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </Link>
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>

        {/* Paginación Estandarizada al Ras */}
        <TablePagination
          currentPage={pagination.currentPage}
          totalPages={pagination.totalPages}
          pageSize={pagination.pageSize}
          totalItems={pagination.totalItems}
          onPageChange={pagination.onPageChange}
          onPageSizeChange={pagination.onPageSizeChange}
          pageSizeOptions={[10, 25, 50, 100]}
          entityName="insumos"
        />
      </Card>

      {/* ========================================================
          NIVEL 2: FICHA UNIFICADA DE PRODUCTO (SKUs + LOTES)
         ======================================================== */}
      {isDetailOpen && selectedProductGroup && (
        <div className="fixed inset-0 z-50 overflow-hidden bg-black/60 backdrop-blur-xs flex justify-end">
          <div className="w-full max-w-4xl bg-background border-l border-border h-full shadow-2xl flex flex-col overflow-y-auto animate-in slide-in-from-right duration-200">
            {/* Header del Drawer */}
            <div className="p-5 border-b border-border bg-muted/30 flex items-start justify-between gap-4 sticky top-0 z-10 backdrop-blur-xs">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge variant="indigo" className="font-mono text-xs font-bold">
                    {selectedProductGroup.skus.length}{" "}
                    {selectedProductGroup.skus.length === 1
                      ? "SKU / Presentación"
                      : "SKUs / Presentaciones"}
                  </Badge>
                  <Badge variant="outline" className="text-xs">
                    {selectedProductGroup.categoryName}
                  </Badge>
                  {selectedProductGroup.isReagent ? (
                    <Badge variant="purple" className="gap-1 text-xs">
                      <FlaskConical className="w-3 h-3" /> Reactivo Clínico
                    </Badge>
                  ) : !selectedProductGroup.requiresExpiration ? (
                    <Badge variant="outline" className="text-xs text-muted-foreground">
                      No perecedero
                    </Badge>
                  ) : (
                    <Badge
                      variant="outline"
                      className="border-border/60 bg-muted/20 text-muted-foreground text-xs"
                    >
                      Insumo Perecedero
                    </Badge>
                  )}
                </div>
                <h2 className="text-lg font-bold text-foreground leading-tight truncate">
                  {selectedProductGroup.name}
                </h2>
                <p className="text-xs text-muted-foreground">
                  Ficha consolidada del producto con todos sus SKUs, presentaciones y lotes físicos
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                <Button
                  asChild
                  variant="outline"
                  size="sm"
                  className="gap-1.5 text-xs font-semibold shadow-2xs"
                >
                  <Link
                    href={`/inventory/products/new?name=${encodeURIComponent(
                      selectedProductGroup.name
                    )}&categoryId=${selectedProductGroup.categoryId}${
                      selectedProductGroup.baseUnitId
                        ? `&baseUnitId=${selectedProductGroup.baseUnitId}`
                        : ""
                    }&requiresExpiration=${String(
                      selectedProductGroup.requiresExpiration
                    )}`}
                  >
                    <Plus className="w-3.5 h-3.5 text-primary" />
                    <span>Agregar SKU</span>
                  </Link>
                </Button>

                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setIsDetailOpen(false)}
                  className="cursor-pointer"
                  title="Cerrar ficha"
                >
                  <X className="w-5 h-5" />
                </Button>
              </div>
            </div>

            {/* Contenido del Drawer */}
            <div className="p-6 space-y-5 flex-1 text-xs">
              {/* Tarjetas de Métricas Consolidadas */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <Card className="p-3.5 shadow-2xs border-border space-y-1">
                  <span className="text-[11px] text-muted-foreground font-semibold uppercase tracking-wider block">
                    Stock Consolidado
                  </span>
                  <span className="text-xl font-bold font-mono text-foreground block">
                    {selectedProductGroup.totalStock}{" "}
                    <span className="text-xs font-sans text-muted-foreground font-normal">
                      {selectedProductGroup.baseUnitAbbreviation}
                    </span>
                  </span>
                </Card>

                <Card className="p-3.5 shadow-2xs border-border space-y-1">
                  <span className="text-[11px] text-muted-foreground font-semibold uppercase tracking-wider block">
                    Estado Global
                  </span>
                  <div>
                    {(() => {
                      const b = getStockBadge(
                        selectedProductGroup.totalStock,
                        selectedProductGroup.minStockAlert,
                        selectedProductGroup.isActive
                      );
                      return (
                        <Badge
                          variant="outline"
                          className={cn(
                            "text-xs font-semibold py-0.5",
                            b.className
                          )}
                        >
                          {b.label}
                        </Badge>
                      );
                    })()}
                  </div>
                </Card>

                <Card className="p-3.5 shadow-2xs border-border space-y-1">
                  <span className="text-[11px] text-muted-foreground font-semibold uppercase tracking-wider block">
                    SKUs / Presentaciones
                  </span>
                  <span className="text-xl font-bold font-mono text-indigo-600 dark:text-indigo-400 block">
                    {selectedProductGroup.skus.length}
                  </span>
                </Card>

                <Card className="p-3.5 shadow-2xs border-border space-y-1">
                  <span className="text-[11px] text-muted-foreground font-semibold uppercase tracking-wider block">
                    Lotes Totales
                  </span>
                  <span className="text-xl font-bold font-mono text-primary block">
                    {selectedProductGroup.totalBatchesCount}
                  </span>
                </Card>
              </div>

              {/* Selector de Pestañas dentro de la Ficha */}
              <div className="flex items-center gap-2 border-b border-border pb-2">
                <Button
                  type="button"
                  size="sm"
                  variant={selectedGroupTab === "skus" ? "default" : "ghost"}
                  onClick={() => setSelectedGroupTab("skus")}
                  className="h-8 text-xs gap-1.5 cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>
                    SKUs / Presentaciones ({selectedProductGroup.skus.length})
                  </span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={selectedGroupTab === "lotes" ? "default" : "ghost"}
                  onClick={() => setSelectedGroupTab("lotes")}
                  className="h-8 text-xs gap-1.5 cursor-pointer"
                >
                  <Boxes className="w-3.5 h-3.5" />
                  <span>
                    Todos los Lotes ({selectedProductGroup.totalBatchesCount})
                  </span>
                </Button>
              </div>

              {/* TAB 1: TODOS LOS SKUs / PRESENTACIONES */}
              {selectedGroupTab === "skus" && (
                <Card className="overflow-hidden shadow-2xs border-border">
                  <Table>
                    <TableHeader className="bg-muted/40 text-[11px] uppercase tracking-wider">
                      <TableRow>
                        <TableHead className="py-2.5 px-3 font-semibold">
                          SKU / Cód. Barras
                        </TableHead>
                        <TableHead className="py-2.5 px-3 font-semibold">
                          Marca & Empaque
                        </TableHead>
                        <TableHead className="py-2.5 px-3 text-right font-semibold">
                          Stock
                        </TableHead>
                        <TableHead className="py-2.5 px-3 text-center font-semibold">
                          Lotes
                        </TableHead>
                        <TableHead className="py-2.5 px-3 text-right font-semibold">
                          Acciones
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {selectedProductGroup.skus.map((skuItem) => {
                        const skuStock = Number(skuItem.totalStock ?? 0);
                        const skuBatches = skuItem.batches?.length ?? 0;
                        const skuUnit =
                          skuItem.baseUnit?.abbreviation ||
                          selectedProductGroup.baseUnitAbbreviation;
                        const hasPack =
                          skuItem.purchaseUnit &&
                          (skuItem.purchaseUnitId || skuItem.purchaseUnit.id) !==
                            (skuItem.baseUnitId || skuItem.baseUnit?.id);

                        return (
                          <TableRow
                            key={skuItem.id}
                            className="hover:bg-muted/40 transition-colors"
                          >
                            <TableCell className="py-2.5 px-3">
                              <div className="font-mono font-bold text-xs text-foreground">
                                {skuItem.sku || `#${skuItem.id}`}
                              </div>
                              {skuItem.barcode && (
                                <div className="text-[10px] font-mono text-muted-foreground">
                                  CB: {skuItem.barcode}
                                </div>
                              )}
                            </TableCell>
                            <TableCell className="py-2.5 px-3">
                              <div className="font-semibold text-xs text-foreground">
                                {skuItem.brand?.name || "Genérico"}
                              </div>
                              <div className="text-[10px] text-muted-foreground">
                                {hasPack
                                  ? `${skuItem.purchaseUnit?.name} (${
                                      skuItem.conversionFactor ?? 1
                                    } ${skuUnit})`
                                  : `Unidad base: ${skuUnit}`}
                              </div>
                            </TableCell>
                            <TableCell className="py-2.5 px-3 text-right font-mono font-bold text-xs text-foreground">
                              {skuStock}{" "}
                              <span className="text-[10px] font-normal text-muted-foreground font-sans">
                                {skuUnit}
                              </span>
                            </TableCell>
                            <TableCell className="py-2.5 px-3 text-center">
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  setDrawerSkuFilter(
                                    skuItem.sku || `#${skuItem.id}`
                                  );
                                  setSelectedGroupTab("lotes");
                                }}
                                className="h-6 px-2 text-[10px] font-mono cursor-pointer"
                              >
                                {skuBatches}{" "}
                                {skuBatches === 1 ? "lote" : "lotes"}
                              </Button>
                            </TableCell>
                            <TableCell className="py-2.5 px-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                {(skuItem.isActive !== false || skuStock > 0) && (
                                  <Button
                                    asChild
                                    variant="outline"
                                    size="sm"
                                    className="h-7 px-2 text-[11px] gap-1"
                                    title="Ajustar o registrar merma en este SKU"
                                  >
                                    <Link
                                      href={`/inventory/adjustments/new?productId=${skuItem.id}`}
                                    >
                                      <SlidersHorizontal className="w-3 h-3 text-primary" />
                                      <span>Ajustar</span>
                                    </Link>
                                  </Button>
                                )}
                                <Button
                                  asChild
                                  variant="ghost"
                                  size="icon-sm"
                                  className="h-7 w-7 text-muted-foreground hover:text-foreground"
                                  title="Editar / ver detalle completo del SKU"
                                >
                                  <Link href={`/inventory/products/${skuItem.id}`}>
                                    <ExternalLink className="w-3.5 h-3.5" />
                                  </Link>
                                </Button>
                                {canManageStatus && (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon-sm"
                                    onClick={() =>
                                      setStatusTargetProduct(skuItem)
                                    }
                                    className={cn(
                                      "h-7 w-7 cursor-pointer",
                                      skuItem.isActive === false
                                        ? "text-emerald-600 hover:bg-emerald-500/10"
                                        : "text-muted-foreground hover:text-rose-600 hover:bg-rose-500/10"
                                    )}
                                    title={
                                      skuItem.isActive === false
                                        ? "Reactivar SKU"
                                        : "Deshabilitar SKU"
                                    }
                                  >
                                    {skuItem.isActive === false ? (
                                      <RotateCcw className="w-3.5 h-3.5" />
                                    ) : (
                                      <Ban className="w-3.5 h-3.5" />
                                    )}
                                  </Button>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </Card>
              )}

              {/* TAB 2: TODOS LOS LOTES DEL PRODUCTO */}
              {selectedGroupTab === "lotes" && (
                <Card className="overflow-hidden shadow-2xs border-border">
                  <div className="p-3.5 border-b border-border bg-muted/30 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Boxes className="w-4 h-4 text-primary" />
                      <CardTitle className="text-xs font-bold text-foreground uppercase tracking-wider">
                        Lotes Físicos Consolidados
                      </CardTitle>
                    </div>
                    {selectedProductGroup.skus.length > 1 && (
                      <select
                        value={drawerSkuFilter}
                        onChange={(e) => setDrawerSkuFilter(e.target.value)}
                        className="h-7 bg-background border border-input rounded-md px-2 text-[11px] font-mono text-foreground"
                      >
                        <option value="ALL">
                          Todos los SKUs ({selectedProductGroup.allBatches.length})
                        </option>
                        {selectedProductGroup.skus.map((s) => {
                          const code = s.sku || `#${s.id}`;
                          return (
                            <option key={s.id} value={code}>
                              {code} ({s.brand?.name || "Genérico"})
                            </option>
                          );
                        })}
                      </select>
                    )}
                  </div>

                  {(() => {
                    const visibleBatches =
                      drawerSkuFilter === "ALL"
                        ? selectedProductGroup.allBatches
                        : selectedProductGroup.allBatches.filter(
                            (b) => b.sku === drawerSkuFilter
                          );

                    if (visibleBatches.length === 0) {
                      return (
                        <div className="py-12 text-center text-muted-foreground space-y-2">
                          <Boxes className="w-8 h-8 mx-auto stroke-[1.5] text-muted-foreground/60" />
                          <p className="text-xs font-medium">
                            No hay lotes físicos registrados para esta selección.
                          </p>
                        </div>
                      );
                    }

                    return (
                      <Table>
                        <TableHeader className="bg-muted/40 text-[11px] uppercase tracking-wider">
                          <TableRow>
                            <TableHead className="py-2.5 px-3 font-semibold">
                              SKU
                            </TableHead>
                            <TableHead className="py-2.5 px-3 font-semibold">
                              N° de Lote
                            </TableHead>
                            <TableHead className="py-2.5 px-3 font-semibold">
                              Vencimiento
                            </TableHead>
                            <TableHead className="py-2.5 px-3 font-semibold">
                              Ubicación
                            </TableHead>
                            <TableHead className="py-2.5 px-3 text-center font-semibold">
                              Estado
                            </TableHead>
                            <TableHead className="py-2.5 px-3 text-right font-semibold">
                              Saldo
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {visibleBatches.map((batch, index) => {
                            const variant = getBatchStatusVariant(batch.status);
                            return (
                              <TableRow
                                key={`${batch.id ?? "batch"}-${index}`}
                                className="hover:bg-muted/40 transition-colors"
                              >
                                <TableCell className="py-2.5 px-3 font-mono text-[11px] font-semibold text-foreground whitespace-nowrap">
                                  {batch.sku}
                                </TableCell>
                                <TableCell className="py-2.5 px-3 font-mono font-bold text-xs text-amber-700 dark:text-amber-400">
                                  #{batch.lotNumber}
                                </TableCell>
                                <TableCell className="py-2.5 px-3 text-muted-foreground whitespace-nowrap text-xs">
                                  <span className="inline-flex items-center gap-1 font-mono">
                                    <Calendar className="w-3 h-3 text-muted-foreground/70" />
                                    {formatExpirationDate(batch.expirationDate)}
                                  </span>
                                </TableCell>
                                <TableCell className="py-2.5 px-3 text-foreground text-xs">
                                  <span className="inline-flex items-center gap-1">
                                    <MapPin className="w-3 h-3 text-muted-foreground/70 shrink-0" />
                                    <span>
                                      {batch.location?.name || "Sin asignar"}
                                    </span>
                                  </span>
                                </TableCell>
                                <TableCell className="py-2.5 px-3 text-center whitespace-nowrap">
                                  <Badge
                                    variant={variant}
                                    className="text-[10px]"
                                  >
                                    {batch.status}
                                  </Badge>
                                </TableCell>
                                <TableCell className="py-2.5 px-3 text-right font-mono font-bold text-xs text-foreground">
                                  {Number(batch.currentQuantity)}{" "}
                                  <span className="text-[10px] font-normal text-muted-foreground font-sans">
                                    {selectedProductGroup.baseUnitAbbreviation}
                                  </span>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    );
                  })()}
                </Card>
              )}
            </div>

            {/* Footer del Drawer */}
            <div className="p-4 border-t border-border bg-muted/20 flex justify-end">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsDetailOpen(false)}
                className="cursor-pointer text-xs"
              >
                Cerrar Ficha
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================
          MODAL DE CONFIRMACIÓN: DESHABILITAR / REACTIVAR INSUMO
         ======================================================== */}
      <Dialog
        open={Boolean(statusTargetProduct)}
        onOpenChange={(open) => {
          if (!open && !updatingStatus) setStatusTargetProduct(null);
        }}
      >
        <DialogContent className="max-w-md">
          {statusTargetProduct && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base font-bold text-foreground">
                  {statusTargetProduct.isActive === false ? (
                    <>
                      <RotateCcw className="w-5 h-5 text-emerald-600" />
                      Reactivar Insumo
                    </>
                  ) : (
                    <>
                      <Ban className="w-5 h-5 text-rose-600" />
                      Deshabilitar Insumo
                    </>
                  )}
                </DialogTitle>
                <DialogDescription className="text-xs pt-1">
                  {statusTargetProduct.sku || `#${statusTargetProduct.id}`} &bull;{" "}
                  <span className="font-semibold text-foreground">
                    {statusTargetProduct.name}
                  </span>
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3 text-xs text-muted-foreground py-1">
                {statusTargetProduct.isActive === false ? (
                  <p className="leading-relaxed">
                    Al reactivar este insumo volverá a aparecer en el catálogo
                    operativo, podrá seleccionarse en nuevas compras y
                    solicitudes, y se reanudará el monitoreo de alertas de stock
                    mínimo.
                  </p>
                ) : (
                  <>
                    <p className="leading-relaxed">
                      Al deshabilitar este insumo:
                    </p>
                    <ul className="list-disc pl-4 space-y-1 text-foreground/90">
                      <li>
                        Dejará de generar notificaciones y alertas de stock
                        crítico o vencimiento.
                      </li>
                      <li>
                        No aparecerá disponible para nuevas compras, preórdenes
                        ni solicitudes internas.
                      </li>
                      <li>
                        Su historial, Kardex y registros previos se conservarán
                        intactos, y podrás reactivarlo cuando lo necesites desde
                        la pestaña <strong>Deshabilitados</strong>.
                      </li>
                    </ul>

                    {Number(statusTargetProduct.totalStock ?? 0) > 0 && (
                      <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300 flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                        <div className="space-y-0.5">
                          <span className="font-semibold block">
                            Este producto aún registra existencias físicas
                          </span>
                          <span>
                            Saldo actual:{" "}
                            <strong className="font-mono">
                              {Number(statusTargetProduct.totalStock ?? 0)}{" "}
                              {statusTargetProduct.baseUnit?.abbreviation ||
                                "UND"}
                            </strong>
                            . Sus lotes permanecerán visibles en su ficha y
                            podrás descargarlos por ajuste o merma si lo
                            requieres.
                          </span>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              <DialogFooter className="pt-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setStatusTargetProduct(null)}
                  disabled={updatingStatus}
                  className="cursor-pointer"
                >
                  Cancelar
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={
                    statusTargetProduct.isActive === false
                      ? "default"
                      : "destructive"
                  }
                  onClick={() => void handleConfirmToggleStatus()}
                  disabled={updatingStatus}
                  className={cn(
                    "gap-1.5 cursor-pointer",
                    statusTargetProduct.isActive === false &&
                      "bg-emerald-600 hover:bg-emerald-700 text-white"
                  )}
                >
                  {updatingStatus && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  )}
                  {statusTargetProduct.isActive === false
                    ? updatingStatus
                      ? "Reactivando..."
                      : "Reactivar Insumo"
                    : updatingStatus
                      ? "Deshabilitando..."
                      : "Deshabilitar Insumo"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function ProductsPage() {
  return (
    <Suspense
      fallback={
        <div className="py-16 text-center text-muted-foreground text-xs">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto text-primary mb-2" />
          Cargando inventario de insumos...
        </div>
      }
    >
      <ProductsPageContent />
    </Suspense>
  );
}
