import { randomBytes } from 'node:crypto';
import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { EnvelopeDto, ReceiptEventDto, WsServerEvent } from '@sirdas/shared';
import type { Store } from './store.js';

interface ClientConnection {
  ws: WebSocket;
  userId: string;
  deviceId: number;
  alive: boolean;
}

export interface WsTicket {
  userId: string;
  deviceId: number;
  expiresAt: number;
}

const TICKET_TTL_MS = 30_000;

/** Kısa ömürlü, tek kullanımlık WebSocket biletleri. */
export class WsTicketStore {
  private readonly tickets = new Map<string, WsTicket>();

  issue(userId: string, deviceId: number): string {
    const now = Date.now();
    for (const [key, ticket] of this.tickets) {
      if (ticket.expiresAt < now) this.tickets.delete(key);
    }
    const ticket = randomBytes(24).toString('base64url');
    this.tickets.set(ticket, { userId, deviceId, expiresAt: now + TICKET_TTL_MS });
    return ticket;
  }

  consume(ticket: string): WsTicket | null {
    const found = this.tickets.get(ticket);
    this.tickets.delete(ticket);
    if (!found || found.expiresAt < Date.now()) return null;
    return found;
  }
}

/**
 * Gerçek zamanlı teslim katmanı. Sunucu yalnızca opak zarfı ve teslim
 * makbuzlarını iletir; hiçbir noktada düz metin görmez.
 */
export class RealtimeHub {
  private readonly wss = new WebSocketServer({ noServer: true });
  private readonly connections = new Map<string, Set<ClientConnection>>();
  private readonly heartbeat: NodeJS.Timeout;
  private closed = false;

  constructor(private readonly store: Store) {
    this.heartbeat = setInterval(() => this.sweep(), 30_000);
    this.heartbeat.unref();
  }

  attach(server: HttpServer, consumeTicket: (ticket: string) => WsTicket | null): void {
    server.on('upgrade', (request, socket, head) => {
      let url: URL;
      try {
        url = new URL(request.url ?? '', 'http://localhost');
      } catch {
        socket.destroy();
        return;
      }
      if (url.pathname !== '/ws') {
        socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      const ticket = url.searchParams.get('ticket') ?? '';
      const auth = ticket ? consumeTicket(ticket) : null;
      if (!auth) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      if (!this.store.getDeviceRow(auth.userId, auth.deviceId)) {
        socket.write('HTTP/1.1 409 Conflict\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(request, socket, head, (ws) => {
        this.handleConnection(ws, { userId: auth.userId, deviceId: auth.deviceId });
      });
    });
  }

  private handleConnection(ws: WebSocket, context: { userId: string; deviceId: number }): void {
    const connection: ClientConnection = {
      ws,
      userId: context.userId,
      deviceId: context.deviceId,
      alive: true,
    };
    let set = this.connections.get(context.userId);
    if (!set) {
      set = new Set();
      this.connections.set(context.userId, set);
    }
    set.add(connection);

    ws.on('pong', () => {
      connection.alive = true;
    });
    ws.on('close', () => {
      set?.delete(connection);
      if (set && set.size === 0) this.connections.delete(context.userId);
    });
    ws.on('error', () => {
      // close olayı temizleyecek
    });

    this.send(connection, { type: 'ready', userId: context.userId, deviceId: context.deviceId });
  }

  private send(connection: ClientConnection, event: WsServerEvent): void {
    if (connection.ws.readyState === WebSocket.OPEN) {
      connection.ws.send(JSON.stringify(event));
    }
  }

  notifyMessage(recipientUserId: string, recipientDeviceId: number, envelope: EnvelopeDto): number {
    let count = 0;
    for (const connection of this.connections.get(recipientUserId) ?? []) {
      if (connection.deviceId !== recipientDeviceId) continue;
      this.send(connection, { type: 'message', envelope });
      count += 1;
    }
    return count;
  }

  notifyReceipt(senderUserId: string, event: ReceiptEventDto): void {
    for (const connection of this.connections.get(senderUserId) ?? []) {
      this.send(connection, { type: 'receipt', event });
    }
  }

  /** Yalnızca kaldırılan cihazın açık bağlantılarını bilgilendirip kapatır. */
  notifyDeviceRemoved(userId: string, deviceId: number): void {
    const set = this.connections.get(userId);
    if (!set) return;
    for (const connection of [...set]) {
      if (connection.deviceId !== deviceId) continue;
      this.send(connection, {
        type: 'device_replaced',
        message: 'Bu cihaz hesabınızdan kaldırıldı.',
      });
      connection.ws.close(4001, 'DEVICE_REMOVED');
      set.delete(connection);
    }
    if (set.size === 0) this.connections.delete(userId);
  }

  /** Hesap silindiğinde kullanıcının tüm açık oturumlarını bilgilendirip kapatır. */
  notifyAccountDeleted(userId: string): void {
    for (const connection of this.connections.get(userId) ?? []) {
      this.send(connection, { type: 'account_deleted', message: 'Bu hesap silindi.' });
      connection.ws.close(4002, 'ACCOUNT_DELETED');
    }
    this.connections.delete(userId);
  }

  private sweep(): void {
    for (const set of this.connections.values()) {
      for (const connection of set) {
        if (!connection.alive) {
          connection.ws.terminate();
          continue;
        }
        connection.alive = false;
        try {
          connection.ws.ping();
        } catch {
          connection.ws.terminate();
        }
      }
    }
  }

  connectionCount(): number {
    let total = 0;
    for (const set of this.connections.values()) total += set.size;
    return total;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.heartbeat);
    for (const set of this.connections.values()) {
      for (const connection of set) connection.ws.terminate();
    }
    this.connections.clear();
    this.wss.close();
  }
}
