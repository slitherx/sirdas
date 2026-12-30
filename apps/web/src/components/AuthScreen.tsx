import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { UserDto } from '@sirdas/shared';
import { ApiError, api } from '../lib/api';
import { BrandMark, LockIcon, ShieldIcon, MessageIcon } from './Icons';

interface AuthScreenProps {
  onAuthenticated: (user: UserDto) => void | Promise<void>;
}

type Mode = 'login' | 'register' | 'forgot';

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [forgotSent, setForgotSent] = useState(false);
  const [resetToken, setResetToken] = useState<string | null>(() => {
    try {
      return new URLSearchParams(window.location.search).get('reset');
    } catch {
      return null;
    }
  });
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [verifyToken, setVerifyToken] = useState<string | null>(() => {
    try {
      return new URLSearchParams(window.location.search).get('verify');
    } catch {
      return null;
    }
  });
  const [verifying, setVerifying] = useState(() => Boolean(verifyToken));
  const [verificationEmail, setVerificationEmail] = useState<string | null>(null);
  const [resendBusy, setResendBusy] = useState(false);
  const [resendNote, setResendNote] = useState<string | null>(null);
  const attemptedVerifyToken = useRef<string | null>(null);

  // E-postadaki doğrulama bağlantısı: token'ı bir kez sunucuya gönder.
  useEffect(() => {
    if (!verifyToken || attemptedVerifyToken.current === verifyToken) return;
    attemptedVerifyToken.current = verifyToken;
    let cancelled = false;
    (async () => {
      try {
        const result = await api.verifyEmail(verifyToken);
        if (cancelled) return;
        window.history.replaceState({}, '', window.location.pathname);
        setVerifyToken(null);
        setVerifying(false);
        await onAuthenticated(result.user);
      } catch (caught) {
        if (cancelled) return;
        window.history.replaceState({}, '', window.location.pathname);
        setVerifyToken(null);
        setVerifying(false);
        setMode('login');
        setError(
          caught instanceof ApiError
            ? caught.message
            : 'E-posta adresi doğrulanamadı. Lütfen tekrar giriş yapın.',
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [verifyToken, onAuthenticated]);

  function showVerification(email: string) {
    setVerificationEmail(email);
    setResendNote(null);
    setError(null);
    setInfo(null);
  }

  async function handleResend() {
    if (!verificationEmail || resendBusy) return;
    setResendBusy(true);
    setResendNote(null);
    try {
      await api.resendVerification(verificationEmail);
      setResendNote(
        'Doğrulama bağlantısı gönderildi. Gelen kutunuzu ve spam klasörünüzü kontrol edin.',
      );
    } catch (caught) {
      setResendNote(
        caught instanceof ApiError
          ? caught.message
          : 'Bağlantı gönderilemedi. Lütfen kısa süre sonra tekrar deneyin.',
      );
    } finally {
      setResendBusy(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Lütfen geçerli bir e-posta adresi girin.');
      return;
    }
    if (mode === 'forgot') {
      setBusy(true);
      try {
        await api.forgotPassword(cleanEmail);
        setForgotSent(true);
      } catch (caught) {
        if (caught instanceof ApiError) setError(caught.message);
        else setError('İstek gönderilemedi. Lütfen tekrar deneyin.');
      } finally {
        setBusy(false);
      }
      return;
    }
    if (mode === 'register' && displayName.trim().length < 1) {
      setError('Görünen adınızı girin.');
      return;
    }
    if (mode === 'register' && password.length < 10) {
      setError('Şifre en az 10 karakter olmalı.');
      return;
    }
    if (!password) {
      setError('Şifrenizi girin.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'login') {
        const result = await api.login({ email: cleanEmail, password });
        await onAuthenticated(result.user);
      } else {
        const result = await api.register({
          email: cleanEmail,
          password,
          displayName: displayName.trim(),
        });
        if (result.tokens) {
          await onAuthenticated(result.user);
        } else {
          showVerification(cleanEmail);
        }
      }
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'EMAIL_NOT_VERIFIED' && mode === 'login') {
        showVerification(cleanEmail);
      } else if (caught instanceof ApiError) {
        setError(caught.message);
      } else {
        setError('Giriş yapılamadı. Lütfen tekrar deneyin.');
      }
    } finally {
      setBusy(false);
    }
  }

  function switchMode(nextMode: Mode) {
    setMode(nextMode);
    setError(null);
    setInfo(null);
    setForgotSent(false);
    setVerificationEmail(null);
    setResendNote(null);
  }

  async function handleResetSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (resetBusy || !resetToken) return;
    setResetError(null);
    if (newPassword.length < 10) {
      setResetError('Yeni şifre en az 10 karakter olmalı.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setResetError('Şifreler eşleşmiyor.');
      return;
    }
    setResetBusy(true);
    try {
      await api.resetPassword(resetToken, newPassword);
      window.history.replaceState({}, '', window.location.pathname);
      setResetToken(null);
      setNewPassword('');
      setConfirmPassword('');
      setMode('login');
      setInfo('Şifreniz güncellendi. Yeni şifrenizle giriş yapabilirsiniz.');
    } catch (caught) {
      if (caught instanceof ApiError) setResetError(caught.message);
      else setResetError('Şifre güncellenemedi. Lütfen tekrar deneyin.');
    } finally {
      setResetBusy(false);
    }
  }

  if (resetToken) {
    return (
      <div className="center-screen">
        <div className="center-card reset-card">
          <BrandMark size={56} />
          <h1>Yeni şifre belirleyin</h1>
          <p>Hesabınız için yeni bir şifre seçin. En az 10 karakter olmalı.</p>
          <form className="auth-form reset-form" onSubmit={handleResetSubmit} noValidate>
            <label className="field">
              <span>Yeni şifre</span>
              <input
                type="password"
                name="newPassword"
                autoComplete="new-password"
                placeholder="En az 10 karakter"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                maxLength={200}
                disabled={resetBusy}
              />
            </label>
            <label className="field">
              <span>Yeni şifre (tekrar)</span>
              <input
                type="password"
                name="confirmPassword"
                autoComplete="new-password"
                placeholder="Yeni şifrenizi tekrar girin"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                maxLength={200}
                disabled={resetBusy}
              />
            </label>
            {resetError && (
              <div className="form-error" role="alert" aria-live="polite">
                {resetError}
              </div>
            )}
            <button type="submit" className="primary-button" disabled={resetBusy}>
              {resetBusy ? (
                <>
                  <span className="spinner" aria-hidden="true" />
                  Güncelleniyor…
                </>
              ) : (
                'Şifreyi güncelle'
              )}
            </button>
          </form>
          <span className="center-note">
            Bağlantı 30 dakika geçerlidir ve yalnızca bir kez kullanılabilir.
          </span>
        </div>
      </div>
    );
  }

  if (verifying) {
    return (
      <div className="center-screen">
        <div className="center-card reset-card">
          <BrandMark size={56} />
          <h1>E-posta doğrulanıyor…</h1>
          <p>Doğrulama bağlantınız kontrol ediliyor, kısa bir süre bekleyin.</p>
          <span className="center-note">Sırdaş</span>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-page">
      <div className="auth-glow auth-glow-one" aria-hidden="true" />
      <div className="auth-glow auth-glow-two" aria-hidden="true" />
      <main className="auth-card">
        <section className="auth-hero">
          <div className="auth-brand">
            <BrandMark size={44} />
            <div>
              <span className="brand-name">Sırdaş</span>
              <span className="brand-tag">özel sohbet</span>
            </div>
          </div>
          <div className="auth-hero-copy">
            <span className="eyebrow">Uçtan uca şifreli</span>
            <h1>
              Sohbetiniz
              <br />
              sadece sizin.
            </h1>
            <p>
              Mesajlarınız cihazınızda şifrelenir, sunucumuz yalnızca opak zarfları taşır.
              Düz metninizi biz de göremeyiz.
            </p>
          </div>
          <ul className="auth-points">
            <li>
              <span className="point-icon">
                <LockIcon size={17} />
              </span>
              <span>
                <strong>PQXDH + Double Ratchet</strong>
                Her mesajda ileri gizlilik sağlayan Sinyal protokolü.
              </span>
            </li>
            <li>
              <span className="point-icon">
                <ShieldIcon size={17} />
              </span>
              <span>
                <strong>Anahtarlar cihazda</strong>
                Özel anahtarlarınız sunucuya hiçbir zaman gönderilmez.
              </span>
            </li>
            <li>
              <span className="point-icon">
                <MessageIcon size={17} />
              </span>
              <span>
                <strong>Geçmiş cihazda</strong>
                Sohbet geçmişi bu tarayıcıda tutulur; çıkışta temizlenir.
              </span>
            </li>
          </ul>
          <p className="auth-legal-note">
            Sırdaş bir çalışma adıdır. Yayın öncesi marka, KVKK aydınlatma metni ve gizlilik
            politikası hazırlanmalıdır.
          </p>
        </section>

        <section className="auth-form-panel">
          {verificationEmail ? (
            <>
              <div className="auth-heading">
                <h2>E-postanızı doğrulayın</h2>
                <p>
                  <strong>{verificationEmail}</strong> adresine bir doğrulama bağlantısı gönderdik.
                  Gelen kutunuzdaki bağlantıya tıklayarak hesabınızı etkinleştirin.
                </p>
              </div>
              <div className="auth-form">
                {resendNote && (
                  <div className="auth-success" role="status">
                    {resendNote}
                  </div>
                )}
                <div className="verify-hint">
                  Bağlantı 24 saat geçerlidir. E-posta gelmediyse spam klasörünüzü kontrol edin veya
                  yeni bir bağlantı isteyin.
                </div>
                <button
                  type="button"
                  className="primary-button"
                  onClick={handleResend}
                  disabled={resendBusy}
                >
                  {resendBusy ? (
                    <>
                      <span className="spinner" aria-hidden="true" />
                      Gönderiliyor…
                    </>
                  ) : (
                    'Doğrulama e-postasını tekrar gönder'
                  )}
                </button>
                <button type="button" className="auth-link" onClick={() => switchMode('login')}>
                  Girişe dön
                </button>
              </div>
            </>
          ) : (
          <>
          {mode !== 'forgot' && (
            <div className="auth-tabs" role="tablist" aria-label="Giriş veya kayıt">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              className={mode === 'login' ? 'auth-tab active' : 'auth-tab'}
              onClick={() => switchMode('login')}
            >
              Giriş yap
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              className={mode === 'register' ? 'auth-tab active' : 'auth-tab'}
              onClick={() => switchMode('register')}
            >
              Hesap oluştur
            </button>
            </div>
          )}

          <div className="auth-heading">
            <h2>
              {mode === 'login'
                ? 'Tekrar hoş geldiniz'
                : mode === 'register'
                  ? 'Yeni bir hesap açın'
                  : 'Şifrenizi sıfırlayın'}
            </h2>
            <p>
              {mode === 'login'
                ? 'Cihazınızdaki şifreli oturumunuza devam edin.'
                : mode === 'register'
                  ? 'E-posta ve şifrenizle başlayın. Yayın sürümünde telefon doğrulaması eklenecek.'
                  : 'E-posta adresinizi girin; kayıtlıysa sıfırlama bağlantısı gönderelim.'}
            </p>
          </div>

          {mode === 'forgot' && forgotSent ? (
            <div className="auth-form">
              <div className="auth-success" role="status">
                E-posta adresiniz kayıtlıysa sıfırlama bağlantısı gönderildi. Gelen kutunuzu ve
                spam klasörünüzü kontrol edin. Bağlantı 30 dakika geçerlidir.
              </div>
              <button type="button" className="primary-button" onClick={() => switchMode('login')}>
                Girişe dön
              </button>
            </div>
          ) : (
            <form className="auth-form" onSubmit={handleSubmit} noValidate>
            {info && (
              <div className="auth-success" role="status">
                {info}
              </div>
            )}
            {mode === 'register' && (
              <label className="field">
                <span>Görünen ad</span>
                <input
                  type="text"
                  name="displayName"
                  autoComplete="nickname"
                  placeholder="Örn. Deniz"
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  maxLength={40}
                  disabled={busy}
                />
              </label>
            )}
            <label className="field">
              <span>E-posta</span>
              <input
                type="email"
                name="email"
                autoComplete="email"
                inputMode="email"
                placeholder="ad@ornek.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                maxLength={254}
                disabled={busy}
              />
            </label>
            {mode !== 'forgot' && (
            <label className="field">
              <span>Şifre</span>
              <input
                type="password"
                name="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                placeholder={mode === 'register' ? 'En az 10 karakter' : 'Şifreniz'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                maxLength={200}
                disabled={busy}
              />
            </label>
            )}

            {mode === 'login' && (
              <button type="button" className="auth-link" onClick={() => switchMode('forgot')}>
                Şifremi unuttum
              </button>
            )}

            {error && (
              <div className="form-error" role="alert" aria-live="polite">
                {error}
              </div>
            )}

            <button type="submit" className="primary-button" disabled={busy}>
              {busy ? (
                <>
                  <span className="spinner" aria-hidden="true" />
                  {mode === 'login'
                    ? 'Giriş yapılıyor…'
                    : mode === 'register'
                      ? 'Hesap oluşturuluyor…'
                      : 'Gönderiliyor…'}
                </>
              ) : mode === 'login' ? (
                'Giriş yap'
              ) : mode === 'register' ? (
                'Hesabı oluştur'
              ) : (
                'Sıfırlama bağlantısı gönder'
              )}
            </button>
            </form>
          )}

          {mode === 'forgot' && !forgotSent && (
            <button type="button" className="auth-link auth-back-link" onClick={() => switchMode('login')}>
              Girişe dön
            </button>
          )}

          <div className="auth-demo-note">
            {mode === 'forgot' ? (
              <>
                Bağlantı 30 dakika geçerlidir ve tek kullanımlıktır. E-posta adresi kayıtlı olsun
                olmasın aynı yanıt gösterilir; böylece hesap varlığı sızdırılmaz.
              </>
            ) : (
              <>
                <strong>İki hesabı denemek için:</strong> İki kişi arasında şifreli sohbeti test
                etmek için ikinci hesabı farklı bir tarayıcı profili veya gizli pencerede açın. Aynı
                hesabı ikinci bir tarayıcıda açtığınızda bağlantı koduyla yeni cihaz ekleyebilirsiniz.
              </>
            )}
          </div>
          </>
          )}
        </section>
      </main>
    </div>
  );
}
