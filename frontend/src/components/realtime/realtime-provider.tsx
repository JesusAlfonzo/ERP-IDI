"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { connectSocket, disconnectSocket } from "@/lib/socket";
import { apiClient } from "@/lib/api-client";
import { AuthService } from "@/services/auth.service";
import { toast } from "@/utils/toast";
import type { AuthUser } from "@/types/auth";

interface RealtimeContextValue {
  isConnected: boolean;
}

interface RealtimeNotificationEvent {
  title: string;
  message: string;
  type?: "INFO" | "WARNING" | "ALERT" | "SUCCESS";
  link?: string;
}

interface ExchangeRateUpdatedEvent {
  usdRate: number;
  eurRate: number;
  effectiveDate: string;
  updatedAt: string;
}

interface ExportCompletedEvent {
  jobId: string;
  type: "inventory-valuation" | "kardex";
  filename: string;
  downloadUrl: string;
  completedAt: string;
}

interface ExportFailedEvent {
  jobId: string;
  type: "inventory-valuation" | "kardex";
  error: string;
}

interface ForceLogoutEvent {
  reason: string;
  timestamp: string;
}

const RealtimeContext = createContext<RealtimeContextValue>({
  isConnected: false,
});

export function useRealtime(): RealtimeContextValue {
  return useContext(RealtimeContext);
}

async function triggerAuthenticatedCsvDownload(
  downloadUrl: string,
  filename: string,
): Promise<void> {
  try {
    const cleanUrl = downloadUrl.replace(/^\/api/, "");
    const response = await apiClient.get(cleanUrl, {
      responseType: "blob",
    });
    const blob = new Blob([response.data], {
      type: "text/csv;charset=utf-8;",
    });
    const objectUrl = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.setAttribute("download", filename);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(objectUrl);
  } catch {
    toast.error("No se pudo descargar el archivo CSV generado.");
  }
}

export function RealtimeProvider({
  user,
  children,
}: {
  user: AuthUser | null;
  children: ReactNode;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [isConnected, setIsConnected] = useState(false);

  useEffect(() => {
    if (!user) {
      disconnectSocket();
      return;
    }

    const token = AuthService.getToken();
    if (!token) {
      return;
    }

    const socket = connectSocket(token);

    const handleConnect = () => {
      setIsConnected(true);
    };

    const handleDisconnect = () => {
      setIsConnected(false);
    };

    const handleNotificationsRefresh = () => {
      window.dispatchEvent(new CustomEvent("idi:notifications-refresh"));
      void queryClient.invalidateQueries({ queryKey: ["notifications"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    };

    const handleNewNotification = (payload: RealtimeNotificationEvent) => {
      window.dispatchEvent(new CustomEvent("idi:notifications-refresh"));
      void queryClient.invalidateQueries({ queryKey: ["notifications"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      if (payload?.title && payload?.message) {
        toast.notification({
          title: payload.title,
          message: payload.message,
          type: payload.type ?? "INFO",
          onClick: payload.link
            ? () => {
                router.push(payload.link!);
              }
            : undefined,
        });
      }
    };

    const handleExchangeRateUpdated = (payload: ExchangeRateUpdatedEvent) => {
      window.dispatchEvent(
        new CustomEvent("idi:exchange-rate-updated", { detail: payload }),
      );
      void queryClient.invalidateQueries({ queryKey: ["exchange-rates"] });
      void queryClient.invalidateQueries({ queryKey: ["currencies"] });
      if (typeof payload?.usdRate === "number") {
        toast.info(
          `Tasa BCV actualizada: USD ${payload.usdRate.toFixed(2)} Bs.`,
        );
      }
    };

    const handleExportCompleted = (payload: ExportCompletedEvent) => {
      toast.notification({
        title: "Exportación CSV lista",
        message: `El archivo ${payload.filename} se generó correctamente.`,
        type: "SUCCESS",
        onClick: () => {
          void triggerAuthenticatedCsvDownload(
            payload.downloadUrl,
            payload.filename,
          );
        },
        duration: 10000,
      });
    };

    const handleExportFailed = (payload: ExportFailedEvent) => {
      toast.error(
        `Error generando exportación (${payload.type}): ${payload.error}`,
      );
    };

    const handleForceLogout = (payload: ForceLogoutEvent) => {
      toast.error(
        payload?.reason ||
          "Tu sesión fue cerrada por seguridad. Inicia sesión nuevamente.",
        { duration: 5000 },
      );
      disconnectSocket();
      window.setTimeout(() => {
        AuthService.clearSession();
        window.location.replace("/login");
      }, 600);
    };

    socket.on("connect", handleConnect);
    socket.on("disconnect", handleDisconnect);
    socket.on("notifications:refresh", handleNotificationsRefresh);
    socket.on("notification:new", handleNewNotification);
    socket.on("exchange-rate:updated", handleExchangeRateUpdated);
    socket.on("export:completed", handleExportCompleted);
    socket.on("export:failed", handleExportFailed);
    socket.on("auth:force-logout", handleForceLogout);

    return () => {
      socket.off("connect", handleConnect);
      socket.off("disconnect", handleDisconnect);
      socket.off("notifications:refresh", handleNotificationsRefresh);
      socket.off("notification:new", handleNewNotification);
      socket.off("exchange-rate:updated", handleExchangeRateUpdated);
      socket.off("export:completed", handleExportCompleted);
      socket.off("export:failed", handleExportFailed);
      socket.off("auth:force-logout", handleForceLogout);
      disconnectSocket();
    };
  }, [user, router, queryClient]);

  const value = useMemo(() => ({ isConnected }), [isConnected]);

  return (
    <RealtimeContext.Provider value={value}>
      {children}
    </RealtimeContext.Provider>
  );
}
