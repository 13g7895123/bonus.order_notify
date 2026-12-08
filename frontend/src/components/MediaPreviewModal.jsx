import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
    X, Download, ExternalLink, ChevronLeft, ChevronRight, Film, ImageOff
} from 'lucide-react';
import { api } from '../services/api';
import Button from './ui/Button';
import MediaThumbnail from './MediaThumbnail';
import { formatBytes } from '../utils/format';

const clampIndex = (idx, length) => {
    if (length <= 0) return 0;
    const n = Number.isInteger(idx) ? idx : 0;
    return Math.min(Math.max(n, 0), length - 1);
};

const navButtonStyle = (disabled) => ({
    position: 'absolute',
    top: '50%',
    transform: 'translateY(-50%)',
    width: '42px',
    height: '42px',
    borderRadius: '50%',
    border: '1px solid rgba(255, 255, 255, 0.35)',
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
    color: 'white',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.35 : 1,
    zIndex: 2,
});

/**
 * Shared media preview modal.
 * props:
 *  - items: MediaObject[] ({ id, type, url, preview_url, original_name?, size_bytes?, mime? })
 *  - initialIndex: number
 *  - onClose: () => void
 */
const MediaPreviewModal = ({ items, initialIndex = 0, onClose }) => {
    const list = Array.isArray(items) ? items.filter(Boolean) : [];
    const total = list.length;
    const [index, setIndex] = useState(() => clampIndex(initialIndex, total));
    const [failedKey, setFailedKey] = useState(null);
    const [downloading, setDownloading] = useState(false);
    const [downloadError, setDownloadError] = useState('');

    const safeIndex = clampIndex(index, total);
    const item = list[safeIndex] || null;
    const canNavigate = total > 1;

    const goTo = useCallback((next) => {
        if (total <= 1) return;
        setIndex(clampIndex(next, total));
        setDownloadError('');
    }, [total]);

    const goPrev = useCallback(() => goTo(safeIndex - 1), [goTo, safeIndex]);
    const goNext = useCallback(() => goTo(safeIndex + 1), [goTo, safeIndex]);

    useEffect(() => {
        const handleKey = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                onClose?.();
                return;
            }
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            // Keep native arrow-key behaviour in form fields and focused video controls.
            const tag = e.target?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'VIDEO' || e.target?.isContentEditable) return;
            e.preventDefault();
            if (e.key === 'ArrowLeft') goPrev();
            else goNext();
        };
        // Capture phase so ESC does not also close an underlying modal.
        window.addEventListener('keydown', handleKey, true);
        return () => window.removeEventListener('keydown', handleKey, true);
    }, [onClose, goPrev, goNext]);

    useEffect(() => {
        const prevOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => { document.body.style.overflow = prevOverflow; };
    }, []);

    if (!item) return null;

    const isVideo = item.type === 'video';
    const mediaKey = `${item.id ?? safeIndex}|${item.url ?? ''}`;
    const isFailed = !item.url || failedKey === mediaKey;
    const fileName = item.original_name || (item.id ? `媒體 #${item.id}` : '未命名媒體');
    const typeLabel = `${isVideo ? '影片' : '圖片'}${item.mime ? `（${item.mime}）` : ''}`;
    const hasSize = item.size_bytes !== null && item.size_bytes !== undefined && item.size_bytes !== '';
    const canDownload = Number.isInteger(Number(item.id)) && Number(item.id) > 0;

    const handleDownload = async () => {
        if (!canDownload || downloading) return;
        setDownloading(true);
        setDownloadError('');
        try {
            await api.media.download(item);
        } catch (err) {
            setDownloadError(err?.message || '下載失敗');
        } finally {
            setDownloading(false);
        }
    };

    // Rendered in a portal; React events still bubble to the React parent tree,
    // so stop them here to avoid triggering underlying modals / triggers.
    return createPortal(
        <div
            onClick={(e) => { e.stopPropagation(); onClose?.(); }}
            onKeyDown={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="媒體預覽"
            style={{
                position: 'fixed', inset: 0, backgroundColor: 'rgba(0, 0, 0, 0.8)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                zIndex: 10000, padding: '1.25rem', backdropFilter: 'blur(4px)'
            }}
        >
            <div
                onClick={e => e.stopPropagation()}
                style={{
                    backgroundColor: 'var(--bg-primary)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '14px',
                    width: '100%',
                    maxWidth: '1000px',
                    maxHeight: '94vh',
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden',
                }}
            >
                {/* Header */}
                <div style={{
                    padding: '0.9rem 1.25rem',
                    borderBottom: '1px solid var(--border-color)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '1rem',
                    flexShrink: 0,
                }}>
                    <div style={{ minWidth: 0 }}>
                        <div
                            title={fileName}
                            style={{
                                fontSize: '1.05rem', fontWeight: '700', color: 'var(--text-primary)',
                                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'
                            }}
                        >
                            {fileName}
                        </div>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                            {typeLabel}
                            {hasSize ? ` · ${formatBytes(item.size_bytes)}` : ''}
                            {canNavigate ? ` · ${safeIndex + 1} / ${total}` : ''}
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={() => onClose?.()}
                        aria-label="關閉"
                        style={{ color: 'var(--text-secondary)', padding: '6px', borderRadius: '6px', flexShrink: 0 }}
                    >
                        <X size={20} />
                    </button>
                </div>

                {/* Stage */}
                <div style={{
                    position: 'relative',
                    flex: 1,
                    minHeight: '260px',
                    backgroundColor: '#020617',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    overflow: 'hidden',
                }}>
                    {isFailed ? (
                        <div style={{ padding: '3rem 2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                            {isVideo
                                ? <Film size={48} style={{ opacity: 0.6, marginBottom: '0.75rem' }} />
                                : <ImageOff size={48} style={{ opacity: 0.6, marginBottom: '0.75rem' }} />}
                            <div style={{ fontSize: '0.9rem' }}>
                                {isVideo ? '影片無法載入' : '圖片無法載入'}，檔案可能已刪除
                            </div>
                        </div>
                    ) : isVideo ? (
                        <video
                            key={mediaKey}
                            controls
                            preload="metadata"
                            poster={item.preview_url || undefined}
                            src={item.url}
                            onError={() => setFailedKey(mediaKey)}
                            style={{ maxWidth: '100%', maxHeight: '68vh', display: 'block', backgroundColor: '#000' }}
                        />
                    ) : (
                        <img
                            key={mediaKey}
                            src={item.url}
                            alt={fileName}
                            onError={() => setFailedKey(mediaKey)}
                            style={{ maxWidth: '100%', maxHeight: '68vh', objectFit: 'contain', display: 'block' }}
                        />
                    )}

                    {canNavigate && (
                        <>
                            <button
                                type="button"
                                onClick={goPrev}
                                disabled={safeIndex === 0}
                                aria-label="上一個"
                                title="上一個（←）"
                                style={{ ...navButtonStyle(safeIndex === 0), left: '12px' }}
                            >
                                <ChevronLeft size={24} />
                            </button>
                            <button
                                type="button"
                                onClick={goNext}
                                disabled={safeIndex === total - 1}
                                aria-label="下一個"
                                title="下一個（→）"
                                style={{ ...navButtonStyle(safeIndex === total - 1), right: '12px' }}
                            >
                                <ChevronRight size={24} />
                            </button>
                        </>
                    )}
                </div>

                {/* Thumbnail strip */}
                {canNavigate && (
                    <div style={{
                        display: 'flex',
                        gap: '0.5rem',
                        padding: '0.75rem 1.25rem 0',
                        overflowX: 'auto',
                        flexShrink: 0,
                    }}>
                        {list.map((m, i) => (
                            <button
                                key={`${m.id ?? 'x'}-${i}`}
                                type="button"
                                onClick={() => goTo(i)}
                                aria-label={`檢視第 ${i + 1} 個媒體`}
                                style={{
                                    padding: 0,
                                    borderRadius: '8px',
                                    border: i === safeIndex ? '2px solid var(--accent-primary)' : '2px solid transparent',
                                    background: 'none',
                                    cursor: 'pointer',
                                    flexShrink: 0,
                                }}
                            >
                                <MediaThumbnail
                                    src={m.preview_url || (m.type === 'video' ? '' : m.url)}
                                    type={m.type}
                                    alt={m.original_name || '媒體縮圖'}
                                    size={52}
                                />
                            </button>
                        ))}
                    </div>
                )}

                {/* Footer */}
                <div style={{
                    padding: '0.85rem 1.25rem',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '0.75rem',
                    flexShrink: 0,
                }}>
                    <div style={{ fontSize: '0.82rem', color: 'var(--danger)', minHeight: '1em' }}>
                        {downloadError}
                    </div>
                    <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
                        <Button
                            variant="primary"
                            size="sm"
                            onClick={handleDownload}
                            disabled={!canDownload || downloading}
                            title={canDownload ? '以原始檔名下載' : '此媒體無法下載'}
                            style={!canDownload || downloading ? { opacity: 0.6, cursor: 'not-allowed' } : undefined}
                        >
                            <Download size={15} />
                            {downloading ? '準備下載...' : '下載'}
                        </Button>
                        {item.url ? (
                            <a
                                href={item.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{
                                    display: 'inline-flex', alignItems: 'center', gap: '8px',
                                    padding: '6px 12px', borderRadius: '8px', fontWeight: '600',
                                    fontSize: '0.875rem',
                                    backgroundColor: 'var(--bg-tertiary)',
                                    color: 'var(--text-primary)',
                                    border: '1px solid var(--border-color)',
                                    textDecoration: 'none',
                                }}
                            >
                                <ExternalLink size={15} /> 在新分頁開啟
                            </a>
                        ) : null}
                        <Button variant="secondary" size="sm" onClick={() => onClose?.()}>
                            關閉
                        </Button>
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
};

export default MediaPreviewModal;
