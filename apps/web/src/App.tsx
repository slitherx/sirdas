import { useCallback, useEffect, useRef, useState } from 'react';
import { LinkRequiredError } from '@sirdas/client-core';
import type { UserDto } from '@sirdas/shared';
import { AuthScreen } from './components/AuthScreen';
import { ChatApp } from './components/ChatApp';
import { LinkScreen } from './components/LinkScreen';
import { BrandMark } from './components/Icons';
import { ApiError, api } from './lib/api';
import { bootstrapDevice, wipeLocalDevice } from './lib/device';
import { MessengerEngine } from './lib/messenger';
import { signalManager } from './lib/signal';

type Phase = 'loading' | 'auth' | 'preparing' | 'chat' | 'link' | 'error';

export default function App() {
  const [phase, setPhase] = useState<Phase>('loading');
  const [user, setUser] = useState<UserDto | null>(null);
  const [engine, setEngine] = useState<MessengerEngine | null>(null);
  const [error, setError] = useState<string | null>(null);
  const engineRef = useRef<MessengerEngine | null>(null);

  const stopEngine = useCallback(() => {
    engineRef.current?.stop();
    engineRef.current = null;
    setEngine(null);
  }, []);

  const beginSession = useCallback(async (nextUser: UserDto) => {
    setUser(nextUser);
    setError(null);
    setPhase('preparing');
    let nextEngine: MessengerEngine | null = null;
    try {
      await bootstrapDevice(nextUser.id);
      nextEngine = new MessengerEngine(nextUser.id);
      await nextEngine.start();
      engineRef.current = nextEngine;
      setEngine(nextEngine);
      setPhase('chat');
    } catch (caught) {
      nextEngine?.stop();
      if (caught instanceof ApiError && (caught.status === 401 || caught.code === 'UNAUTHORIZED')) {
        await api.clearTokens();
        await signalManager.close().catch(() => undefined);
        setUser(null);
        setPhase('auth');
        return;
      }
      if (caught instanceof ApiError && caught.code === 'DEVICE_REPLACED') {
        // Bu cihaz başka bir cihazdan kaldırıldı; yerel oturum artık geçersiz.
        setUser(null);
        setError(caught.message);
        setPhase('error');
        return;
      }
      if (caught instanceof LinkRequiredError) {
        // Bağlı cihaz henüz hesap kimliğini almamış: bağlama ekranını göster.
        setUser(nextUser);
        setError(null);
        setPhase('link');
        return;
      }
      setError(
        caught instanceof Error && caught.message
          ? caught.message
          : 'Sunucuya ulaşılamadı. Lütfen tekrar deneyin.',
      );
      setPhase('error');
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!(await api.loadTokens())) {
        if (!cancelled) setPhase('auth');
        return;
      }
      try {
        const { user: restoredUser } = await api.me();
        if (cancelled) return;
        await beginSession(restoredUser);
      } catch (caught) {
        if (cancelled) return;
        if (caught instanceof ApiError && (caught.status === 401 || caught.code === 'UNAUTHORIZED')) {
          await api.clearTokens();
          setPhase('auth');
          return;
        }
        setError(
          caught instanceof Error && caught.message
            ? caught.message
            : 'Sunucuya ulaşılamadı. Lütfen tekrar deneyin.',
        );
        setPhase('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [beginSession]);

  useEffect(() => {
    const handleAuthExpired = () => {
      engineRef.current?.stop();
      engineRef.current = null;
      setEngine(null);
      setUser(null);
      void signalManager.close();
      setPhase('auth');
    };
    window.addEventListener('sirdas:auth-expired', handleAuthExpired);
    return () => {
      window.removeEventListener('sirdas:auth-expired', handleAuthExpired);
      engineRef.current?.stop();
    };
  }, []);

  const handleLogout = useCallback(async () => {
    stopEngine();
    await api.logout();
    try {
      await wipeLocalDevice();
    } catch {
      // yerel temizlik başarısız olsa bile oturum kapanır
    }
    setUser(null);
    setError(null);
    setPhase('auth');
  }, [stopEngine]);

  const handleDeleteAccount = useCallback(
    async (password: string) => {
      // Önce sunucu parolayı doğrulasın; yanlış parolada mevcut oturum sürer.
      await api.deleteAccount(password);
      stopEngine();
      try {
        await wipeLocalDevice();
      } catch {
        // yerel temizlik başarısız olsa bile hesap sunucuda silindi
      }
      setUser(null);
      setError(null);
      setPhase('auth');
    },
    [stopEngine],
  );

  if (phase === 'loading') {
    return (
      <div className="center-screen">
        <div className="center-card">
          <BrandMark size={56} />
          <h1>Sırdaş</h1>
          <p>
            <span className="spinner" aria-hidden="true" /> Güvenli oturum hazırlanıyor…
          </p>
        </div>
      </div>
    );
  }

  if (phase === 'auth') {
    return <AuthScreen onAuthenticated={beginSession} />;
  }

  if (phase === 'preparing') {
    return (
      <div className="center-screen">
        <div className="center-card">
          <BrandMark size={56} />
          <h1>Cihazınız hazırlanıyor</h1>
          <p>
            <span className="spinner" aria-hidden="true" /> Şifreleme anahtarları üretiliyor, geçmiş
            yükleniyor…
          </p>
          <span className="center-note">Özel anahtarlar bu cihazdan dışarı çıkmaz.</span>
        </div>
      </div>
    );
  }

  if (phase === 'error') {
    return (
      <div className="center-screen">
        <div className="center-card">
          <BrandMark size={56} />
          <h1>Oturum açılamadı</h1>
          <p className="center-error">{error ?? 'Beklenmeyen bir hata oluştu.'}</p>
          <div className="center-actions">
            {user && (
              <button type="button" className="primary-button" onClick={() => void beginSession(user)}>
                Tekrar dene
              </button>
            )}
            <button type="button" className="ghost-button" onClick={() => void handleLogout()}>
              {user ? 'Çıkış yap' : 'Giriş ekranına dön'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (phase === 'link' && user) {
    return <LinkScreen user={user} onLinked={() => beginSession(user)} onCancel={handleLogout} />;
  }

  if (phase === 'chat' && engine && user) {
    return (
      <ChatApp
        engine={engine}
        user={user}
        onLogout={handleLogout}
        onDeleteAccount={handleDeleteAccount}
      />
    );
  }

  return null;
}
