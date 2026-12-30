import { useEffect, useState } from 'react';
import type { LocalMessage } from '@sirdas/shared';
import type { MessengerEngine } from '../lib/messenger';
import { DownloadIcon, FileIcon, RefreshIcon } from './Icons';

export function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Sohbet balonundaki şifreli ek görünümü. Baytlar cihaz deposundan okunur;
 * resimler blob URL ile önizlenir, tüm dosyalar indirilebilir.
 */
export function AttachmentView({
  engine,
  message,
}: {
  engine: MessengerEngine;
  message: LocalMessage;
}) {
  const attachment = message.attachment;
  const isImage =
    !!attachment && attachment.mime.startsWith('image/') && attachment.mime !== 'image/svg+xml';
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setReady(false);
    setImageUrl(null);
    if (!attachment || attachment.state !== 'ready') return;
    void (async () => {
      const bytes = await engine.loadAttachmentData(message.key).catch(() => null);
      if (!active) return;
      if (bytes && isImage) {
        const blob = new Blob([bytes.slice().buffer], { type: attachment.mime });
        objectUrl = URL.createObjectURL(blob);
        setImageUrl(objectUrl);
      }
      setReady(true);
    })();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, message.key, attachment?.id, attachment?.state, isImage]);

  if (!attachment) return null;

  async function download() {
    if (!attachment) return;
    const bytes = await engine.loadAttachmentData(message.key).catch(() => null);
    if (!bytes) return;
    const blob = new Blob([bytes.slice().buffer], { type: attachment.mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = attachment.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  if (attachment.state === 'remote') {
    return (
      <div className="attachment-loading">
        <span className="spinner" aria-hidden="true" /> Ek indiriliyor…
      </div>
    );
  }
  if (attachment.state === 'failed') {
    return (
      <div className="attachment-failed">
        <span>Ek indirilemedi.</span>
        <button type="button" onClick={() => void engine.retryAttachment(message.key)}>
          <RefreshIcon size={13} /> Yeniden dene
        </button>
      </div>
    );
  }

  return (
    <div className="attachment-block">
      {isImage ? (
        imageUrl ? (
          <button
            type="button"
            className="attachment-image-button"
            onClick={() => void download()}
            aria-label={`${attachment.name} resmini indir`}
            title="İndirmek için tıklayın"
          >
            <img className="attachment-image" src={imageUrl} alt={attachment.name} />
          </button>
        ) : (
          <div className="attachment-loading">
            <span className="spinner" aria-hidden="true" /> Önizleme hazırlanıyor…
          </div>
        )
      ) : (
        <div className="attachment-file">
          <span className="attachment-file-icon" aria-hidden="true">
            <FileIcon size={20} />
          </span>
          <span className="attachment-file-meta">
            <strong className="attachment-file-name">{attachment.name}</strong>
            <span>{formatBytes(attachment.size)}</span>
          </span>
          <button
            type="button"
            className="attachment-download"
            onClick={() => void download()}
            aria-label={`${attachment.name} dosyasını indir`}
            title="İndir"
          >
            <DownloadIcon size={17} />
          </button>
        </div>
      )}
      {isImage && ready && (
        <div className="attachment-image-meta">
          <span>
            <strong>{attachment.name}</strong> · {formatBytes(attachment.size)}
          </span>
          <button
            type="button"
            className="attachment-download"
            onClick={() => void download()}
            aria-label={`${attachment.name} dosyasını indir`}
            title="İndir"
          >
            <DownloadIcon size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
