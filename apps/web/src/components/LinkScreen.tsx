import { useEffect, useRef, useState } from 'react';
import type { UserDto } from '@sirdas/shared';
import {
  cancelLinkRequest,
  completeLinkRequest,
  startLinkRequest,
  type PendingLink,
} from '../lib/link';
import { BrandMark, LockIcon } from './Icons';

interface LinkScreenProps {
  user: UserDto;
  onLinked: () => void | Promise<void>;
  onCancel: () => Promise<void>;
}

type LinkStatus = 'starting' | 'waiting' | 'completing' | 'error';

/**
 * Bağlı cihaz (deviceId 2–5) için cihaz bağlama ekranı: yeni cihaz bağlantı
 * kodunu gösterir; kullanıcı kodu mevcut cihazda "Cihazlar → Yeni cihaz bağla"
 * alanına yapıştırır. Kod yalnızca hesap kimliğini şifreli aktarmak için kullanılır.
 */
export function LinkScreen({ user, onLinked, onCancel }: LinkScreenProps) {
  const [request, setRequest] = useState<PendingLink | null>(null);
  const [status, setStatus] = useState<LinkStatus>('starting');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const requestRef = useRef<PendingLink | null>(null);
  const activeRef = useRef(true);
  const onLinkedRef = useRef(onLinked);
  onLinkedRef.current = onLinked;

  async function run() {
    setStatus('starting');
    setError(null);
    setCopied(false);
    setRequest(null);
    let pending: PendingLink | null = null;
    try {
      pending = await startLinkRequest();
      if (!activeRef.current) {
        await cancelLinkRequest(pending.requestId);
        return;
      }
      requestRef.current = pending;
      setRequest(pending);
      setStatus('waiting');
      await completeLinkRequest(pending.requestId, user.id);
      requestRef.current = null;
      if (!activeRef.current) return;
      setStatus('completing');
      await onLinkedRef.current();
    } catch (caught) {
      requestRef.current = null;
      if (!activeRef.current) return;
      setError(caught instanceof Error && caught.message ? caught.message : 'Cihaz bağlanamadı.');
      setStatus('error');
    }
  }

  useEffect(() => {
    activeRef.current = true;
    void run();
    return () => {
      activeRef.current = false;
      const pending = requestRef.current;
      requestRef.current = null;
      if (pending) void cancelLinkRequest(pending.requestId);
    };
    // Yalnızca bir kez başlat; geri çağrılar ref üzerinden güncel tutulur.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function copyCode() {
    if (!request) return;
    try {
      await navigator.clipboard.writeText(request.pairingCode);
      setCopied(true);
    } catch {
      setCopied(false);
      setError('Kod panoya kopyalanamadı. Kod alanından elle kopyalayın.');
    }
  }

  return (
    <div className="center-screen">
      <div className="center-card link-card">
        <BrandMark size={56} />
        <h1>Bu cihazı hesabınıza bağlayın</h1>
        <p>
          <strong>{user.email}</strong> hesabına yeni bir cihaz ekleniyor. Bağlantı kodu 5 dakika
          geçerlidir ve tek kullanımlıktır; hesap kimliğinizi bu cihaza uçtan uca şifreli olarak
          aktarmak için kullanılır.{' '}
          <LockIcon size={12} /> Sunucu kodunuzu veya anahtarlarınızı göremez.
        </p>

        {status === 'starting' && (
          <p className="link-status">
            <span className="spinner" aria-hidden="true" /> Bağlantı kodu hazırlanıyor…
          </p>
        )}

        {request && status !== 'error' && (
          <>
            <label className="link-code-label" htmlFor="link-pairing-code">
              Bağlantı kodu
            </label>
            <textarea
              id="link-pairing-code"
              className="link-code"
              aria-label="Bağlantı kodu"
              readOnly
              rows={5}
              value={request.pairingCode}
              onFocus={(event) => event.currentTarget.select()}
            />
            <div className="link-actions">
              <button type="button" className="ghost-button" onClick={() => void copyCode()}>
                {copied ? 'Kopyalandı' : 'Kodu kopyala'}
              </button>
            </div>
            <ol className="link-steps">
              <li>
                Hesabınızın açık olduğu diğer cihazda <strong>Cihazlar</strong> →{' '}
                <strong>+ Yeni cihaz bağla</strong> bölümünü açın.
              </li>
              <li>Bu kodu oraya yapıştırıp <strong>Cihazı bağla</strong>'ya basın.</li>
              <li>Onaydan sonra bu cihaz otomatik olarak açılacak.</li>
            </ol>
            {status === 'waiting' && (
              <p className="link-status" role="status">
                <span className="spinner" aria-hidden="true" /> Diğer cihazdan onay bekleniyor…
              </p>
            )}
            {status === 'completing' && (
              <p className="link-status" role="status">
                <span className="spinner" aria-hidden="true" /> Hesap kimliği aktarılıyor…
              </p>
            )}
          </>
        )}

        {status === 'error' && (
          <>
            <div className="form-error" role="alert" aria-live="polite">
              {error ?? 'Cihaz bağlanamadı.'}
            </div>
            <div className="center-actions">
              <button type="button" className="primary-button" onClick={() => void run()}>
                Yeni kod oluştur
              </button>
            </div>
          </>
        )}

        <button type="button" className="auth-link" onClick={() => void onCancel()}>
          Vazgeç ve giriş ekranına dön
        </button>
      </div>
    </div>
  );
}
