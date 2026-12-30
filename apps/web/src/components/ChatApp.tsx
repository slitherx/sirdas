import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import type { SafetyNumberDto } from '@sirdas/client-core';
import type { DeviceDto, LocalMessage, PublicUserDto, UserDto } from '@sirdas/shared';
import { MAX_ATTACHMENT_BYTES, MAX_TEXT_LENGTH } from '@sirdas/shared';
import { api } from '../lib/api';
import { approveLinkCode } from '../lib/link';
import type { ConnectionState, EngineState, MessengerEngine } from '../lib/messenger';
import {
  AlertIcon,
  ArrowLeftIcon,
  AttachIcon,
  BrandMark,
  CheckCheckIcon,
  CheckIcon,
  ClockIcon,
  CloseIcon,
  DownloadIcon,
  LockIcon,
  LogoutIcon,
  RefreshIcon,
  SearchIcon,
  SendIcon,
  ShieldIcon,
} from './Icons';
import { AttachmentView, formatBytes } from './AttachmentView';

interface ChatAppProps {
  engine: MessengerEngine;
  user: UserDto;
  onLogout: () => Promise<void>;
  onDeleteAccount: (password: string) => Promise<void>;
}

const AVATAR_TONES = ['tone-a', 'tone-b', 'tone-c', 'tone-d', 'tone-e', 'tone-f'];

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toLocaleUpperCase('tr-TR') ?? '')
    .join('');
}

function avatarTone(id: string): string {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) {
    hash = (hash * 31 + id.charCodeAt(index)) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length] ?? AVATAR_TONES[0]!;
}

function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
}

function dayLabel(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const startOfDay = (value: Date) =>
    new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const dayDiff = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (dayDiff === 0) return 'Bugün';
  if (dayDiff === 1) return 'Dün';
  return date.toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'long',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}

function listTime(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return timeLabel(iso);
  return date.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit' });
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

function MessageStatus({ message }: { message: LocalMessage }) {
  if (message.direction !== 'out') return null;
  switch (message.status) {
    case 'sending':
      return (
        <span className="message-status" title="Gönderiliyor">
          <ClockIcon size={13} />
          <span className="sr-only">Gönderiliyor</span>
        </span>
      );
    case 'sent':
      return (
        <span className="message-status" title="Sunucuya iletildi">
          <CheckIcon size={14} />
          <span className="sr-only">İletildi</span>
        </span>
      );
    case 'delivered':
      return (
        <span className="message-status" title="Alıcıya teslim edildi">
          <CheckCheckIcon size={15} />
          <span className="sr-only">Teslim edildi</span>
        </span>
      );
    case 'read':
      return (
        <span className="message-status read" title="Okundu">
          <CheckCheckIcon size={15} />
          <span className="sr-only">Okundu</span>
        </span>
      );
    case 'failed':
      return (
        <span className="message-status failed" title="Gönderilemedi">
          <AlertIcon size={14} />
          <span className="sr-only">Gönderilemedi</span>
        </span>
      );
    default:
      return null;
  }
}

interface ConversationRow {
  user: PublicUserDto;
  lastMessage: LocalMessage | undefined;
  unread: number;
}

export function ChatApp({ engine, user, onLogout, onDeleteAccount }: ChatAppProps) {
  const [snapshot, setSnapshot] = useState<EngineState>(() => engine.getState());
  const [query, setQuery] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [pendingFile, setPendingFile] = useState<{
    name: string;
    mime: string;
    size: number;
    data: Uint8Array;
  } | null>(null);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [devices, setDevices] = useState<DeviceDto[]>([]);
  const [currentDeviceId, setCurrentDeviceId] = useState<number | null>(null);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<number | null>(null);
  const [removingId, setRemovingId] = useState<number | null>(null);
  const [linkMode, setLinkMode] = useState(false);
  const [linkCode, setLinkCode] = useState('');
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkMessage, setLinkMessage] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [securityOpen, setSecurityOpen] = useState(false);
  const [securityInfo, setSecurityInfo] = useState<SafetyNumberDto | null>(null);
  const [securityLoading, setSecurityLoading] = useState(false);
  const [securityError, setSecurityError] = useState<string | null>(null);
  const [securityBusy, setSecurityBusy] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportPassword, setExportPassword] = useState('');
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSnapshot(engine.getState());
    return engine.subscribe(() => setSnapshot(engine.getState()));
  }, [engine]);

  const activePeerId = snapshot.activePeerId;
  const peerSecurity = activePeerId ? snapshot.peerSecurity[activePeerId] : undefined;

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
  const connectionMessage = snapshot.fatalError ? null : connectionText(snapshot.connection);

  useEffect(() => {
    if (!activePeerId) return;
    const frame = window.requestAnimationFrame(() => {
      endRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activePeerId, activeMessages.length]);

  useEffect(() => {
    if (!activePeerId) return;
    const frame = window.requestAnimationFrame(() => textareaRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [activePeerId]);

  useEffect(() => {
    setPendingFile(null);
    setAttachError(null);
  }, [activePeerId]);

  function updateDraft(value: string, peerId: string) {
    setDrafts((previous) => ({ ...previous, [peerId]: value }));
  }

  async function sendMessage(peerId: string, rawDraft: string) {
    const text = rawDraft.trim();
    if (pendingFile) {
      if (pendingFile.size > MAX_ATTACHMENT_BYTES) {
        setAttachError('Dosya en fazla 16 MB olabilir.');
        return;
      }
      try {
        await engine.sendAttachment(peerId, {
          name: pendingFile.name,
          mime: pendingFile.mime,
          data: pendingFile.data,
          caption: text,
        });
        updateDraft('', peerId);
        setPendingFile(null);
        setAttachError(null);
      } catch (caught) {
        setAttachError(
          caught instanceof Error && caught.message ? caught.message : 'Dosya gönderilemedi.',
        );
      }
      return;
    }
    if (!text) return;
    updateDraft('', peerId);
    try {
      await engine.sendText(peerId, text);
    } catch {
      // hata motorun bildirim alanında gösterilir; mesaj "failed" olarak kalır
    }
  }

  function handleTextareaKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && activePeerId) {
      if (!draft.trim() && !pendingFile) return;
      event.preventDefault();
      void sendMessage(activePeerId, draft);
    }
  }

  async function handleFileSelect(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setAttachError(null);
    if (file.size === 0) {
      setAttachError('Boş dosya eklenemez.');
      return;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      setAttachError('Dosya en fazla 16 MB olabilir.');
      return;
    }
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      setPendingFile({
        name: file.name,
        mime: file.type || 'application/octet-stream',
        size: file.size,
        data,
      });
    } catch {
      setAttachError('Dosya okunamadı.');
    }
  }

  async function handleDeleteAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (deleteBusy) return;
    setDeleteError(null);
    if (!deletePassword) {
      setDeleteError('Devam etmek için şifrenizi girin.');
      return;
    }
    setDeleteBusy(true);
    try {
      await onDeleteAccount(deletePassword);
    } catch (caught) {
      setDeleteError(caught instanceof Error && caught.message ? caught.message : 'Hesap silinemedi.');
      setDeleteBusy(false);
    }
  }

  async function handleExport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (exportBusy) return;
    setExportError(null);
    setExportMessage(null);
    if (!exportPassword) {
      setExportError('Devam etmek için şifrenizi girin.');
      return;
    }
    setExportBusy(true);
    try {
      const result = await api.exportAccount(exportPassword);
      const blob = new Blob([JSON.stringify(result.export, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `sirdas-verilerim-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setExportPassword('');
      setExportMessage('Veri dosyanız indirildi.');
    } catch (caught) {
      setExportError(
        caught instanceof Error && caught.message ? caught.message : 'Veriler indirilemedi.',
      );
    } finally {
      setExportBusy(false);
    }
  }

  async function loadDevices(): Promise<void> {
    try {
      const result = await api.listMyDevices();
      setDevices(result.devices);
      setCurrentDeviceId(result.currentDeviceId);
    } catch (caught) {
      setDeviceError(
        caught instanceof Error && caught.message ? caught.message : 'Cihaz listesi alınamadı.',
      );
    }
  }

  function openDevices() {
    setDevicesOpen(true);
    setDevicesLoading(true);
    setDeviceError(null);
    setRemoveTarget(null);
    setLinkMode(false);
    setLinkCode('');
    setLinkMessage(null);
    setLinkError(null);
    void loadDevices().finally(() => setDevicesLoading(false));
  }

  async function handleApproveLink() {
    if (linkBusy) return;
    setLinkError(null);
    setLinkMessage(null);
    if (linkCode.trim().length < 20) {
      setLinkError('Yeni cihazdaki bağlantı kodunu eksiksiz yapıştırın.');
      return;
    }
    setLinkBusy(true);
    try {
      await approveLinkCode(linkCode);
      setLinkCode('');
      setLinkMode(false);
      setLinkMessage('Yeni cihaz bağlandı. Cihazlar listesi güncellendi.');
      await loadDevices();
    } catch (caught) {
      setLinkError(
        caught instanceof Error && caught.message ? caught.message : 'Cihaz bağlanamadı.',
      );
    } finally {
      setLinkBusy(false);
    }
  }

  async function openSecurity() {
    if (!activePeerId) return;
    setSecurityOpen(true);
    setSecurityLoading(true);
    setSecurityError(null);
    try {
      setSecurityInfo(await engine.getSafetyNumber(activePeerId));
    } catch (caught) {
      setSecurityInfo(null);
      setSecurityError(
        caught instanceof Error && caught.message
          ? caught.message
          : 'Güvenlik numarası hesaplanamadı.',
      );
    } finally {
      setSecurityLoading(false);
    }
  }

  async function handleVerifyPeer() {
    if (!activePeerId || securityBusy) return;
    setSecurityBusy(true);
    setSecurityError(null);
    try {
      setSecurityInfo(await engine.verifyPeer(activePeerId));
    } catch (caught) {
      setSecurityError(
        caught instanceof Error && caught.message ? caught.message : 'Doğrulama kaydedilemedi.',
      );
    } finally {
      setSecurityBusy(false);
    }
  }

  async function handleUnverifyPeer() {
    if (!activePeerId || securityBusy) return;
    setSecurityBusy(true);
    setSecurityError(null);
    try {
      setSecurityInfo(await engine.unverifyPeer(activePeerId));
    } catch (caught) {
      setSecurityError(
        caught instanceof Error && caught.message ? caught.message : 'Doğrulama kaldırılamadı.',
      );
    } finally {
      setSecurityBusy(false);
    }
  }

  async function removeDevice(deviceId: number) {
    if (removingId !== null) return;
    setRemovingId(deviceId);
    setDeviceError(null);
    try {
      await api.removeDevice(deviceId);
      setRemoveTarget(null);
      await loadDevices();
    } catch (caught) {
      setDeviceError(
        caught instanceof Error && caught.message ? caught.message : 'Cihaz kaldırılamadı.',
      );
    } finally {
      setRemovingId(null);
    }
  }

  let lastDay = '';

  return (
    <div className={`app-shell${activePeerId ? ' chat-open' : ''}`}>
      <aside className="sidebar">
        <header className="sidebar-head">
          <div className="brand-row">
            <BrandMark size={36} />
            <div className="brand-block">
              <span className="brand-name">Sırdaş</span>
              <span className="brand-tag">özel sohbet</span>
            </div>
            <span className="e2ee-pill" title="Tüm mesajlar uçtan uca şifrelenir">
              <LockIcon size={12} />
              E2EE
            </span>
          </div>

          <div className="self-row">
            <div className={`avatar ${avatarTone(user.id)}`} aria-hidden="true">
              {initials(user.displayName)}
            </div>
            <div className="self-text">
              <strong>{user.displayName}</strong>
              <span>{user.email}</span>
            </div>
            <button
              type="button"
              className="icon-button"
              onClick={() => void onLogout()}
              aria-label="Çıkış yap"
              title="Çıkış yap"
            >
              <LogoutIcon size={18} />
            </button>
          </div>
        </header>

        <div className="search-row">
          <label className="search-box">
            <SearchIcon size={16} />
            <span className="sr-only">Kişi ara</span>
            <input
              type="search"
              placeholder="Kişi ara…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="icon-button refresh-button"
            onClick={() => void engine.refreshContacts()}
            aria-label="Kişileri yenile"
            title="Kişileri yenile"
          >
            <RefreshIcon size={17} />
          </button>
        </div>

        <div className="list-heading">
          <span>Kişiler</span>
          <span className="list-count">{conversations.length}</span>
        </div>

        <div className="contact-list" role="list">
          {filteredConversations.map(({ user: person, lastMessage, unread }) => {
            const isActive = person.id === activePeerId;
            const preview = lastMessage
              ? `${lastMessage.direction === 'out' ? 'Siz: ' : ''}${lastMessage.body.replace(/\s+/g, ' ')}`
              : 'Henüz mesaj yok';
            return (
              <button
                key={person.id}
                type="button"
                role="listitem"
                className={`contact-row${isActive ? ' active' : ''}`}
                onClick={() => engine.setActivePeer(person.id)}
              >
                <div className={`avatar ${avatarTone(person.id)}`} aria-hidden="true">
                  {initials(person.displayName)}
                </div>
                <div className="contact-main">
                  <div className="contact-topline">
                    <span className="contact-name">{person.displayName}</span>
                    {lastMessage && <span className="contact-time">{listTime(lastMessage.createdAt)}</span>}
                  </div>
                  <div className="contact-bottomline">
                    <span className={lastMessage ? 'contact-preview' : 'contact-preview muted'}>
                      {preview}
                    </span>
                    {unread > 0 && (
                      <span className="unread-badge" aria-label={`${unread} okunmamış mesaj`}>
                        {unread > 99 ? '99+' : unread}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            );
          })}

          {filteredConversations.length === 0 && (
            <div className="list-empty">
              <div className="list-empty-icon">
                <SearchIcon size={20} />
              </div>
              {query.trim()
                ? 'Aramanızla eşleşen kişi yok.'
                : 'Henüz başka kullanıcı yok. İkinci bir tarayıcı profilinde hesap oluşturduğunuzda burada görünür.'}
            </div>
          )}
        </div>

        <footer className="sidebar-foot">
          <span className="sidebar-foot-note">
            <LockIcon size={13} />
            Mesajlar uçtan uca şifreli · Geçmiş bu cihazda
          </span>
          <div className="sidebar-foot-actions">
            <button type="button" className="device-manage-link" onClick={openDevices}>
              Cihazlar
            </button>
            <button
              type="button"
              className="device-manage-link"
              onClick={() => {
                setExportPassword('');
                setExportError(null);
                setExportMessage(null);
                setExportOpen(true);
              }}
            >
              Verilerim
            </button>
            <button
              type="button"
              className="delete-account-link"
              onClick={() => {
                setDeletePassword('');
                setDeleteError(null);
                setDeleteOpen(true);
              }}
            >
              Hesabı sil
            </button>
          </div>
        </footer>
      </aside>

      <section className="chat" aria-label="Sohbet">
        {activePeerId ? (
          <>
            <header className="chat-head">
              <button
                type="button"
                className="icon-button back-button"
                onClick={() => engine.setActivePeer(null)}
                aria-label="Kişi listesine dön"
              >
                <ArrowLeftIcon size={20} />
              </button>
              <div className={`avatar avatar-small ${avatarTone(activePeerId)}`} aria-hidden="true">
                {initials(activePeerName)}
              </div>
              <div className="chat-peer">
                <strong>{activePeerName}</strong>
                <span>
                  <LockIcon size={12} />
                  Uçtan uca şifreli
                </span>
              </div>
              <button
                type="button"
                className={`security-button${peerSecurity?.changed ? ' changed' : peerSecurity?.verified ? ' verified' : ''}`}
                onClick={() => void openSecurity()}
                aria-label="Güvenlik numarası"
              >
                <ShieldIcon size={15} />
                <span>
                  {peerSecurity?.changed
                    ? 'Numara değişti'
                    : peerSecurity?.verified
                      ? 'Doğrulandı'
                      : 'Doğrula'}
                </span>
              </button>
            </header>

            {peerSecurity?.changed && (
              <div className="security-banner" role="alert">
                <AlertIcon size={16} />
                <span>
                  <strong>{activePeerName}</strong> için güvenlik numarası değişti. Yeni numarayı
                  doğrulamadan hassas bilgi paylaşmayın.
                </span>
                <button
                  type="button"
                  className="security-banner-action"
                  onClick={() => void openSecurity()}
                >
                  Numarayı doğrula
                </button>
              </div>
            )}

            <div className="messages-scroll">
              {activeMessages.length === 0 ? (
                <div className="chat-start-note">
                  <div className="chat-start-icon">
                    <LockIcon size={22} />
                  </div>
                  <strong>{activePeerName} ile sohbetin başlangıcı</strong>
                  <p>
                    İlk mesajınızı gönderdiğinizde cihazlar arasında uçtan uca şifreli bir oturum
                    kurulur. Sunucu yalnızca şifreli zarfı iletir.
                  </p>
                </div>
              ) : (
                activeMessages.map((message) => {
                  const day = dayLabel(message.createdAt);
                  const showDay = day !== lastDay;
                  lastDay = day;
                  return (
                    <div key={message.key}>
                      {showDay && (
                        <div className="day-separator">
                          <span>{day}</span>
                        </div>
                      )}
                      <div className={`message-row ${message.direction}`}>
                        <div
                          className={`bubble ${message.direction}${message.attachment ? ' has-attachment' : ''}`}
                        >
                          {message.attachment && <AttachmentView engine={engine} message={message} />}
                          {message.body && <p className="bubble-text">{message.body}</p>}
                          <div className="bubble-meta">
                            <span className="bubble-time">{timeLabel(message.createdAt)}</span>
                            <MessageStatus message={message} />
                          </div>
                          {message.status === 'failed' && (
                            <button
                              type="button"
                              className="retry-button"
                              onClick={() => void engine.retryMessage(message.key)}
                            >
                              <RefreshIcon size={13} />
                              Tekrar gönder
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={endRef} />
            </div>

            <form
              className="composer"
              onSubmit={(event) => {
                event.preventDefault();
                if (activePeerId) void sendMessage(activePeerId, draft);
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                className="file-input-hidden"
                onChange={(event) => void handleFileSelect(event)}
                aria-label="Dosya seç"
                tabIndex={-1}
              />
              {pendingFile && (
                <div className="pending-attachment">
                  <AttachIcon size={15} />
                  <span className="pending-attachment-name">{pendingFile.name}</span>
                  <span className="pending-attachment-size">{formatBytes(pendingFile.size)}</span>
                  <button
                    type="button"
                    className="pending-attachment-remove"
                    aria-label="Eki kaldır"
                    onClick={() => {
                      setPendingFile(null);
                      setAttachError(null);
                    }}
                  >
                    ×
                  </button>
                </div>
              )}
              {attachError && (
                <div className="composer-error" role="alert" aria-live="polite">
                  {attachError}
                </div>
              )}
              <div className="composer-box">
                <button
                  type="button"
                  className="attach-button"
                  aria-label="Dosya ekle"
                  title="Şifreli dosya ekle"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <AttachIcon size={19} />
                </button>
                <textarea
                  ref={textareaRef}
                  rows={1}
                  placeholder={pendingFile ? 'Açıklama ekleyin (isteğe bağlı)…' : 'Mesaj yazın…'}
                  value={draft}
                  maxLength={MAX_TEXT_LENGTH}
                  onChange={(event) => updateDraft(event.target.value, activePeerId)}
                  onKeyDown={handleTextareaKeyDown}
                  aria-label="Mesaj"
                />
                <button
                  type="submit"
                  className="send-button"
                  disabled={!draft.trim() && !pendingFile}
                  aria-label="Gönder"
                  title="Gönder (Enter)"
                >
                  <SendIcon size={20} />
                </button>
              </div>
              <div className="composer-hint">
                <span>
                  <LockIcon size={11} /> Enter ile gönder · Shift+Enter yeni satır
                </span>
                {draft.length > MAX_TEXT_LENGTH - 300 && (
                  <span>
                    {draft.length}/{MAX_TEXT_LENGTH}
                  </span>
                )}
              </div>
            </form>
          </>
        ) : (
          <div className="chat-placeholder">
            <div className="placeholder-orb" aria-hidden="true">
              <BrandMark size={72} />
            </div>
            <span className="eyebrow">Sırdaş · özel sohbet</span>
            <h2>Sohbet etmek için bir kişi seçin</h2>
            <p>
              Kişiler solda listelenir. Bir sohbete tıkladığınızda mesajlar bu cihazda çözülür ve
              yalnızca bu cihazda saklanır.
            </p>
            <div className="placeholder-badges">
              <span>
                <LockIcon size={13} /> Uçtan uca şifreli
              </span>
              <span>PQXDH + Double Ratchet</span>
              <span>Anahtarlar cihazda</span>
            </div>
            <div className="placeholder-note">
              Yayın öncesi: telefon doğrulaması, medya, gruplar, geçmiş aktarımı, yedekleme ve
              bağımsız güvenlik denetimi planlanıyor.
            </div>
          </div>
        )}

        {connectionMessage && (
          <div className="connection-strip" role="status" aria-live="polite">
            <span className="connection-dot" aria-hidden="true" />
            {connectionMessage}
          </div>
        )}
      </section>

      {snapshot.notice && (
        <div className="notice-toast" role="status" aria-live="polite">
          <AlertIcon size={16} />
          <span>{snapshot.notice}</span>
          <button
            type="button"
            className="icon-button notice-close"
            onClick={() => engine.clearNotice()}
            aria-label="Bildirimi kapat"
          >
            <CloseIcon size={15} />
          </button>
        </div>
      )}

      {snapshot.fatalError && (
        <div className="fatal-overlay" role="alertdialog" aria-modal="true" aria-label="Oturum bilgisi">
          <div className="fatal-card">
            <div className="fatal-icon">
              <AlertIcon size={24} />
            </div>
            <h2>Bu cihazdaki oturum sona erdi</h2>
            <p>{snapshot.fatalError}</p>
            <button type="button" className="primary-button" onClick={() => void onLogout()}>
              Yeniden giriş yap
            </button>
          </div>
        </div>
      )}

      {securityOpen && activePeerId && (
        <div
          className="fatal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Güvenlik numarası"
        >
          <div className="fatal-card security-card">
            <div className="fatal-icon security-icon">
              <ShieldIcon size={24} />
            </div>
            <h2>Güvenlik numarası</h2>
            <p>
              <strong>{activePeerName}</strong> ile uçtan uca şifreli sohbetinizi doğrulayın. Bu
              numarayı karşı tarafla güvenilir bir kanaldan (ör. yüz yüze) karşılaştırın; iki
              tarafta da aynı çıkmalıdır.
            </p>
            {securityLoading && <div className="devices-loading">Güvenlik numarası hesaplanıyor…</div>}
            {securityError && (
              <div className="form-error" role="alert" aria-live="polite">
                {securityError}
              </div>
            )}
            {securityInfo && (
              <>
                {securityInfo.changed && (
                  <div className="security-warning" role="alert">
                    Bu kişinin güvenlik numarası önceki kayıtlı numaradan farklı. Yeni numarayı
                    karşı tarafla karşılaştırıp doğrulayın.
                  </div>
                )}
                <div
                  className="safety-number"
                  aria-label="Güvenlik numarası değeri"
                  data-safety-number={securityInfo.numeric}
                >
                  {securityInfo.numeric
                    .split(/\s+/)
                    .filter(Boolean)
                    .map((group, index) => (
                      <span key={`${group}-${index}`}>{group}</span>
                    ))}
                </div>
                <div className="safety-emojis" aria-label="Güvenlik emojileri">
                  {securityInfo.emojis}
                </div>
                <div
                  className={`security-status${securityInfo.verified ? ' verified' : ''}`}
                  role="status"
                >
                  {securityInfo.verified ? (
                    <>
                      <CheckIcon size={14} /> Doğrulandı
                    </>
                  ) : (
                    'Henüz doğrulanmadı'
                  )}
                </div>
                <div className="delete-actions">
                  {securityInfo.verified ? (
                    <button
                      type="button"
                      className="ghost-button"
                      onClick={() => void handleUnverifyPeer()}
                      disabled={securityBusy}
                    >
                      {securityBusy ? 'Kaldırılıyor…' : 'Doğrulamayı kaldır'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="primary-button"
                      onClick={() => void handleVerifyPeer()}
                      disabled={securityBusy}
                    >
                      {securityBusy ? 'Kaydediliyor…' : 'Numarayı doğruladım'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="ghost-button"
                    onClick={() => setSecurityOpen(false)}
                    disabled={securityBusy}
                  >
                    Kapat
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {devicesOpen && (
        <div className="fatal-overlay" role="dialog" aria-modal="true" aria-label="Cihazlar">
          <div className="fatal-card devices-card">
            <div className="fatal-icon devices-icon">
              <ShieldIcon size={24} />
            </div>
            <h2>Cihazlarınız</h2>
            <p>
              Hesabınıza giriş yapmış cihazlar. Tanımadığınız bir cihazı kaldırırsanız o cihazdaki
              oturum sona erer ve şifreleme anahtarları silinir; diğer cihazlarınız etkilenmez.
            </p>
            {devicesLoading ? (
              <div className="devices-loading">Cihazlar yükleniyor…</div>
            ) : (
              <ul className="device-list">
                {devices.map((device) => (
                  <li key={device.deviceId} className="device-row">
                    <div className="device-info">
                      <strong>
                        {device.name}
                        {device.deviceId === currentDeviceId && (
                          <span className="device-current">Bu cihaz</span>
                        )}
                      </strong>
                      <span>
                        {device.platform === 'web'
                          ? 'Web'
                          : device.platform === 'ios'
                            ? 'iOS'
                            : 'Android'}
                        {' · Cihaz '}
                        {device.deviceId}
                        {' · '}
                        {new Date(device.createdAt).toLocaleDateString('tr-TR')} tarihinde eklendi
                      </span>
                    </div>
                    {device.deviceId !== currentDeviceId &&
                      (removeTarget === device.deviceId ? (
                        <div className="device-actions">
                          <button
                            type="button"
                            className="ghost-button"
                            onClick={() => setRemoveTarget(null)}
                            disabled={removingId !== null}
                          >
                            Vazgeç
                          </button>
                          <button
                            type="button"
                            className="danger-button"
                            onClick={() => void removeDevice(device.deviceId)}
                            disabled={removingId !== null}
                          >
                            {removingId === device.deviceId ? 'Kaldırılıyor…' : 'Kaldır'}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="device-remove-button"
                          onClick={() => setRemoveTarget(device.deviceId)}
                        >
                          Kaldır
                        </button>
                      ))}
                  </li>
                ))}
              </ul>
            )}
            {deviceError && (
              <div className="form-error" role="alert" aria-live="polite">
                {deviceError}
              </div>
            )}
            {linkMessage && (
              <div className="auth-success" role="status">
                {linkMessage}
              </div>
            )}
            {linkMode ? (
              <div className="link-approve">
                <label className="delete-field">
                  <span>Yeni cihazdaki bağlantı kodu</span>
                  <textarea
                    className="link-approve-input"
                    aria-label="Bağlantı kodu"
                    rows={4}
                    value={linkCode}
                    onChange={(event) => setLinkCode(event.target.value)}
                    placeholder="SIRDAS-LINK:v1:…"
                    disabled={linkBusy}
                  />
                </label>
                {linkError && (
                  <div className="form-error" role="alert" aria-live="polite">
                    {linkError}
                  </div>
                )}
                <div className="device-actions">
                  <button
                    type="button"
                    className="ghost-button"
                    onClick={() => {
                      setLinkMode(false);
                      setLinkError(null);
                      setLinkCode('');
                    }}
                    disabled={linkBusy}
                  >
                    Vazgeç
                  </button>
                  <button
                    type="button"
                    className="primary-button"
                    onClick={() => void handleApproveLink()}
                    disabled={linkBusy || linkCode.trim().length < 20}
                  >
                    {linkBusy ? 'Bağlanıyor…' : 'Cihazı bağla'}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="device-approve-toggle"
                onClick={() => {
                  setLinkMode(true);
                  setLinkMessage(null);
                  setLinkError(null);
                }}
              >
                + Yeni cihaz bağla
              </button>
            )}
            <div className="delete-actions">
              <button type="button" className="primary-button" onClick={() => setDevicesOpen(false)}>
                Kapat
              </button>
            </div>
          </div>
        </div>
      )}

      {exportOpen && (
        <div className="fatal-overlay" role="dialog" aria-modal="true" aria-label="Verilerimi indir">
          <form className="fatal-card delete-card" onSubmit={handleExport}>
            <div className="fatal-icon export-icon">
              <DownloadIcon size={24} />
            </div>
            <h2>Verilerinizi indirin</h2>
            <p>
              Sunucuda tutulan hesap bilgileriniz, cihaz ve oturum kayıtlarınız, mesaj zarfı/makbuz
              üst verileriniz ile ek üst verileriniz JSON dosyası olarak indirilir.
            </p>
            <p className="delete-note">
              Uçtan uca şifreli mesaj içerikleri ve medya dosyaları sunucuda tutulmadığı için bu
              dosyada yer almaz; geçmişiniz yalnızca cihazınızdadır. Parolanız ve oturum anahtarlarınız
              dosyaya eklenmez.
            </p>
            <label className="delete-field">
              <span>Onaylamak için şifrenizi girin</span>
              <input
                type="password"
                autoComplete="current-password"
                value={exportPassword}
                onChange={(event) => setExportPassword(event.target.value)}
                disabled={exportBusy}
                autoFocus
              />
            </label>
            {exportError && (
              <div className="form-error" role="alert" aria-live="polite">
                {exportError}
              </div>
            )}
            {exportMessage && (
              <div className="auth-success" role="status">
                {exportMessage}
              </div>
            )}
            <div className="delete-actions">
              <button
                type="button"
                className="ghost-button"
                onClick={() => setExportOpen(false)}
                disabled={exportBusy}
              >
                Kapat
              </button>
              <button
                type="submit"
                className="primary-button"
                disabled={exportBusy || !exportPassword}
              >
                {exportBusy ? 'Hazırlanıyor…' : 'Verilerimi indir'}
              </button>
            </div>
          </form>
        </div>
      )}

      {deleteOpen && (
        <div className="fatal-overlay" role="dialog" aria-modal="true" aria-label="Hesabı sil">
          <form className="fatal-card delete-card" onSubmit={handleDeleteAccount}>
            <div className="fatal-icon delete-icon">
              <AlertIcon size={24} />
            </div>
            <h2>Hesabınız kalıcı olarak silinsin mi?</h2>
            <p>
              Bu işlem geri alınamaz. Sunucudaki hesabınız, cihaz kayıtlarınız, push token'larınız ve
              bekleyen mesajlarınız silinir. Bu cihazdaki şifreleme anahtarları ve sohbet geçmişi de
              temizlenir.
            </p>
            <p className="delete-note">
              Karşı taraftaki cihazlarda daha önce teslim edilmiş mesajların yerel kopyaları
              silinemez.
            </p>
            <label className="delete-field">
              <span>Onaylamak için şifrenizi girin</span>
              <input
                type="password"
                autoComplete="current-password"
                value={deletePassword}
                onChange={(event) => setDeletePassword(event.target.value)}
                disabled={deleteBusy}
                autoFocus
              />
            </label>
            {deleteError && (
              <div className="form-error" role="alert" aria-live="polite">
                {deleteError}
              </div>
            )}
            <div className="delete-actions">
              <button
                type="button"
                className="ghost-button"
                onClick={() => setDeleteOpen(false)}
                disabled={deleteBusy}
              >
                Vazgeç
              </button>
              <button
                type="submit"
                className="danger-button"
                disabled={deleteBusy || !deletePassword}
              >
                {deleteBusy ? 'Siliniyor…' : 'Hesabı kalıcı olarak sil'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
