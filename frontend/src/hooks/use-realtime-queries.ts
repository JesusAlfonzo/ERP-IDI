"use client";

import { useQuery } from "@tanstack/react-query";
import { DashboardClientService } from "@/services/dashboard.service";
import { CurrencyService } from "@/services/currency.service";

export function useDashboardMetricsQuery(enabled = true) {
  return useQuery({
    queryKey: ["dashboard", "metrics"],
    queryFn: () => DashboardClientService.getMetrics(),
    staleTime: 45_000,
    enabled,
  });
}

export function useNotificationsQuery(
  excludeIds: string[] = [],
  enabled = true,
) {
  return useQuery({
    queryKey: ["notifications", excludeIds.join(",")],
    queryFn: () => DashboardClientService.getNotifications(excludeIds),
    staleTime: 30_000,
    enabled,
  });
}

export function useExchangeRatesQuery(enabled = true) {
  return useQuery({
    queryKey: ["exchange-rates", "current"],
    queryFn: () => CurrencyService.getCurrentRates(),
    staleTime: 60_000,
    enabled,
  });
}

export function useCurrenciesQuery(enabled = true) {
  return useQuery({
    queryKey: ["currencies", "list"],
    queryFn: () => CurrencyService.getCurrencies(),
    staleTime: 120_000,
    enabled,
  });
}
