import { io, type Socket } from "socket.io-client";

let socketInstance: Socket | null = null;

function resolveSocketUrl(): string | undefined {
  const apiUrl =
    process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api";
  // Si se usa URL relativa (ej. "/api" detrás de Nginx en intranet),
  // retornar undefined conecta automáticamente a window.location.origin
  if (apiUrl.startsWith("/")) {
    return undefined;
  }
  return apiUrl.replace(/\/api\/?$/, "");
}

export function connectSocket(token: string): Socket {
  if (socketInstance) {
    socketInstance.auth = { token };
    if (!socketInstance.connected) {
      socketInstance.connect();
    }
    return socketInstance;
  }

  const targetUrl = resolveSocketUrl();
  const options = {
    auth: { token },
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1500,
    reconnectionDelayMax: 10000,
    withCredentials: true,
  };

  socketInstance = targetUrl ? io(targetUrl, options) : io(options);
  return socketInstance;
}

export function disconnectSocket(): void {
  if (!socketInstance) return;
  socketInstance.removeAllListeners();
  socketInstance.disconnect();
  socketInstance = null;
}

export function getSocket(): Socket | null {
  return socketInstance;
}
