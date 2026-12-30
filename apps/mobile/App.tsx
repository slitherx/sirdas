import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import type { UserDto } from '@sirdas/shared';
import { ApiError, LinkRequiredError, type MessengerEngine } from '@sirdas/client-core';
import {
  bootstrapMobileDevice,
  createMobileMessengerEngine,
  mobileApi,
  mobileSignalManager,
  onMobileAuthExpired,
  wipeMobileDevice,
} from './src/lib/mobile';
import { registerPushToken, subscribePushEvents, unregisterPushToken } from './src/lib/push';
import { AuthScreen } from './src/ui/AuthScreen';
import { ChatScreen } from './src/ui/ChatScreen';
import { LinkScreen } from './src/ui/LinkScreen';
import { colors } from './src/ui/theme';

type Phase = 'loading' | 'auth' | 'preparing' | 'chat' | 'link' | 'error';

function BrandMark() {
  return (
    <View style={styles.mark}>
      <Text style={styles.markGlyph}>S</Text>
    </View>
  );
}

function AppContent() {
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
      await bootstrapMobileDevice(nextUser.id);
      nextEngine = createMobileMessengerEngine(nextUser.id);
      await nextEngine.start();
      engineRef.current = nextEngine;
      setEngine(nextEngine);
      setPhase('chat');
      // Fiziksel cihaz + EAS proje kimliği varsa içeriksiz push token'ını kaydet.
      void registerPushToken();
    } catch (caught) {
      nextEngine?.stop();
      if (caught instanceof ApiError && (caught.status === 401 || caught.code === 'UNAUTHORIZED')) {
        await mobileApi.clearTokens();
        await mobileSignalManager.close().catch(() => undefined);
        setUser(null);
        setPhase('auth');
        return;
      }
      if (caught instanceof LinkRequiredError) {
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
      const tokens = await mobileApi.loadTokens();
      if (cancelled) return;
      if (!tokens) {
        setPhase('auth');
        return;
      }
      try {
        const { user: restoredUser } = await mobileApi.me();
        if (cancelled) return;
        await beginSession(restoredUser);
      } catch (caught) {
        if (cancelled) return;
        if (caught instanceof ApiError && (caught.status === 401 || caught.code === 'UNAUTHORIZED')) {
          await mobileApi.clearTokens();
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
    const unsubscribe = onMobileAuthExpired(() => {
      engineRef.current?.stop();
      engineRef.current = null;
      setEngine(null);
      setUser(null);
      void mobileSignalManager.close();
      setPhase('auth');
    });
    return () => {
      unsubscribe();
      engineRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    // Bildirim geldiğinde / bildirime dokunulduğunda bekleyen zarfları çek.
    return subscribePushEvents(() => {
      void engineRef.current?.syncNow();
    });
  }, []);

  const handleLogout = useCallback(async () => {
    stopEngine();
    await unregisterPushToken();
    await mobileApi.logout();
    try {
      await wipeMobileDevice();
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
      await mobileApi.deleteAccount(password);
      stopEngine();
      try {
        await wipeMobileDevice();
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
      <View style={styles.center}>
        <BrandMark />
        <Text style={styles.centerTitle}>Sırdaş</Text>
        <View style={styles.centerRow}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.centerText}>Güvenli oturum hazırlanıyor…</Text>
        </View>
      </View>
    );
  }

  if (phase === 'auth') {
    return <AuthScreen onAuthenticated={beginSession} />;
  }

  if (phase === 'preparing') {
    return (
      <View style={styles.center}>
        <BrandMark />
        <Text style={styles.centerTitle}>Cihazınız hazırlanıyor</Text>
        <View style={styles.centerRow}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.centerText}>Şifreleme anahtarları üretiliyor…</Text>
        </View>
        <Text style={styles.centerNote}>Özel anahtarlar bu cihazdan dışarı çıkmaz.</Text>
      </View>
    );
  }

  if (phase === 'error') {
    return (
      <View style={styles.center}>
        <BrandMark />
        <Text style={styles.centerTitle}>Bağlantı kurulamadı</Text>
        <Text style={styles.centerError}>{error ?? 'Beklenmeyen bir hata oluştu.'}</Text>
        <View style={styles.centerActions}>
          {user && (
            <Pressable
              accessibilityRole="button"
              style={styles.primaryButton}
              onPress={() => void beginSession(user)}
            >
              <Text style={styles.primaryText}>Tekrar dene</Text>
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            style={styles.ghostButton}
            onPress={() => void handleLogout()}
          >
            <Text style={styles.ghostText}>{user ? 'Çıkış yap' : 'Giriş ekranına dön'}</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  if (phase === 'link' && user) {
    return (
      <LinkScreen user={user} onLinked={() => beginSession(user)} onCancel={handleLogout} />
    );
  }

  if (phase === 'chat' && engine && user) {
    return (
      <ChatScreen
        engine={engine}
        user={user}
        onLogout={handleLogout}
        onDeleteAccount={handleDeleteAccount}
      />
    );
  }

  return null;
}

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.frame}>
          <AppContent />
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  frame: {
    flex: 1,
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    backgroundColor: colors.bg,
    ...(Platform.OS === 'web'
      ? { borderLeftWidth: 1, borderRightWidth: 1, borderColor: colors.border }
      : {}),
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 30,
    gap: 13,
  },
  mark: {
    width: 58,
    height: 58,
    borderRadius: 19,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markGlyph: { fontSize: 31, fontWeight: '800', color: colors.accentInk },
  centerTitle: { fontSize: 21, fontWeight: '800', color: colors.text, letterSpacing: -0.4 },
  centerRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  centerText: { fontSize: 13, color: colors.muted },
  centerNote: { fontSize: 11, color: colors.mutedSoft },
  centerError: {
    width: '100%',
    borderRadius: 11,
    borderWidth: 1,
    borderColor: 'rgba(251,113,133,0.28)',
    backgroundColor: 'rgba(251,113,133,0.08)',
    paddingHorizontal: 13,
    paddingVertical: 11,
    color: '#fecdd3',
    fontSize: 12.5,
    lineHeight: 18,
    textAlign: 'center',
  },
  centerActions: { width: '100%', gap: 9, marginTop: 6 },
  primaryButton: {
    minHeight: 48,
    borderRadius: 13,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: { fontSize: 14, fontWeight: '800', color: colors.accentInk },
  ghostButton: {
    minHeight: 46,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostText: { fontSize: 13, fontWeight: '700', color: colors.text },
});
