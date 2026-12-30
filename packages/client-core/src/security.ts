import { createCompositeIdentityV1, type CompositeIdentityV1 } from '@open-e2ee/signal-protocol-sdk/keys';
import { generateCompositeSafetyNumber, type SafetyNumber } from '@open-e2ee/signal-protocol-sdk/safety';
import type { SignalProtocolLocalStore } from '@open-e2ee/signal-protocol-sdk';
import type { ApiClient } from './api.js';
import type { MessageStore } from './types.js';

const SUMMARY_META_KEY = 'safety:summary';

export interface SafetyNumberDto {
  peerId: string;
  /** 60 haneli, 5'li gruplar hâlinde güvenlik numarası */
  numeric: string;
  /** 30 emojilik temsil */
  emojis: string;
  hex: string;
  qrData: string;
  verified: boolean;
  changed: boolean;
  changedAt: string | null;
  knownAt: string | null;
}

export interface PeerSecurityState {
  verified: boolean;
  changed: boolean;
  changedAt: string | null;
}

interface PeerSecurityRecord {
  knownHex: string;
  knownAt: string;
  verifiedHex: string | null;
  changedAt: string | null;
  /** Ucuz değişiklik ön kontrolü için gözlemlenen uzak kimliğin JSON'u. */
  identityJson?: string;
}

type SecuritySummary = Record<string, PeerSecurityRecord>;

type LocalIdentitySource = Pick<SignalProtocolLocalStore, 'getIdentityKey'>;

export async function localCompositeIdentity(storage: LocalIdentitySource): Promise<CompositeIdentityV1> {
  const identity = await storage.getIdentityKey();
  if (!identity) throw new Error('Cihaz kimliği bulunamadı.');
  return createCompositeIdentityV1(identity);
}

/** Sunucudaki cihaz listesinden kişinin hesap (ACI) kimliğini okur. Tüm cihazlar aynı kimliği paylaşır. */
export async function fetchPeerCompositeIdentity(
  api: ApiClient,
  peerId: string,
): Promise<CompositeIdentityV1 | null> {
  const { devices } = await api.listDevices(peerId);
  const device = devices.find((candidate) => candidate.identity !== null && candidate.registrationId !== null);
  return device ? (device.identity as CompositeIdentityV1) : null;
}

export function computeSafetyNumber(input: {
  localUserId: string;
  localIdentity: CompositeIdentityV1;
  remoteUserId: string;
  remoteIdentity: CompositeIdentityV1;
}): SafetyNumber {
  return generateCompositeSafetyNumber(
    input.localIdentity,
    input.remoteIdentity,
    input.localUserId,
    input.remoteUserId,
  );
}

function toDto(
  peerId: string,
  numbers: SafetyNumber,
  record: PeerSecurityRecord,
): SafetyNumberDto {
  const currentVerified = record.verifiedHex !== null && record.verifiedHex === numbers.hex;
  return {
    peerId,
    numeric: numbers.numeric,
    emojis: numbers.emojis,
    hex: numbers.hex,
    qrData: numbers.qrData,
    verified: currentVerified && record.changedAt === null,
    changed: record.changedAt !== null,
    changedAt: record.changedAt,
    knownAt: record.knownAt,
  };
}

/**
 * Kişi başına güvenlik numarası durumunu izler.
 *
 * - İlk hesaplanan kimlik "bilinen" olarak kaydedilir (TOFU).
 * - Kimlik değişirse `changedAt` işaretlenir; daha önce doğrulanmış bir numara
 *   varsa doğrulama düşer.
 * - Kullanıcı numarayı doğruladığında güncel parmak izi `verifiedHex` olarak
 *   kaydedilir; bir sonraki değişiklikte bu doğrulama otomatik geçersiz olur.
 */
export class PeerSecurityTracker {
  private summary: SecuritySummary | null = null;

  constructor(
    private readonly deps: {
      userId: string;
      api: ApiClient;
      messageStore: MessageStore;
    },
  ) {}

  private async loadSummary(): Promise<SecuritySummary> {
    if (this.summary !== null) return this.summary;
    const raw = await this.deps.messageStore.getMeta<SecuritySummary>(SUMMARY_META_KEY);
    this.summary = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    return this.summary;
  }

  private async saveSummary(): Promise<void> {
    if (this.summary !== null) await this.deps.messageStore.setMeta(SUMMARY_META_KEY, this.summary);
  }

  /** Motorun yayınlayabileceği özet güvenlik durumu (kişi başına). */
  async state(): Promise<Record<string, PeerSecurityState>> {
    const summary = await this.loadSummary();
    const result: Record<string, PeerSecurityState> = {};
    for (const [peerId, record] of Object.entries(summary)) {
      result[peerId] = {
        verified: record.verifiedHex !== null && record.verifiedHex === record.knownHex && record.changedAt === null,
        changed: record.changedAt !== null,
        changedAt: record.changedAt,
      };
    }
    return result;
  }

  async known(peerId: string): Promise<PeerSecurityRecord | null> {
    const summary = await this.loadSummary();
    return summary[peerId] ?? null;
  }

  /**
   * Gözlemlenen uzak kimliği kaydeder; kimlik daha önce kaydedilenden farklıysa
   * değişikliği işaretler ve `true` döner. Yeni/aynı kayıtta `false` döner.
   */
  async observe(
    peerId: string,
    remoteIdentity: CompositeIdentityV1,
    localIdentity: CompositeIdentityV1,
  ): Promise<boolean> {
    const identityJson = JSON.stringify(remoteIdentity);
    const summary = await this.loadSummary();
    const existing = summary[peerId];
    // Sık gönderim yolunda pahalı güvenlik numarası hesabını yalnızca kimlik
    // değiştiğinde (veya ilk kayıtta) çalıştır.
    if (existing && existing.identityJson === identityJson) return false;
    const numbers = computeSafetyNumber({
      localUserId: this.deps.userId,
      localIdentity,
      remoteUserId: peerId,
      remoteIdentity,
    });
    const now = new Date().toISOString();
    if (!existing) {
      summary[peerId] = {
        knownHex: numbers.hex,
        knownAt: now,
        verifiedHex: null,
        changedAt: null,
        identityJson,
      };
      await this.saveSummary();
      return false;
    }
    if (existing.knownHex === numbers.hex) {
      existing.identityJson = identityJson;
      await this.saveSummary();
      return false;
    }
    summary[peerId] = {
      knownHex: numbers.hex,
      knownAt: now,
      verifiedHex: existing.verifiedHex === numbers.hex ? existing.verifiedHex : null,
      changedAt: existing.changedAt ?? now,
      identityJson,
    };
    await this.saveSummary();
    return true;
  }

  /** Sunucudaki güncel kimlikle güvenlik numarasını hesaplar ve durumu günceller. */
  async safetyNumber(peerId: string, localIdentity: CompositeIdentityV1): Promise<SafetyNumberDto> {
    if (peerId === this.deps.userId) throw new Error('Kendi hesabınız için güvenlik numarası hesaplanmaz.');
    const remoteIdentity = await fetchPeerCompositeIdentity(this.deps.api, peerId);
    if (!remoteIdentity) {
      throw new Error('Bu kişinin şifreleme kimliği henüz yayınlanmamış. Karşı taraf uygulamaya giriş yapmalı.');
    }
    const numbers = computeSafetyNumber({
      localUserId: this.deps.userId,
      localIdentity,
      remoteUserId: peerId,
      remoteIdentity,
    });
    await this.observe(peerId, remoteIdentity, localIdentity);
    const record = (await this.known(peerId))!;
    return toDto(peerId, numbers, record);
  }

  /** Kullanıcı güncel numarayı doğruladı: parmak izi kaydedilir, değişiklik uyarısı kalkar. */
  async verify(peerId: string, localIdentity: CompositeIdentityV1): Promise<SafetyNumberDto> {
    if (peerId === this.deps.userId) throw new Error('Kendi hesabınız doğrulanamaz.');
    const remoteIdentity = await fetchPeerCompositeIdentity(this.deps.api, peerId);
    if (!remoteIdentity) throw new Error('Bu kişinin şifreleme kimliği henüz yayınlanmamış.');
    const numbers = computeSafetyNumber({
      localUserId: this.deps.userId,
      localIdentity,
      remoteUserId: peerId,
      remoteIdentity,
    });
    await this.observe(peerId, remoteIdentity, localIdentity);
    const summary = await this.loadSummary();
    summary[peerId] = {
      knownHex: numbers.hex,
      knownAt: summary[peerId]?.knownAt ?? new Date().toISOString(),
      verifiedHex: numbers.hex,
      changedAt: null,
      identityJson: JSON.stringify(remoteIdentity),
    };
    await this.saveSummary();
    return toDto(peerId, numbers, summary[peerId]);
  }

  async unverify(peerId: string, localIdentity: CompositeIdentityV1): Promise<SafetyNumberDto> {
    const info = await this.safetyNumber(peerId, localIdentity);
    const summary = await this.loadSummary();
    const record = summary[peerId];
    if (record) {
      summary[peerId] = { ...record, verifiedHex: null };
      await this.saveSummary();
    }
    return { ...info, verified: false };
  }
}
