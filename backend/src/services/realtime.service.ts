import { getIO } from '../config/socket.js';

export interface RealtimeNotificationPayload {
  title: string;
  message: string;
  type: 'INFO' | 'WARNING' | 'ALERT' | 'SUCCESS';
  link?: string;
  createdAt?: string;
}

export interface ExchangeRateUpdatedPayload {
  usdRate: number;
  eurRate: number;
  effectiveDate: string;
  updatedAt: string;
}

export interface ExportCompletedPayload {
  jobId: string;
  type: 'inventory-valuation' | 'kardex';
  filename: string;
  downloadUrl: string;
  completedAt: string;
}

export interface ExportFailedPayload {
  jobId: string;
  type: 'inventory-valuation' | 'kardex';
  error: string;
}

export class RealtimeService {
  static emitToUser(userId: number, event: string, payload: unknown): void {
    const io = getIO();
    if (!io) return;
    io.to(`user:${userId}`).emit(event, payload);
  }

  static emitToRoles(roles: string[], event: string, payload: unknown): void {
    const io = getIO();
    if (!io || roles.length === 0) return;

    let emitter = io.to(`role:${roles[0]}`);
    for (let i = 1; i < roles.length; i++) {
      emitter = emitter.to(`role:${roles[i]}`);
    }
    emitter.emit(event, payload);
  }

  static emitToAll(event: string, payload: unknown): void {
    const io = getIO();
    if (!io) return;
    io.to('broadcast:authenticated').emit(event, payload);
  }

  static notifyUser(
    userId: number,
    notification: RealtimeNotificationPayload
  ): void {
    const payload = {
      ...notification,
      createdAt: notification.createdAt ?? new Date().toISOString(),
    };
    this.emitToUser(userId, 'notification:new', payload);
    this.emitToUser(userId, 'notifications:refresh', {
      ts: Date.now(),
    });
  }

  static notifyRoles(
    roles: string[],
    notification: RealtimeNotificationPayload
  ): void {
    const payload = {
      ...notification,
      createdAt: notification.createdAt ?? new Date().toISOString(),
    };
    this.emitToRoles(roles, 'notification:new', payload);
    this.emitToRoles(roles, 'notifications:refresh', {
      ts: Date.now(),
    });
  }

  static notifyExchangeRateUpdated(payload: ExchangeRateUpdatedPayload): void {
    this.emitToAll('exchange-rate:updated', payload);
  }

  static notifyExportCompleted(
    userId: number,
    payload: ExportCompletedPayload
  ): void {
    this.emitToUser(userId, 'export:completed', payload);
  }

  static notifyExportFailed(
    userId: number,
    payload: ExportFailedPayload
  ): void {
    this.emitToUser(userId, 'export:failed', payload);
  }

  static forceLogoutUser(userId: number, reason: string): void {
    const io = getIO();
    if (!io) return;

    io.to(`user:${userId}`).emit('auth:force-logout', {
      reason,
      timestamp: new Date().toISOString(),
    });

    // Desconectar sockets activos del usuario tras emitir el aviso
    setTimeout(() => {
      const currentIO = getIO();
      if (currentIO) {
        currentIO.in(`user:${userId}`).disconnectSockets(true);
      }
    }, 250);
  }
}
