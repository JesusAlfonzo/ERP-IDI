import { apiClient } from "@/lib/api-client";
import type { ApiResponse } from "@/types/api";
import type { DashboardOverviewData } from "@/types/dashboard";

export type CustomReportType =
  | "USER_ACTIVITY"
  | "KARDEX"
  | "DEPARTMENT_CONSUMPTION"
  | "SUPPLIER_PAYMENTS"
  | "TREASURY_PAYMENTS"
  | "PREORDERS"
  | "BATCH_EXPIRATION";

export interface CustomReportFilterParams {
  reportType?: CustomReportType;
  startDate?: string;
  endDate?: string;
  productId?: number;
  categoryId?: number;
  supplierId?: number;
  departmentId?: number;
  userId?: number;
  movementType?: string;
  status?: string;
  search?: string;
  bankAccountId?: number;
  paymentMethod?: string;
  currency?: string;
  sourceType?: "PURCHASE_ORDER" | "SERVICE_ORDER";
}

export interface CustomReportData {
  reportType: CustomReportType;
  generatedAt: string;
  totalRecords: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  summary: Record<string, any>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  rows?: Record<string, any>[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  orders?: Record<string, any>[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  directPayments?: Record<string, any>[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supplierSummaries?: Record<string, any>[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userActionLogs?: Record<string, any>[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payments?: Record<string, any>[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  paymentOrders?: Record<string, any>[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  bankMovements?: Record<string, any>[];
}

export const ReportClientService = {
  async getDashboard(): Promise<DashboardOverviewData> {
    const response =
      await apiClient.get<ApiResponse<DashboardOverviewData>>(
        "/reports/dashboard",
      );
    if (!response.data.data) {
      throw new Error(response.data.message || "Error al obtener dashboard");
    }
    return response.data.data;
  },

  async getCustomReport(filters: CustomReportFilterParams): Promise<CustomReportData> {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") {
        params.append(k, String(v));
      }
    });
    const response = await apiClient.get<ApiResponse<CustomReportData>>(
      `/reports/custom?${params.toString()}`
    );
    if (!response.data.data) {
      throw new Error(response.data.message || "Error al generar reporte personalizado");
    }
    return response.data.data;
  },

  async downloadKardexCSV(): Promise<void> {
    const response = await apiClient.get("/exports/kardex", {
      responseType: "blob",
    });

    const blob = new Blob([response.data], { type: "text/csv;charset=utf-8;" });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute(
      "download",
      `kardex_${new Date().toISOString().slice(0, 10)}.csv`,
    );
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  },

  async downloadInventoryValuationCSV(): Promise<void> {
    const response = await apiClient.get("/exports/inventory-valuation", {
      responseType: "blob",
    });

    const blob = new Blob([response.data], { type: "text/csv;charset=utf-8;" });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute(
      "download",
      `valorizacion_${new Date().toISOString().slice(0, 10)}.csv`,
    );
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  },
};
