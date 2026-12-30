import { useState, type FormEvent } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { UserDto } from '@sirdas/shared';
import { ApiError } from '@sirdas/client-core';
import { mobileApi } from '../lib/mobile';
import { colors } from './theme';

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
  const [forgotSent, setForgotSent] = useState(false);
  const [verificationEmail, setVerificationEmail] = useState<string | null>(null);
  const [resendBusy, setResendBusy] = useState(false);
  const [resendNote, setResendNote] = useState<string | null>(null);

  async function submit() {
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
        await mobileApi.forgotPassword(cleanEmail);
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
        const result = await mobileApi.login({ email: cleanEmail, password });
        await onAuthenticated(result.user);
      } else {
        const result = await mobileApi.register({
          email: cleanEmail,
          password,
          displayName: displayName.trim(),
        });
        if (result.tokens) {
          await onAuthenticated(result.user);
        } else {
          setVerificationEmail(cleanEmail);
          setResendNote(null);
        }
      }
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'EMAIL_NOT_VERIFIED' && mode === 'login') {
        setVerificationEmail(cleanEmail);
        setResendNote(null);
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
    setForgotSent(false);
    setVerificationEmail(null);
    setResendNote(null);
  }

  async function resendVerification() {
    if (!verificationEmail || resendBusy) return;
    setResendBusy(true);
    setResendNote(null);
    try {
      await mobileApi.resendVerification(verificationEmail);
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

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.brandRow}>
          <View style={styles.mark}>
            <Text style={styles.markGlyph}>S</Text>
          </View>
          <View>
            <Text style={styles.brandName}>Sırdaş</Text>
            <Text style={styles.brandTag}>ÖZEL SOHBET</Text>
          </View>
        </View>

        <Text style={styles.eyebrow}>UÇTAN UCA ŞİFRELİ</Text>
        <Text style={styles.title}>Sohbetiniz{'\n'}sadece sizin.</Text>
        <Text style={styles.lead}>
          Mesajlarınız cihazınızda şifrelenir; sunucumuz yalnızca opak zarfları taşır.
          Düz metninizi biz de göremeyiz.
        </Text>

        <View style={styles.securityRow}>
          <View style={styles.securityPill}>
            <Text style={styles.securityText}>PQXDH + Double Ratchet</Text>
          </View>
          <View style={styles.securityPill}>
            <Text style={styles.securityText}>Anahtarlar cihazda</Text>
          </View>
        </View>

        <View style={styles.card}>
          {verificationEmail ? (
            <>
              <Text style={styles.formTitle}>E-postanızı doğrulayın</Text>
              <Text style={styles.formHint}>
                {verificationEmail} adresine bir doğrulama bağlantısı gönderdik. Bağlantıyı bir web
                tarayıcısında açarak hesabınızı etkinleştirin. Bağlantı 24 saat geçerlidir; bu
                sürümde mobil derin bağlantı henüz yoktur.
              </Text>
              {resendNote && (
                <View style={styles.successBox}>
                  <Text style={styles.successText}>{resendNote}</Text>
                </View>
              )}
              <Pressable
                testID="resend-verification"
                accessibilityRole="button"
                accessibilityLabel="Doğrulama e-postasını tekrar gönder"
                style={({ pressed }) => [
                  styles.primaryButton,
                  (resendBusy || pressed) && styles.primaryPressed,
                ]}
                onPress={() => void resendVerification()}
                disabled={resendBusy}
              >
                {resendBusy ? (
                  <ActivityIndicator color={colors.accentInk} size="small" />
                ) : (
                  <Text style={styles.primaryText}>Doğrulama e-postasını tekrar gönder</Text>
                )}
              </Pressable>
              <Pressable
                testID="verification-back"
                accessibilityRole="button"
                accessibilityLabel="Girişe dön"
                onPress={() => switchMode('login')}
              >
                <Text style={styles.authLink}>Girişe dön</Text>
              </Pressable>
            </>
          ) : (
          <>
          {mode !== 'forgot' && (
          <View style={styles.tabs}>
            <Pressable
              testID="tab-login"
              accessibilityRole="tab"
              accessibilityState={{ selected: mode === 'login' }}
              style={[styles.tab, mode === 'login' && styles.tabActive]}
              onPress={() => switchMode('login')}
            >
              <Text style={[styles.tabText, mode === 'login' && styles.tabTextActive]}>Giriş yap</Text>
            </Pressable>
            <Pressable
              testID="tab-register"
              accessibilityRole="tab"
              accessibilityState={{ selected: mode === 'register' }}
              style={[styles.tab, mode === 'register' && styles.tabActive]}
              onPress={() => switchMode('register')}
            >
              <Text style={[styles.tabText, mode === 'register' && styles.tabTextActive]}>
                Hesap oluştur
              </Text>
            </Pressable>
          </View>
          )}

          <Text style={styles.formTitle}>
            {mode === 'login'
              ? 'Tekrar hoş geldiniz'
              : mode === 'register'
                ? 'Yeni bir hesap açın'
                : 'Şifrenizi sıfırlayın'}
          </Text>
          <Text style={styles.formHint}>
            {mode === 'login'
              ? 'Cihazınızdaki şifreli oturumunuza devam edin.'
              : mode === 'register'
                ? 'E-posta ve şifrenizle başlayın. Yayında telefon doğrulaması eklenecek.'
                : 'E-posta adresinizi girin; kayıtlıysa sıfırlama bağlantısı gönderelim.'}
          </Text>

          {mode === 'forgot' && forgotSent ? (
            <>
              <View style={styles.successBox}>
                <Text style={styles.successText}>
                  E-posta adresiniz kayıtlıysa sıfırlama bağlantısı gönderildi. Bağlantıyı web
                  tarayıcısında açarak yeni şifrenizi belirleyebilirsiniz. Bağlantı 30 dakika
                  geçerlidir.
                </Text>
              </View>
              <Pressable
                testID="forgot-back"
                accessibilityRole="button"
                style={styles.primaryButton}
                onPress={() => switchMode('login')}
              >
                <Text style={styles.primaryText}>Girişe dön</Text>
              </Pressable>
            </>
          ) : (
          <>
          {mode === 'register' && (
            <View style={styles.field}>
              <Text style={styles.label}>Görünen ad</Text>
              <TextInput
                testID="input-name"
                accessibilityLabel="Görünen ad"
                style={styles.input}
                value={displayName}
                onChangeText={setDisplayName}
                placeholder="Örn. Deniz"
                placeholderTextColor="rgba(143,179,174,0.55)"
                maxLength={40}
                editable={!busy}
              />
            </View>
          )}

          <View style={styles.field}>
            <Text style={styles.label}>E-posta</Text>
            <TextInput
              testID="input-email"
              accessibilityLabel="E-posta"
              style={styles.input}
              value={email}
              onChangeText={setEmail}
              placeholder="ad@ornek.com"
              placeholderTextColor="rgba(143,179,174,0.55)"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              autoComplete="email"
              maxLength={254}
              editable={!busy}
            />
          </View>

          {mode !== 'forgot' && (
          <View style={styles.field}>
            <Text style={styles.label}>Şifre</Text>
            <TextInput
              testID="input-password"
              accessibilityLabel="Şifre"
              style={styles.input}
              value={password}
              onChangeText={setPassword}
              placeholder={mode === 'register' ? 'En az 10 karakter' : 'Şifreniz'}
              placeholderTextColor="rgba(143,179,174,0.55)"
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              maxLength={200}
              editable={!busy}
              onSubmitEditing={() => void submit()}
            />
          </View>
          )}

          {mode === 'login' && (
            <Pressable
              testID="forgot-password-link"
              accessibilityRole="button"
              accessibilityLabel="Şifremi unuttum"
              onPress={() => switchMode('forgot')}
            >
              <Text style={styles.authLink}>Şifremi unuttum</Text>
            </Pressable>
          )}

          {error && (
            <View style={styles.errorBox} accessibilityLiveRegion="polite">
              <Text style={styles.errorText}>{error}</Text>
            </View>
          )}

          <Pressable
            testID="auth-submit"
            accessibilityRole="button"
            accessibilityLabel={
              mode === 'login'
                ? 'Giriş yap'
                : mode === 'register'
                  ? 'Hesabı oluştur'
                  : 'Sıfırlama bağlantısı gönder'
            }
            style={({ pressed }) => [styles.primaryButton, (busy || pressed) && styles.primaryPressed]}
            onPress={() => void submit()}
            disabled={busy}
          >
            {busy ? (
              <ActivityIndicator color={colors.accentInk} size="small" />
            ) : (
              <Text style={styles.primaryText}>
                {mode === 'login'
                  ? 'Giriş yap'
                  : mode === 'register'
                    ? 'Hesabı oluştur'
                    : 'Sıfırlama bağlantısı gönder'}
              </Text>
            )}
          </Pressable>
          {mode === 'forgot' && (
            <Pressable
              testID="forgot-back"
              accessibilityRole="button"
              accessibilityLabel="Girişe dön"
              onPress={() => switchMode('login')}
            >
              <Text style={styles.authLink}>Girişe dön</Text>
            </Pressable>
          )}
          </>
          )}
          </>
          )}
        </View>

        <Text style={styles.note}>
          <Text style={styles.noteStrong}>Çoklu cihaz:</Text> Aynı hesabı başka bir cihazda
          açtığınızda bağlantı koduyla yeni cihaz eklersiniz; iki cihaz aynı anda kullanılabilir.
        </Text>
        <Text style={styles.legal}>
          Sırdaş bir çalışma adıdır. Yayın öncesi marka, KVKK aydınlatma metni ve gizlilik
          politikası hazırlanmalıdır.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  scroll: {
    flexGrow: 1,
    paddingHorizontal: 22,
    paddingTop: 30,
    paddingBottom: 36,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 11, marginBottom: 30 },
  mark: {
    width: 46,
    height: 46,
    borderRadius: 16,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markGlyph: { fontSize: 25, fontWeight: '800', color: colors.accentInk },
  brandName: { fontSize: 22, fontWeight: '800', color: colors.text, letterSpacing: 0.2 },
  brandTag: { fontSize: 9, fontWeight: '800', letterSpacing: 2.6, color: colors.accent, marginTop: 1 },
  eyebrow: { fontSize: 10, fontWeight: '800', letterSpacing: 2.4, color: colors.accent },
  title: {
    fontSize: 40,
    lineHeight: 42,
    fontWeight: '800',
    color: colors.text,
    letterSpacing: -1.4,
    marginTop: 10,
  },
  lead: { fontSize: 14, lineHeight: 22, color: colors.muted, marginTop: 12, maxWidth: 380 },
  securityRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 16, marginBottom: 24 },
  securityPill: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.input,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  securityText: { fontSize: 10.5, color: colors.muted, fontWeight: '600' },
  card: {
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.panel,
    padding: 18,
    gap: 13,
  },
  tabs: {
    flexDirection: 'row',
    alignSelf: 'flex-start',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.input,
    padding: 3,
    gap: 2,
  },
  tab: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 9 },
  tabActive: { backgroundColor: colors.accent },
  tabText: { fontSize: 12.5, fontWeight: '700', color: colors.muted },
  tabTextActive: { color: colors.accentInk },
  formTitle: { fontSize: 21, fontWeight: '800', color: colors.text, letterSpacing: -0.4, marginTop: 2 },
  formHint: { fontSize: 12.5, lineHeight: 19, color: colors.muted, marginTop: -5, marginBottom: 2 },
  field: { gap: 6 },
  label: { fontSize: 12, fontWeight: '700', color: '#b6d0cb' },
  input: {
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.input,
    paddingHorizontal: 14,
    fontSize: 14.5,
    color: colors.text,
  },
  errorBox: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(251,113,133,0.3)',
    backgroundColor: 'rgba(251,113,133,0.09)',
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  errorText: { fontSize: 12.5, lineHeight: 18, color: '#fecdd3' },
  authLink: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.accent,
    textDecorationLine: 'underline',
    paddingVertical: 2,
  },
  successBox: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(94,234,212,0.28)',
    backgroundColor: 'rgba(94,234,212,0.08)',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  successText: { fontSize: 12.5, lineHeight: 19, color: '#c9fff7' },
  primaryButton: {
    minHeight: 49,
    borderRadius: 13,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  primaryPressed: { opacity: 0.78 },
  primaryText: { fontSize: 14.5, fontWeight: '800', color: colors.accentInk },
  note: { fontSize: 11.5, lineHeight: 18, color: colors.muted, marginTop: 20 },
  noteStrong: { color: '#c8dedb', fontWeight: '700' },
  legal: { fontSize: 10.5, lineHeight: 16, color: 'rgba(143,179,174,0.56)', marginTop: 10 },
});
