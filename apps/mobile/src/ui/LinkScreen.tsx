import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { UserDto } from '@sirdas/shared';
import {
  cancelLinkRequest,
  completeLinkRequest,
  startLinkRequest,
  type PendingLink,
} from '@sirdas/client-core';
import { mobileApi, mobileSignalManager } from '../lib/mobile';
import { colors } from './theme';

interface LinkScreenProps {
  user: UserDto;
  onLinked: () => void | Promise<void>;
  onCancel: () => Promise<void>;
}

/**
 * Bağlı cihaz bağlama ekranı. Yeni cihaz bağlantı kodunu gösterir ve mevcut
 * cihazdan onay bekler. Onay, hesabı açık başka bir cihazda (web) "Cihazlar →
 * Yeni cihaz bağla" alanından yapılır; bu ekranda onay akışı yoktur.
 */
export function LinkScreen({ user, onLinked, onCancel }: LinkScreenProps) {
  const [request, setRequest] = useState<PendingLink | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(true);
  const activeRef = useRef(true);
  const requestRef = useRef<PendingLink | null>(null);
  const onLinkedRef = useRef(onLinked);
  onLinkedRef.current = onLinked;

  async function run() {
    setStarting(true);
    setError(null);
    setRequest(null);
    try {
      const pending = await startLinkRequest(mobileApi);
      if (!activeRef.current) {
        await cancelLinkRequest(mobileApi, pending.requestId);
        return;
      }
      requestRef.current = pending;
      setRequest(pending);
      setStarting(false);
      await completeLinkRequest(pending.requestId, {
        api: mobileApi,
        signal: mobileSignalManager,
        userId: user.id,
      });
      requestRef.current = null;
      if (!activeRef.current) return;
      await onLinkedRef.current();
    } catch (caught) {
      requestRef.current = null;
      if (!activeRef.current) return;
      setStarting(false);
      setError(caught instanceof Error && caught.message ? caught.message : 'Cihaz bağlanamadı.');
    }
  }

  useEffect(() => {
    activeRef.current = true;
    void run();
    return () => {
      activeRef.current = false;
      const pending = requestRef.current;
      requestRef.current = null;
      if (pending) void cancelLinkRequest(mobileApi, pending.requestId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
      <View style={styles.mark}>
        <Text style={styles.markGlyph}>S</Text>
      </View>
      <Text style={styles.title}>Bu cihazı hesabınıza bağlayın</Text>
      <Text style={styles.lead}>
        {user.email} hesabına yeni bir cihaz ekleniyor. Aşağıdaki bağlantı kodunu, hesabınızın açık
        olduğu başka bir cihazda Cihazlar → + Yeni cihaz bağla alanına yapıştırıp onaylayın. Kod 5
        dakika geçerlidir ve tek kullanımlıktır.
      </Text>

      {starting && (
        <View style={styles.row}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.hint}>Bağlantı kodu hazırlanıyor…</Text>
        </View>
      )}

      {request && !error && (
        <>
          <Text style={styles.label}>Bağlantı kodu</Text>
          <TextInput
            testID="link-pairing-code"
            accessibilityLabel="Bağlantı kodu"
            style={styles.code}
            value={request.pairingCode}
            editable={false}
            multiline
            selectTextOnFocus
          />
          <View style={styles.row}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.hint}>Diğer cihazdan onay bekleniyor…</Text>
          </View>
        </>
      )}

      {error && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}

      {error && (
        <Pressable
          testID="link-retry"
          accessibilityRole="button"
          style={styles.primaryButton}
          onPress={() => void run()}
        >
          <Text style={styles.primaryText}>Yeni kod oluştur</Text>
        </Pressable>
      )}
      <Pressable
        testID="link-cancel"
        accessibilityRole="button"
        style={styles.ghostButton}
        onPress={() => void onCancel()}
      >
        <Text style={styles.ghostText}>Vazgeç ve giriş ekranına dön</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 36,
    gap: 12,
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
  title: {
    fontSize: 21,
    fontWeight: '800',
    color: colors.text,
    letterSpacing: -0.4,
    textAlign: 'center',
  },
  lead: { fontSize: 12.5, lineHeight: 19, color: colors.muted, textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  hint: { fontSize: 12, color: colors.muted },
  label: { alignSelf: 'flex-start', fontSize: 12, fontWeight: '700', color: colors.text },
  code: {
    width: '100%',
    minHeight: 120,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.input,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: colors.text,
    fontSize: 10.5,
    lineHeight: 15,
  },
  errorBox: {
    width: '100%',
    borderRadius: 11,
    borderWidth: 1,
    borderColor: 'rgba(251,113,133,0.28)',
    backgroundColor: 'rgba(251,113,133,0.08)',
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  errorText: { fontSize: 12.5, lineHeight: 18, color: '#fecdd3' },
  primaryButton: {
    width: '100%',
    minHeight: 48,
    borderRadius: 13,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: { fontSize: 14, fontWeight: '800', color: colors.accentInk },
  ghostButton: {
    width: '100%',
    minHeight: 46,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostText: { fontSize: 13, fontWeight: '700', color: colors.text },
});
