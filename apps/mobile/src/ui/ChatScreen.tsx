import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
} from 'react-native';
import type { LocalMessage, PublicUserDto, UserDto } from '@sirdas/shared';
import { MAX_TEXT_LENGTH } from '@sirdas/shared';
import type { ConnectionState, EngineState, MessengerEngine } from '@sirdas/client-core';
import { colors, dayLabel, initials, listTime, timeLabel, toneFor } from './theme';

interface ChatScreenProps {
  engine: MessengerEngine;
  user: UserDto;
  onLogout: () => Promise<void>;
  onDeleteAccount: (password: string) => Promise<void>;
}

interface ConversationRow {
  user: PublicUserDto;
  lastMessage: LocalMessage | undefined;
  unread: number;
}

function attachmentLabel(message: LocalMessage): string {
  const attachment = message.attachment;
  if (!attachment) return '';
  const state =
    attachment.state === 'failed'
      ? 'indirilemedi'
      : attachment.state === 'remote'
        ? 'indiriliyor…'
        : 'hazır';
  return `📎 ${attachment.name} · ${state}`;
}

function connectionText(connection: ConnectionState): string | null {
  switch (connection) {
    case 'connecting':
      return 'Güvenli bağlantı kuruluyor…';
    case 'reconnecting':
      return 'Bağlantı yeniden kuruluyor…';
    case 'offline':
      return 'Çevrimdışısınız.';
    default:
      return null;
  }
}

function Avatar({ id, name, small }: { id: string; name: string; small?: boolean }) {
  return (
    <View style={[styles.avatar, small && styles.avatarSmall, { backgroundColor: toneFor(id)[1] }]}>
      <Text style={[styles.avatarText, small && styles.avatarTextSmall]}>{initials(name)}</Text>
    </View>
  );
}

function Status({ message }: { message: LocalMessage }) {
  if (message.direction !== 'out') return null;
  const glyph =
    message.status === 'sending'
      ? '…'
      : message.status === 'sent'
        ? '✓'
        : message.status === 'delivered'
          ? '✓✓'
          : message.status === 'read'
            ? '✓✓'
            : '!';
  return (
    <Text
      testID={`message-status-${message.status}`}
      style={[
        styles.status,
        message.status === 'read' && styles.statusRead,
        message.status === 'failed' && styles.statusFailed,
      ]}
    >
      {glyph}
    </Text>
  );
}

export function ChatScreen({ engine, user, onLogout, onDeleteAccount }: ChatScreenProps) {
  const [snapshot, setSnapshot] = useState<EngineState>(() => engine.getState());
  const [query, setQuery] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const scrollRef = useRef<ScrollViewInstance | null>(null);

  useEffect(() => {
    setSnapshot(engine.getState());
    return engine.subscribe(() => setSnapshot(engine.getState()));
  }, [engine]);

  const activePeerId = snapshot.activePeerId;

  const userNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const person of snapshot.users) map.set(person.id, person.displayName);
    return map;
  }, [snapshot.users]);

  const conversations = useMemo<ConversationRow[]>(() => {
    const lastByPeer = new Map<string, LocalMessage>();
    const unreadByPeer = new Map<string, number>();
    for (const message of snapshot.messages) {
      const previous = lastByPeer.get(message.conversationId);
      if (!previous || message.createdAt > previous.createdAt) lastByPeer.set(message.conversationId, message);
      if (message.direction === 'in' && message.status !== 'read') {
        unreadByPeer.set(message.conversationId, (unreadByPeer.get(message.conversationId) ?? 0) + 1);
      }
    }
    return snapshot.users
      .map((person) => ({
        user: person,
        lastMessage: lastByPeer.get(person.id),
        unread: unreadByPeer.get(person.id) ?? 0,
      }))
      .sort((left, right) => {
        const leftTime = left.lastMessage?.createdAt ?? '';
        const rightTime = right.lastMessage?.createdAt ?? '';
        if (leftTime !== rightTime) return rightTime.localeCompare(leftTime);
        return left.user.displayName.localeCompare(right.user.displayName, 'tr');
      });
  }, [snapshot.messages, snapshot.users]);

  const filteredConversations = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('tr-TR');
    if (!needle) return conversations;
    return conversations.filter((row) =>
      row.user.displayName.toLocaleLowerCase('tr-TR').includes(needle),
    );
  }, [conversations, query]);

  const activeMessages = useMemo(
    () => snapshot.messages.filter((message) => message.conversationId === activePeerId),
    [snapshot.messages, activePeerId],
  );

  const activePeerName = activePeerId ? (userNames.get(activePeerId) ?? 'Sohbet') : '';
  const draft = activePeerId ? (drafts[activePeerId] ?? '') : '';
  const connection = snapshot.fatalError ? null : connectionText(snapshot.connection);

  useEffect(() => {
    if (!activePeerId) return;
    const timer = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    return () => clearTimeout(timer);
  }, [activePeerId, activeMessages.length]);

  function updateDraft(value: string) {
    if (!activePeerId) return;
    const peerId = activePeerId;
    setDrafts((previous) => ({ ...previous, [peerId]: value }));
  }

  async function sendMessage() {
    if (!activePeerId) return;
    const peerId = activePeerId;
    const text = draft.trim();
    if (!text) return;
    setDrafts((previous) => ({ ...previous, [peerId]: '' }));
    try {
      await engine.sendText(peerId, text);
    } catch {
      // hata motorun bildirim alanında gösterilir; balon "failed" kalır
    }
  }

  async function submitDeleteAccount() {
    if (deleteBusy) return;
    if (!deletePassword) {
      setDeleteError('Devam etmek için şifrenizi girin.');
      return;
    }
    setDeleteError(null);
    setDeleteBusy(true);
    try {
      await onDeleteAccount(deletePassword);
    } catch (caught) {
      setDeleteError(caught instanceof Error && caught.message ? caught.message : 'Hesap silinemedi.');
      setDeleteBusy(false);
    }
  }

  let lastDay = '';

  function renderContacts() {
    return (
      <View style={styles.flex}>
        <View style={styles.contactsHead}>
          <View style={styles.brandRow}>
            <View style={styles.mark}>
              <Text style={styles.markGlyph}>S</Text>
            </View>
            <View style={styles.brandBlock}>
              <Text style={styles.brandName}>Sırdaş</Text>
              <Text style={styles.brandTag}>ÖZEL SOHBET</Text>
            </View>
            <View style={styles.e2eePill}>
              <Text style={styles.e2eePillText}>E2EE</Text>
            </View>
          </View>

          <View style={styles.selfRow}>
            <Avatar id={user.id} name={user.displayName} />
            <View style={styles.selfText}>
              <Text style={styles.selfName} numberOfLines={1}>
                {user.displayName}
              </Text>
              <Text style={styles.selfEmail} numberOfLines={1}>
                {user.email}
              </Text>
            </View>
            <Pressable
              testID="logout-button"
              accessibilityRole="button"
              accessibilityLabel="Çıkış yap"
              style={styles.iconButton}
              onPress={() => setLogoutOpen(true)}
            >
              <Text style={styles.iconGlyph}>⎋</Text>
            </Pressable>
          </View>

          <View style={styles.searchRow}>
            <View style={styles.searchBox}>
              <Text style={styles.searchGlyph}>⌕</Text>
              <TextInput
                testID="search-input"
                accessibilityLabel="Kişi ara"
                style={styles.searchInput}
                value={query}
                onChangeText={setQuery}
                placeholder="Kişi ara…"
                placeholderTextColor="rgba(143,179,174,0.55)"
                autoCorrect={false}
              />
            </View>
            <Pressable
              testID="refresh-contacts"
              accessibilityRole="button"
              accessibilityLabel="Kişileri yenile"
              style={styles.refreshButton}
              onPress={() => void engine.refreshContacts()}
            >
              <Text style={styles.refreshGlyph}>↻</Text>
            </Pressable>
          </View>
        </View>

        {connection && <ConnectionStrip text={connection} />}
        {snapshot.notice && <NoticeBanner text={snapshot.notice} onClose={() => engine.clearNotice()} />}

        <View style={styles.listHeading}>
          <Text style={styles.listHeadingText}>KİŞİLER</Text>
          <View style={styles.countPill}>
            <Text style={styles.countPillText}>{conversations.length}</Text>
          </View>
        </View>

        <FlatList
          data={filteredConversations}
          keyExtractor={(item) => item.user.id}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.contactList}
          renderItem={({ item }) => {
            const last = item.lastMessage;
            const lastText = last
              ? last.attachment
                ? `${attachmentLabel(last)}${last.body.trim() ? ` — ${last.body}` : ''}`
                : last.body
              : '';
            const preview = last
              ? `${last.direction === 'out' ? 'Siz: ' : ''}${lastText.replace(/\s+/g, ' ')}`
              : 'Henüz mesaj yok';
            return (
              <Pressable
                testID="contact-row"
                accessibilityRole="button"
                accessibilityLabel={`Sohbet ${item.user.displayName}`}
                style={({ pressed }) => [styles.contactRow, pressed && styles.contactRowPressed]}
                onPress={() => engine.setActivePeer(item.user.id)}
              >
                <Avatar id={item.user.id} name={item.user.displayName} />
                <View style={styles.contactMain}>
                  <View style={styles.contactTop}>
                    <Text style={styles.contactName} numberOfLines={1}>
                      {item.user.displayName}
                    </Text>
                    {item.lastMessage && (
                      <Text style={styles.contactTime}>{listTime(item.lastMessage.createdAt)}</Text>
                    )}
                  </View>
                  <View style={styles.contactBottom}>
                    <Text
                      style={[styles.contactPreview, !item.lastMessage && styles.contactPreviewMuted]}
                      numberOfLines={1}
                    >
                      {preview}
                    </Text>
                    {item.unread > 0 && (
                      <View testID="unread-badge" style={styles.unreadBadge}>
                        <Text style={styles.unreadText}>{item.unread > 99 ? '99+' : item.unread}</Text>
                      </View>
                    )}
                  </View>
                </View>
              </Pressable>
            );
          }}
          ListEmptyComponent={
            <View style={styles.listEmpty}>
              <Text style={styles.listEmptyTitle}>
                {query.trim() ? 'Aramanızla eşleşen kişi yok.' : 'Henüz başka kullanıcı yok.'}
              </Text>
              {!query.trim() && (
                <Text style={styles.listEmptyText}>
                  İkinci bir hesap oluşturduğunuzda burada görünür. Kişi listesini yenilemeyi
                  unutmayın.
                </Text>
              )}
            </View>
          }
        />

        <View style={styles.sidebarFoot}>
          <Text style={styles.sidebarFootText}>Mesajlar uçtan uca şifreli · Geçmiş bu cihazda</Text>
        </View>
      </View>
    );
  }

  function renderChat() {
    return (
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.chatHead}>
          <Pressable
            testID="chat-back"
            accessibilityRole="button"
            accessibilityLabel="Kişi listesine dön"
            style={styles.iconButton}
            onPress={() => engine.setActivePeer(null)}
          >
            <Text style={styles.backGlyph}>‹</Text>
          </Pressable>
          <Avatar id={activePeerId ?? ''} name={activePeerName} small />
          <View style={styles.chatPeer}>
            <Text style={styles.chatPeerName} numberOfLines={1}>
              {activePeerName}
            </Text>
            <Text style={styles.chatPeerSub}>Uçtan uca şifreli</Text>
          </View>
          <View style={styles.chatHeadBadge}>
            <Text style={styles.chatHeadBadgeText}>E2EE</Text>
          </View>
        </View>

        {connection && <ConnectionStrip text={connection} />}
        {snapshot.notice && <NoticeBanner text={snapshot.notice} onClose={() => engine.clearNotice()} />}

        <ScrollView
          ref={scrollRef}
          style={styles.messages}
          contentContainerStyle={styles.messagesContent}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
        >
          {activeMessages.length === 0 ? (
            <View style={styles.chatStart}>
              <View style={styles.chatStartIcon}>
                <Text style={styles.chatStartGlyph}>✦</Text>
              </View>
              <Text style={styles.chatStartTitle}>{activePeerName} ile sohbetin başlangıcı</Text>
              <Text style={styles.chatStartText}>
                İlk mesajınızı gönderdiğinizde cihazlar arasında uçtan uca şifreli bir oturum
                kurulur. Sunucu yalnızca şifreli zarfı iletir.
              </Text>
            </View>
          ) : (
            activeMessages.map((message) => {
              const day = dayLabel(message.createdAt);
              const showDay = day !== lastDay;
              lastDay = day;
              const out = message.direction === 'out';
              return (
                <View key={message.key}>
                  {showDay && (
                    <View style={styles.daySeparator}>
                      <Text style={styles.dayText}>{day}</Text>
                    </View>
                  )}
                  <View style={[styles.messageRow, out ? styles.messageRowOut : styles.messageRowIn]}>
                    <View style={[styles.bubble, out ? styles.bubbleOut : styles.bubbleIn]}>
                      {message.attachment && (
                        <Text style={[styles.attachmentLabel, out && styles.attachmentLabelOut]}>
                          {attachmentLabel(message)}
                        </Text>
                      )}
                      {message.body.length > 0 && (
                        <Text style={[styles.bubbleText, out && styles.bubbleTextOut]}>
                          {message.body}
                        </Text>
                      )}
                      <View style={styles.bubbleMeta}>
                        <Text style={[styles.bubbleTime, out && styles.bubbleTimeOut]}>
                          {timeLabel(message.createdAt)}
                        </Text>
                        <Status message={message} />
                      </View>
                      {message.status === 'failed' && (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="Mesajı tekrar gönder"
                          style={styles.retryButton}
                          onPress={() => void engine.retryMessage(message.key)}
                        >
                          <Text style={styles.retryText}>↻ Tekrar gönder</Text>
                        </Pressable>
                      )}
                    </View>
                  </View>
                </View>
              );
            })
          )}
        </ScrollView>

        <View style={styles.composerArea}>
          <View style={styles.composerBox}>
            <TextInput
              testID="message-input"
              accessibilityLabel="Mesaj"
              style={styles.composerInput}
              value={draft}
              onChangeText={updateDraft}
              placeholder="Mesaj yazın…"
              placeholderTextColor="rgba(143,179,174,0.55)"
              multiline
              maxLength={MAX_TEXT_LENGTH}
            />
            <Pressable
              testID="send-button"
              accessibilityRole="button"
              accessibilityLabel="Gönder"
              style={[styles.sendButton, !draft.trim() && styles.sendButtonDisabled]}
              disabled={!draft.trim()}
              onPress={() => void sendMessage()}
            >
              <Text style={styles.sendGlyph}>↑</Text>
            </Pressable>
          </View>
          <Text style={styles.composerHint}>Uçtan uca şifreli · Sunucu içeriği göremez</Text>
        </View>
      </KeyboardAvoidingView>
    );
  }

  return (
    <View style={styles.flex}>
      {activePeerId ? renderChat() : renderContacts()}

      <Modal
        visible={snapshot.fatalError !== null}
        transparent
        animationType="fade"
        onRequestClose={() => undefined}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalIcon}>
              <Text style={styles.modalIconText}>!</Text>
            </View>
            <Text style={styles.modalTitle}>Bu cihazdaki oturum sona erdi</Text>
            <Text style={styles.modalText}>{snapshot.fatalError}</Text>
            <Pressable
              testID="fatal-relogin"
              accessibilityRole="button"
              style={styles.primaryButton}
              onPress={() => void onLogout()}
            >
              <Text style={styles.primaryText}>Yeniden giriş yap</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <Modal
        visible={logoutOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setLogoutOpen(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Çıkış yapılsın mı?</Text>
            <Text style={styles.modalText}>
              Bu cihazdaki oturum, şifreleme anahtarları ve yerel sohbet geçmişi silinir.
            </Text>
            <View style={styles.modalActions}>
              <Pressable
                testID="cancel-logout"
                accessibilityRole="button"
                style={styles.ghostButton}
                onPress={() => setLogoutOpen(false)}
              >
                <Text style={styles.ghostText}>Vazgeç</Text>
              </Pressable>
              <Pressable
                testID="confirm-logout"
                accessibilityRole="button"
                style={styles.dangerButton}
                onPress={() => {
                  setLogoutOpen(false);
                  void onLogout();
                }}
              >
                <Text style={styles.dangerText}>Çıkış yap</Text>
              </Pressable>
            </View>
            <Pressable
              testID="open-delete-account"
              accessibilityRole="button"
              style={styles.deleteLinkButton}
              onPress={() => {
                setLogoutOpen(false);
                setDeletePassword('');
                setDeleteError(null);
                setDeleteBusy(false);
                setDeleteOpen(true);
              }}
            >
              <Text style={styles.deleteLinkText}>Hesabımı kalıcı olarak sil</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <Modal
        visible={deleteOpen}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!deleteBusy) setDeleteOpen(false);
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalIcon}>
              <Text style={styles.modalIconText}>!</Text>
            </View>
            <Text style={styles.modalTitle}>Hesabınız kalıcı olarak silinsin mi?</Text>
            <Text style={styles.modalText}>
              Bu işlem geri alınamaz. Sunucudaki hesabınız, cihaz kayıtlarınız, push token'larınız ve
              bekleyen mesajlarınız silinir. Bu cihazdaki anahtarlar ve geçmiş de temizlenir.
            </Text>
            <Text style={styles.deleteNote}>
              Karşı taraftaki cihazlarda teslim edilmiş mesajların yerel kopyaları silinemez.
            </Text>
            <TextInput
              testID="delete-password-input"
              accessibilityLabel="Onay için şifre"
              style={styles.deleteInput}
              value={deletePassword}
              onChangeText={setDeletePassword}
              placeholder="Şifrenizi girin"
              placeholderTextColor="rgba(143,179,174,0.55)"
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              editable={!deleteBusy}
            />
            {deleteError && <Text style={styles.deleteErrorText}>{deleteError}</Text>}
            <View style={styles.modalActions}>
              <Pressable
                testID="cancel-delete-account"
                accessibilityRole="button"
                style={styles.ghostButton}
                disabled={deleteBusy}
                onPress={() => {
                  setDeleteOpen(false);
                  setDeleteError(null);
                }}
              >
                <Text style={styles.ghostText}>Vazgeç</Text>
              </Pressable>
              <Pressable
                testID="confirm-delete-account"
                accessibilityRole="button"
                style={[styles.dangerButton, (deleteBusy || !deletePassword) && styles.disabledButton]}
                disabled={deleteBusy || !deletePassword}
                onPress={() => void submitDeleteAccount()}
              >
                <Text style={styles.dangerText}>{deleteBusy ? 'Siliniyor…' : 'Hesabı sil'}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function ConnectionStrip({ text }: { text: string }) {
  return (
    <View testID="connection-strip" style={styles.connectionStrip}>
      <View style={styles.connectionDot} />
      <Text style={styles.connectionText}>{text}</Text>
    </View>
  );
}

function NoticeBanner({ text, onClose }: { text: string; onClose: () => void }) {
  return (
    <View testID="notice-banner" style={styles.noticeBanner}>
      <Text style={styles.noticeText}>{text}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Bildirimi kapat"
        style={styles.noticeClose}
        onPress={onClose}
      >
        <Text style={styles.noticeCloseText}>×</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  contactsHead: { paddingHorizontal: 18, paddingTop: 14, paddingBottom: 8, gap: 14 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  mark: {
    width: 38,
    height: 38,
    borderRadius: 13,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markGlyph: { fontSize: 21, fontWeight: '800', color: colors.accentInk },
  brandBlock: { flex: 1 },
  brandName: { fontSize: 20, fontWeight: '800', color: colors.text, letterSpacing: -0.3 },
  brandTag: { fontSize: 8.5, fontWeight: '800', letterSpacing: 2.4, color: colors.accent, marginTop: 1 },
  e2eePill: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(94,234,212,0.2)',
    backgroundColor: 'rgba(94,234,212,0.07)',
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  e2eePillText: { fontSize: 9.5, fontWeight: '800', letterSpacing: 1.1, color: colors.accent },
  selfRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.input,
    borderRadius: 16,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  selfText: { flex: 1, minWidth: 0 },
  selfName: { fontSize: 14, fontWeight: '700', color: colors.text },
  selfEmail: { fontSize: 11, color: colors.muted, marginTop: 1 },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarSmall: { width: 38, height: 38, borderRadius: 13 },
  avatarText: { fontSize: 14, fontWeight: '800', color: colors.accentInk },
  avatarTextSmall: { fontSize: 12.5 },
  iconButton: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconGlyph: { fontSize: 21, color: colors.muted },
  backGlyph: { fontSize: 32, lineHeight: 34, color: colors.muted, fontWeight: '300' },
  searchRow: { flexDirection: 'row', gap: 8 },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 42,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.input,
    paddingHorizontal: 11,
  },
  searchGlyph: { fontSize: 18, color: colors.muted, marginTop: -2 },
  searchInput: { flex: 1, fontSize: 14, color: colors.text, paddingVertical: 0 },
  refreshButton: {
    width: 42,
    height: 42,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.input,
    alignItems: 'center',
    justifyContent: 'center',
  },
  refreshGlyph: { fontSize: 19, color: colors.muted },
  listHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 6,
    paddingBottom: 6,
  },
  listHeadingText: { fontSize: 9.5, fontWeight: '800', letterSpacing: 2.2, color: colors.muted },
  countPill: {
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.055)',
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  countPillText: { fontSize: 10, color: colors.muted, fontWeight: '700' },
  contactList: { paddingHorizontal: 8, paddingBottom: 8, flexGrow: 1 },
  contactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 10,
    paddingVertical: 11,
    borderRadius: 15,
  },
  contactRowPressed: { backgroundColor: 'rgba(255,255,255,0.045)' },
  contactMain: { flex: 1, minWidth: 0 },
  contactTop: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  contactName: { flex: 1, fontSize: 14.5, fontWeight: '700', color: colors.text },
  contactTime: { fontSize: 10.5, color: colors.muted },
  contactBottom: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 },
  contactPreview: { flex: 1, fontSize: 12.5, color: colors.muted },
  contactPreviewMuted: { fontStyle: 'italic', opacity: 0.65 },
  unreadBadge: {
    minWidth: 20,
    height: 20,
    borderRadius: 999,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  unreadText: { fontSize: 10.5, fontWeight: '800', color: colors.accentInk },
  listEmpty: {
    marginHorizontal: 10,
    marginTop: 24,
    borderRadius: 16,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.border,
    padding: 22,
    alignItems: 'center',
    gap: 6,
  },
  listEmptyTitle: { fontSize: 13, fontWeight: '700', color: '#c8dedb', textAlign: 'center' },
  listEmptyText: { fontSize: 12, lineHeight: 18, color: colors.muted, textAlign: 'center' },
  sidebarFoot: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  sidebarFootText: { fontSize: 10.5, color: colors.mutedSoft, textAlign: 'center' },
  chatHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: '#081c1e',
  },
  chatPeer: { flex: 1, minWidth: 0 },
  chatPeerName: { fontSize: 15, fontWeight: '700', color: colors.text },
  chatPeerSub: { fontSize: 10.5, color: colors.accent, marginTop: 1 },
  chatHeadBadge: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(94,234,212,0.18)',
    backgroundColor: 'rgba(94,234,212,0.06)',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  chatHeadBadgeText: { fontSize: 8.5, fontWeight: '800', letterSpacing: 1, color: colors.accent },
  messages: { flex: 1 },
  messagesContent: { paddingHorizontal: 14, paddingTop: 8, paddingBottom: 14 },
  daySeparator: { alignItems: 'center', marginTop: 14, marginBottom: 10 },
  dayText: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.muted,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: '#071a1c',
    paddingHorizontal: 10,
    paddingVertical: 4,
    overflow: 'hidden',
  },
  messageRow: { flexDirection: 'row', marginVertical: 2.5 },
  messageRowOut: { justifyContent: 'flex-end' },
  messageRowIn: { justifyContent: 'flex-start' },
  bubble: { maxWidth: '82%', paddingHorizontal: 13, paddingTop: 9, paddingBottom: 6 },
  bubbleOut: {
    backgroundColor: colors.bubbleOut,
    borderWidth: 1,
    borderColor: 'rgba(94,234,212,0.2)',
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    borderBottomLeftRadius: 18,
    borderBottomRightRadius: 5,
  },
  bubbleIn: {
    backgroundColor: colors.bubbleIn,
    borderWidth: 1,
    borderColor: 'rgba(148,220,212,0.1)',
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    borderBottomLeftRadius: 5,
    borderBottomRightRadius: 18,
  },
  bubbleText: { fontSize: 14.5, lineHeight: 21, color: colors.text },
  bubbleTextOut: { color: '#f2fffd' },
  attachmentLabel: {
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '600',
    color: colors.muted,
    marginBottom: 2,
  },
  attachmentLabelOut: { color: '#d7effb' },
  bubbleMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginTop: 4 },
  bubbleTime: { fontSize: 10, color: colors.muted },
  bubbleTimeOut: { color: 'rgba(240,255,253,0.72)' },
  status: { fontSize: 11, fontWeight: '700', color: 'rgba(240,255,253,0.72)' },
  statusRead: { color: colors.read },
  statusFailed: { color: '#fecdd3' },
  retryButton: {
    alignSelf: 'flex-end',
    marginTop: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(251,113,133,0.32)',
    backgroundColor: 'rgba(251,113,133,0.12)',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  retryText: { fontSize: 10.5, fontWeight: '700', color: '#fecdd3' },
  chatStart: {
    marginTop: 40,
    marginHorizontal: 10,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: 'rgba(8,28,30,0.7)',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 22,
    gap: 7,
  },
  chatStartIcon: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: 'rgba(94,234,212,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  chatStartGlyph: { fontSize: 18, color: colors.accent },
  chatStartTitle: { fontSize: 14.5, fontWeight: '700', color: colors.text, textAlign: 'center' },
  chatStartText: { fontSize: 12.5, lineHeight: 19, color: colors.muted, textAlign: 'center' },
  composerArea: {
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: '#061416',
  },
  composerBox: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: 'rgba(12,37,40,0.95)',
    paddingLeft: 15,
    paddingRight: 7,
    paddingVertical: 7,
  },
  composerInput: {
    flex: 1,
    minHeight: 30,
    maxHeight: 120,
    paddingVertical: 6,
    fontSize: 14.5,
    lineHeight: 21,
    color: colors.text,
  },
  sendButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendButtonDisabled: { opacity: 0.3 },
  sendGlyph: { fontSize: 21, fontWeight: '800', color: colors.accentInk, marginTop: -2 },
  composerHint: { fontSize: 9.5, color: colors.mutedSoft, textAlign: 'center', marginTop: 6 },
  connectionStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: '#0a2426',
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingVertical: 7,
    paddingHorizontal: 12,
  },
  connectionDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.warning },
  connectionText: { fontSize: 11, color: colors.muted },
  noticeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 12,
    marginTop: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(251,191,36,0.28)',
    backgroundColor: 'rgba(27,32,19,0.97)',
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 8,
  },
  noticeText: { flex: 1, fontSize: 11.5, lineHeight: 17, color: '#fef3c7' },
  noticeClose: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  noticeCloseText: { fontSize: 19, color: '#fef3c7' },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(2,10,11,0.82)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 22,
  },
  modalCard: {
    width: '100%',
    maxWidth: 400,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: '#0b2325',
    padding: 24,
    alignItems: 'center',
    gap: 11,
  },
  modalIcon: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: 'rgba(251,113,133,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalIconText: { fontSize: 22, fontWeight: '800', color: '#fecdd3' },
  modalTitle: { fontSize: 18, fontWeight: '800', color: colors.text, textAlign: 'center' },
  modalText: { fontSize: 12.5, lineHeight: 19, color: colors.muted, textAlign: 'center' },
  modalActions: { flexDirection: 'row', gap: 9, width: '100%', marginTop: 5 },
  primaryButton: {
    alignSelf: 'stretch',
    minHeight: 47,
    borderRadius: 13,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    marginTop: 4,
  },
  primaryText: { fontSize: 14, fontWeight: '800', color: colors.accentInk },
  ghostButton: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostText: { fontSize: 13, fontWeight: '700', color: colors.text },
  dangerButton: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: 'rgba(251,113,133,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(251,113,133,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dangerText: { fontSize: 13, fontWeight: '800', color: '#fecdd3' },
  disabledButton: { opacity: 0.5 },
  deleteLinkButton: { alignSelf: 'center', paddingVertical: 8, marginTop: 2 },
  deleteLinkText: { fontSize: 11.5, fontWeight: '600', color: '#fb9aa7', textDecorationLine: 'underline' },
  deleteNote: { fontSize: 11, lineHeight: 17, color: colors.mutedSoft, textAlign: 'center' },
  deleteInput: {
    alignSelf: 'stretch',
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.input,
    paddingHorizontal: 13,
    color: colors.text,
    fontSize: 14,
  },
  deleteErrorText: {
    alignSelf: 'stretch',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(251,113,133,0.3)',
    backgroundColor: 'rgba(251,113,133,0.09)',
    paddingHorizontal: 11,
    paddingVertical: 8,
    color: '#fecdd3',
    fontSize: 11.5,
    lineHeight: 17,
  },
});
