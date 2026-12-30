import type { EnvelopeDto, PushNewMessageData } from '@sirdas/shared';
import type { AppConfig } from './config.js';
import type { Store } from './store.js';

export interface PushMessage {
  token: string;
  data: PushNewMessageData;
}

export interface PushSendResult {
  successCount: number;
  failureCount: number;
  errors: string[];
}

export interface PushProvider {
  send(messages: PushMessage[]): Promise<PushSendResult>;
}

const EMPTY_RESULT: PushSendResult = { successCount: 0, failureCount: 0, errors: [] };

export interface ExpoPushProviderOptions {
  accessToken?: string | null;
  fetchImpl?: typeof fetch;
  endpoint?: string;
  timeoutMs?: number;
}

/**
 * Expo Push Service istemcisi.
 *
 * Bildirim başlığı ve gövdesi her zaman geneldir. Yük yalnızca opak zarf
 * kimliğini taşır; mesaj içeriği, gönderen adı veya önizleme içermez.
 */
export class ExpoPushProvider implements PushProvider {
  private readonly endpoint: string;
  private readonly timeoutMs: number;

  constructor(private readonly options: ExpoPushProviderOptions = {}) {
    this.endpoint = options.endpoint ?? 'https://exp.host/--/api/v2/push/send';
    this.timeoutMs = options.timeoutMs ?? 8000;
  }

  async send(messages: PushMessage[]): Promise<PushSendResult> {
    if (messages.length === 0) return { ...EMPTY_RESULT, errors: [] };
    const fetchImpl = this.options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    const result: PushSendResult = { successCount: 0, failureCount: 0, errors: [] };
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    };
    if (this.options.accessToken) headers.Authorization = `Bearer ${this.options.accessToken}`;

    for (let offset = 0; offset < messages.length; offset += 100) {
      const chunk = messages.slice(offset, offset + 100);
      const payload = chunk.map((message) => ({
        to: message.token,
        title: 'Sırdaş',
        body: 'Yeni bir mesajınız var.',
        data: message.data,
        sound: 'default',
        priority: 'high',
        channelId: 'messages',
      }));

      let response: Response;
      try {
        response = await fetchImpl(this.endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch {
        result.failureCount += chunk.length;
        result.errors.push('PUSH_NETWORK_ERROR');
        continue;
      }

      if (!response.ok) {
        result.failureCount += chunk.length;
        result.errors.push(`PUSH_HTTP_${response.status}`);
        continue;
      }

      let tickets: { status?: string; message?: string }[] = [];
      try {
        const body = (await response.json()) as { data?: { status?: string; message?: string }[] };
        tickets = Array.isArray(body.data) ? body.data : [];
      } catch {
        result.failureCount += chunk.length;
        result.errors.push('PUSH_INVALID_RESPONSE');
        continue;
      }

      for (const ticket of tickets) {
        if (ticket.status === 'ok') {
          result.successCount += 1;
        } else {
          result.failureCount += 1;
          result.errors.push(ticket.message ? `PUSH_TICKET_ERROR: ${ticket.message}` : 'PUSH_TICKET_ERROR');
        }
      }
      if (tickets.length < chunk.length) {
        result.failureCount += chunk.length - tickets.length;
        result.errors.push('PUSH_MISSING_TICKETS');
      }
    }
    return result;
  }
}

/** Push kapalıyken veya testlerde kullanılan sessiz sağlayıcı. */
export class NoopPushProvider implements PushProvider {
  async send(_messages: PushMessage[]): Promise<PushSendResult> {
    return { ...EMPTY_RESULT, errors: [] };
  }
}

export function createPushProvider(config: AppConfig): PushProvider {
  if (!config.pushEnabled) return new NoopPushProvider();
  return new ExpoPushProvider({ accessToken: config.expoAccessToken });
}

/**
 * Alıcının etkin cihazına içeriksiz "yeni mesaj" bildirimi gönderir.
 * Token yoksa sağlayıcı çağrılmaz. Başarısızlıklar mesaj teslimini etkilemez.
 */
export async function sendNewMessagePush(
  store: Store,
  provider: PushProvider,
  envelope: EnvelopeDto,
): Promise<PushSendResult> {
  const tokens = store
    .listPushTokens(envelope.recipientUserId, envelope.recipientDeviceId)
    .filter((entry) => entry.provider === 'expo');
  if (tokens.length === 0) return { ...EMPTY_RESULT, errors: [] };
  return provider.send(
    tokens.map((entry) => ({
      token: entry.token,
      data: { type: 'new_message', envelopeId: envelope.id },
    })),
  );
}
