import { createOneTimePreKeyUpload } from '@sirdas/e2ee';
import type { PreKeyStatusDto } from '@sirdas/shared';
import type { ApiClient } from './api.js';
import type { SignalSessionManager } from './signal.js';

export interface PreKeyMaintenanceOptions {
  lowEcThreshold?: number;
  lowKemThreshold?: number;
  refillEcCount?: number;
  refillKemCount?: number;
}

export interface PreKeyMaintenanceResult {
  replenished: boolean;
  before: PreKeyStatusDto;
  after: PreKeyStatusDto;
  addedEc: number;
  addedKem: number;
}

const EMPTY_STATUS: PreKeyStatusDto = {
  ecOneTimeCount: 0,
  kemOneTimeCount: 0,
  maxEcKeyId: 0,
  maxKemKeyId: 0,
};

export const DEFAULT_PREKEY_MAINTENANCE: Required<PreKeyMaintenanceOptions> = {
  lowEcThreshold: 15,
  lowKemThreshold: 3,
  refillEcCount: 40,
  refillKemCount: 8,
};

/**
 * Tek kullanımlık prekey havuzunu izler ve düşük stokta tamamlar.
 *
 * - İmzalı EC prekey / son çare KEM anahtarına dokunmaz; yalnızca yeni
 *   tek kullanımlık anahtarlar üretir.
 * - Yeni ID'ler sunucudaki `max*KeyId + 1` ile yerel kalan anahtarların
 *   üstünden başlar; tüketilmiş eski ID'lerle çakışmaz.
 * - Aynı anda yalnızca bir yenileme çalışır.
 * - Hata mesaj gönderimini/almayı engellemez; çağıran hatayı yutabilir.
 */
export class PreKeyMaintainer {
  private inFlight: Promise<PreKeyMaintenanceResult> | null = null;
  private readonly options: Required<PreKeyMaintenanceOptions>;

  constructor(
    private readonly deps: { api: ApiClient; signal: SignalSessionManager },
    options: PreKeyMaintenanceOptions = {},
  ) {
    this.options = { ...DEFAULT_PREKEY_MAINTENANCE, ...options };
  }

  ensure(): Promise<PreKeyMaintenanceResult> {
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.run().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async run(): Promise<PreKeyMaintenanceResult> {
    const session = this.deps.signal.getSession();
    if (!session) {
      return {
        replenished: false,
        before: { ...EMPTY_STATUS },
        after: { ...EMPTY_STATUS },
        addedEc: 0,
        addedKem: 0,
      };
    }

    const before = await this.deps.api.getPreKeyStatus();
    const ecNeeded = before.ecOneTimeCount < this.options.lowEcThreshold;
    const kemNeeded = before.kemOneTimeCount < this.options.lowKemThreshold;
    if (!ecNeeded && !kemNeeded) {
      return { replenished: false, before, after: before, addedEc: 0, addedKem: 0 };
    }

    // Olası önceki başarısız yüklemeden kalan yerel anahtarların üstüne çık.
    const localEc = await session.storage.getEcOneTimePreKeys();
    const localKem = await session.storage.getKemOneTimePreKeys();
    const localMaxEc = localEc.reduce((max, key) => Math.max(max, key.keyId), 0);
    const localMaxKem = localKem.reduce((max, key) => Math.max(max, key.keyId), 0);

    const upload = await createOneTimePreKeyUpload(session.storage, {
      ecOneTimeCount: ecNeeded ? this.options.refillEcCount : 0,
      kemOneTimeCount: kemNeeded ? this.options.refillKemCount : 0,
      ecStartId: Math.max(before.maxEcKeyId, localMaxEc) + 1,
      kemStartId: Math.max(before.maxKemKeyId, localMaxKem) + 1,
    });
    const result = await this.deps.api.uploadOneTimePreKeys(upload);
    return {
      replenished: true,
      before,
      after: result.status,
      addedEc: result.counts.ecAdded,
      addedKem: result.counts.kemAdded,
    };
  }
}

export function createPreKeyMaintainer(
  deps: { api: ApiClient; signal: SignalSessionManager },
  options: PreKeyMaintenanceOptions = {},
): PreKeyMaintainer {
  return new PreKeyMaintainer(deps, options);
}
