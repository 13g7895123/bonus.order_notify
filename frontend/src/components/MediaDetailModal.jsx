import React, { useState, useEffect, useCallback } from 'react';
import Swal from '../utils/swal';
import {
    X, Copy, Check, RefreshCw, Trash2, ExternalLink, Film, ImageOff,
    AlertTriangle, CheckCircle, XCircle, FileText, Send, Info, Download
} from 'lucide-react';
import { api } from '../services/api';
import Button from './ui/Button';
import MediaThumbnail from './MediaThumbnail';
import { formatBytes, formatDateTime } from '../utils/format';

const escapeHtml = (str) => String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const withCacheBust = (url, version) => {
    if (!url || !version) return url;
    const sep = url.includes('?') ? '&' : '?';
    return `${url}${sep}t=${version}`;
};

const copyText = async (text) => {
    if (!text) return false;
    if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
};

const MediaDetailModal = ({ mediaId, onClose, onUpdated, onDeleted }) => {
    const [detail, setDetail] = useState(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [previewVersion, setPreviewVersion] = useState(0);
    const [mainMediaError, setMainMediaError] = useState(false);
    const [regenerating, setRegenerating] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [copiedKey, setCopiedKey] = useState('');
    const [downloading, setDownloading] = useState(false);

    const loadDetail = useCallback(async () => {
        setLoading(true);
        setLoadError('');
        setMainMediaError(false);
        try {
            const res = await api.adminMedia.detail(mediaId);
            setDetail(res);
            setPreviewVersion(Date.now());
        } catch (err) {
            setLoadError(err.message || '載入媒體詳細資訊失敗');
        } finally {
            setLoading(false);
        }
    }, [mediaId]);

    useEffect(() => {
        loadDetail();
    }, [loadDetail]);

    const handleCopy = async (key, value) => {
        try {
            const ok = await copyText(value);
            if (ok) {
                setCopiedKey(key);
                setTimeout(() => setCopiedKey(prev => (prev === key ? '' : prev)), 2000);
            }
        } catch {
            Swal.fire({ icon: 'error', title: '複製失敗', text: '瀏覽器不允許剪貼簿存取，請手動複製。' });
        }
    };

    const handleDownload = async () => {
        if (!detail || downloading) return;
        setDownloading(true);
        try {
            await api.media.download(detail);
        } catch (err) {
            Swal.fire({
                icon: 'error',
                title: '下載失敗',
                text: err.message || '未知錯誤',
                // This modal sits at z-index 9999; keep the alert above it.
                didOpen: () => {
                    const container = Swal.getContainer();
                    if (container) container.style.zIndex = '10001';
                },
            });
        } finally {
            setDownloading(false);
        }
    };

    const handleRegeneratePreview = async () => {
        if (!detail) return;
        setRegenerating(true);
        try {
            const updated = await api.adminMedia.regeneratePreview(detail.id);
            setDetail(prev => prev ? { ...prev, ...updated } : updated);
            setPreviewVersion(Date.now());
            if (onUpdated) onUpdated(updated);
            Swal.fire({
                icon: 'success',
                title: '預覽圖已重新產生',
                timer: 1500,
                showConfirmButton: false,
            });
        } catch (err) {
            Swal.fire({
                icon: 'error',
                title: '重新產生預覽圖失敗',
                text: err.message || '未知錯誤',
            });
        } finally {
            setRegenerating(false);
        }
    };

    const handleDelete = async () => {
        if (!detail) return;
        const firstConfirm = await Swal.fire({
            icon: 'warning',
            title: '確定刪除此媒體？',
            html: `<div style="text-align:left;font-size:0.9rem;">
                <div>檔案名稱：<strong>${escapeHtml(detail.original_name || `#${detail.id}`)}</strong></div>
                <div style="margin-top:4px;color:var(--text-secondary);">將一併刪除資料庫紀錄及磁碟原檔／預覽圖。</div>
            </div>`,
            showCancelButton: true,
            confirmButtonText: '刪除',
            cancelButtonText: '取消',
            confirmButtonColor: 'var(--danger)',
        });
        if (!firstConfirm.isConfirmed) return;

        setDeleting(true);
        try {
            const res = await api.adminMedia.remove(detail.id, false);
            Swal.fire({
                icon: 'success',
                title: '刪除成功',
                text: `媒體 #${res.id ?? detail.id} 已移除。`,
                timer: 1600,
                showConfirmButton: false,
            });
            if (onDeleted) onDeleted(detail.id);
            onClose();
        } catch (err) {
            if (err.status === 409) {
                const templates = Array.isArray(err.data?.templates) ? err.data.templates : [];
                const tplListHtml = templates.length > 0
                    ? `<ul style="text-align:left;margin:10px 0 0;padding-left:1.25rem;max-height:160px;overflow-y:auto;">
                        ${templates.map(t => `<li><code>#${escapeHtml(t.id)}</code> ${escapeHtml(t.name)}</li>`).join('')}
                    </ul>`
                    : '';
                const forceConfirm = await Swal.fire({
                    icon: 'warning',
                    title: '此媒體正被範本引用',
                    html: `<div style="text-align:left;font-size:0.9rem;">
                        <p>${escapeHtml(err.message || '刪除後以下範本將移除此媒體：')}</p>
                        ${tplListHtml}
                        <p style="margin-top:10px;color:var(--warning);font-size:0.82rem;">若強制刪除，系統會嘗試從上述範本中移除此媒體；若移除後該範本文字與媒體皆為空，後端仍會拒絕刪除。</p>
                    </div>`,
                    showCancelButton: true,
                    confirmButtonText: '強制刪除 (force=1)',
                    cancelButtonText: '取消',
                    confirmButtonColor: 'var(--danger-strong)',
                });
                if (forceConfirm.isConfirmed) {
                    try {
                        const forceRes = await api.adminMedia.remove(detail.id, true);
                        const removedCount = Array.isArray(forceRes.removed_from_templates) ? forceRes.removed_from_templates.length : 0;
                        await Swal.fire({
                            icon: 'success',
                            title: '強制刪除成功',
                            text: removedCount > 0
                                ? `已刪除媒體並從 ${removedCount} 個範本移除引用。`
                                : '媒體已刪除。',
                        });
                        if (onDeleted) onDeleted(detail.id);
                        onClose();
                    } catch (forceErr) {
                        const blockedTemplates = Array.isArray(forceErr.data?.templates) ? forceErr.data.templates : [];
                        const blockedHtml = blockedTemplates.length > 0
                            ? `<ul style="text-align:left;margin:8px 0 0;padding-left:1.25rem;">
                                ${blockedTemplates.map(t => `<li><code>#${escapeHtml(t.id)}</code> ${escapeHtml(t.name)}</li>`).join('')}
                            </ul>`
                            : '';
                        Swal.fire({
                            icon: 'error',
                            title: forceErr.status === 409 ? '拒絕強制刪除' : '強制刪除失敗',
                            html: `<div style="text-align:left;font-size:0.9rem;">
                                <div>${escapeHtml(forceErr.message || '無法刪除此媒體')}</div>
                                ${blockedHtml}
                            </div>`,
                        });
                    }
                }
            } else {
                Swal.fire({
                    icon: 'error',
                    title: '刪除失敗',
                    text: err.message || '未知錯誤',
                });
            }
        } finally {
            setDeleting(false);
        }
    };

    const isVideo = detail?.type === 'video';
    const bustedPreviewUrl = detail?.preview_url ? withCacheBust(detail.preview_url, previewVersion) : '';
    const sizeMismatch = detail
        && detail.actual_size_bytes !== null
        && detail.actual_size_bytes !== undefined
        && Number(detail.actual_size_bytes) !== Number(detail.size_bytes);

    return (
        <div
            onClick={onClose}
            style={{
                position: 'fixed', inset: 0, backgroundColor: 'rgba(0, 0, 0, 0.72)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                zIndex: 9999, padding: '1.25rem', backdropFilter: 'blur(4px)'
            }}
        >
            <div
                onClick={e => e.stopPropagation()}
                style={{
                    backgroundColor: 'var(--bg-primary)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '14px',
                    width: '100%',
                    maxWidth: '920px',
                    maxHeight: '92vh',
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden',
                }}
            >
                {/* Header */}
                <div style={{
                    padding: '1.1rem 1.5rem',
                    borderBottom: '1px solid var(--border-color)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '1rem',
                    flexShrink: 0,
                }}>
                    <div style={{ minWidth: 0 }}>
                        <h2 style={{
                            fontSize: '1.15rem', fontWeight: '700',
                            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'
                        }}>
                            媒體詳細資訊 {detail ? `#${detail.id} — ${detail.original_name || '未命名'}` : `#${mediaId}`}
                        </h2>
                        {detail && (
                            <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                                擁有者：{detail.owner?.name || detail.owner?.username || `使用者 #${detail.user_id}`}
                                {detail.owner?.username ? ` (@${detail.owner.username})` : ''}
                                {' · '}上傳於 {formatDateTime(detail.created_at, true)}
                            </div>
                        )}
                    </div>
                    <button
                        onClick={onClose}
                        aria-label="關閉"
                        style={{ color: 'var(--text-secondary)', padding: '6px', borderRadius: '6px', flexShrink: 0 }}
                    >
                        <X size={20} />
                    </button>
                </div>

                {/* Body */}
                <div style={{ flex: 1, overflowY: 'auto', padding: '1.25rem 1.5rem' }}>
                    {loading ? (
                        <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-secondary)' }}>
                            載入詳細資訊中...
                        </div>
                    ) : loadError ? (
                        <div style={{ textAlign: 'center', padding: '2.5rem' }}>
                            <AlertTriangle size={36} color="var(--danger)" style={{ marginBottom: '0.75rem' }} />
                            <p style={{ color: 'var(--danger)', marginBottom: '1rem' }}>{loadError}</p>
                            <Button variant="secondary" size="sm" onClick={loadDetail}>
                                <RefreshCw size={14} /> 重試
                            </Button>
                        </div>
                    ) : detail && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                            {/* Preview + Metadata Grid */}
                            <div style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))',
                                gap: '1.25rem',
                                alignItems: 'start',
                            }}>
                                {/* Preview Column */}
                                <div style={{
                                    backgroundColor: 'var(--bg-secondary)',
                                    border: '1px solid var(--border-color)',
                                    borderRadius: '10px',
                                    padding: '0.85rem',
                                }}>
                                    <div style={{
                                        borderRadius: '8px',
                                        overflow: 'hidden',
                                        backgroundColor: '#020617',
                                        border: '1px solid var(--border-color)',
                                        minHeight: '220px',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                    }}>
                                        {mainMediaError || !detail.url ? (
                                            <div style={{
                                                padding: '2rem',
                                                textAlign: 'center',
                                                color: 'var(--text-secondary)',
                                            }}>
                                                {isVideo ? <Film size={40} style={{ opacity: 0.6, marginBottom: '0.5rem' }} /> : <ImageOff size={40} style={{ opacity: 0.6, marginBottom: '0.5rem' }} />}
                                                <div style={{ fontSize: '0.85rem' }}>
                                                    {isVideo ? '影片無法載入（原檔可能遺失）' : '圖片無法載入（原檔可能遺失）'}
                                                </div>
                                            </div>
                                        ) : isVideo ? (
                                            <video
                                                key={detail.url}
                                                controls
                                                src={detail.url}
                                                poster={bustedPreviewUrl || undefined}
                                                onError={() => setMainMediaError(true)}
                                                style={{ width: '100%', maxHeight: '320px', display: 'block' }}
                                            />
                                        ) : (
                                            <img
                                                src={detail.url}
                                                alt={detail.original_name || '媒體大圖'}
                                                onError={() => setMainMediaError(true)}
                                                style={{ maxWidth: '100%', maxHeight: '320px', objectFit: 'contain', display: 'block' }}
                                            />
                                        )}
                                    </div>

                                    {/* Preview thumbnail bar */}
                                    <div style={{
                                        marginTop: '0.75rem',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        gap: '0.75rem',
                                        paddingTop: '0.75rem',
                                        borderTop: '1px solid var(--border-color)',
                                    }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', minWidth: 0 }}>
                                            <MediaThumbnail
                                                src={bustedPreviewUrl}
                                                type={detail.type}
                                                alt="預覽縮圖"
                                                size={44}
                                            />
                                            <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                                                <div style={{ color: 'var(--text-primary)', fontWeight: '600' }}>系統預覽圖</div>
                                                <div>{detail.preview_exists ? '磁碟檔案存在' : '磁碟檔案遺失'}</div>
                                            </div>
                                        </div>
                                        {detail.url && (
                                            <a
                                                href={detail.url}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                style={{
                                                    display: 'inline-flex', alignItems: 'center', gap: '4px',
                                                    fontSize: '0.78rem', color: 'var(--accent-primary)',
                                                }}
                                            >
                                                開啟原檔 <ExternalLink size={13} />
                                            </a>
                                        )}
                                    </div>
                                </div>

                                {/* Info Column */}
                                <div style={{
                                    backgroundColor: 'var(--bg-secondary)',
                                    border: '1px solid var(--border-color)',
                                    borderRadius: '10px',
                                    padding: '1rem',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '0.6rem',
                                    fontSize: '0.85rem',
                                }}>
                                    <DetailRow label="媒體 ID" value={`#${detail.id}`} mono />
                                    <DetailRow
                                        label="擁有者"
                                        value={`${detail.owner?.name || detail.owner?.username || '-'} (@${detail.owner?.username || '-'}, ID: ${detail.owner?.id ?? detail.user_id})`}
                                    />
                                    <DetailRow label="類型 / MIME" value={`${isVideo ? '影片' : '圖片'} (${detail.mime || '-'})`} />
                                    <DetailRow label="記錄大小" value={formatBytes(detail.size_bytes)} />
                                    <DetailRow
                                        label="磁碟實際大小"
                                        value={
                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                                <span>
                                                    {detail.actual_size_bytes !== null && detail.actual_size_bytes !== undefined
                                                        ? formatBytes(detail.actual_size_bytes)
                                                        : '檔案不存在 / 無法讀取'}
                                                </span>
                                                {sizeMismatch && (
                                                    <span style={{
                                                        padding: '1px 6px', borderRadius: '4px', fontSize: '0.72rem',
                                                        backgroundColor: 'rgba(245, 158, 11, 0.16)', color: 'var(--warning)', fontWeight: '600'
                                                    }}>
                                                        與 DB 不一致
                                                    </span>
                                                )}
                                            </span>
                                        }
                                    />
                                    <DetailRow
                                        label="解析度"
                                        value={detail.meta?.width && detail.meta?.height
                                            ? `${detail.meta.width} × ${detail.meta.height} px`
                                            : '無法取得'}
                                    />
                                    {isVideo && (
                                        <>
                                            <DetailRow
                                                label="影片長度"
                                                value={detail.meta?.duration_sec !== null && detail.meta?.duration_sec !== undefined
                                                    ? `${Number(detail.meta.duration_sec).toFixed(1)} 秒`
                                                    : '無法取得'}
                                            />
                                            <DetailRow label="影片編碼" value={detail.meta?.codec || '無法取得'} mono />
                                        </>
                                    )}
                                    <DetailRow
                                        label="原檔狀態"
                                        value={<FileStatusBadge exists={detail.file_exists} label={detail.file_exists ? '存在' : '缺檔'} />}
                                    />
                                    <DetailRow
                                        label="預覽圖狀態"
                                        value={<FileStatusBadge exists={detail.preview_exists} label={detail.preview_exists ? '存在' : '缺檔'} />}
                                    />
                                    <DetailRow label="原檔相對路徑" value={detail.original_path || '-'} mono />
                                    <DetailRow label="預覽相對路徑" value={detail.preview_path || '-'} mono />
                                </div>
                            </div>

                            {/* Public URLs */}
                            <div style={{
                                backgroundColor: 'var(--bg-secondary)',
                                border: '1px solid var(--border-color)',
                                borderRadius: '10px',
                                padding: '0.9rem 1rem',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '0.6rem',
                                fontSize: '0.82rem',
                            }}>
                                <UrlCopyRow
                                    label="原檔公開網址"
                                    url={detail.url}
                                    copied={copiedKey === 'url'}
                                    onCopy={() => handleCopy('url', detail.url)}
                                />
                                <UrlCopyRow
                                    label="預覽公開網址"
                                    url={detail.preview_url}
                                    copied={copiedKey === 'preview_url'}
                                    onCopy={() => handleCopy('preview_url', detail.preview_url)}
                                />
                            </div>

                            {/* Usage Section: Templates + Send Usage */}
                            <div style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                                gap: '1rem',
                            }}>
                                <div style={{
                                    backgroundColor: 'var(--bg-secondary)',
                                    border: '1px solid var(--border-color)',
                                    borderRadius: '10px',
                                    padding: '1rem',
                                }}>
                                    <div style={{
                                        display: 'flex', alignItems: 'center', gap: '6px',
                                        fontWeight: '600', fontSize: '0.9rem', marginBottom: '0.65rem'
                                    }}>
                                        <FileText size={16} color="var(--accent-primary)" />
                                        引用範本（{detail.templates?.length || 0}）
                                    </div>
                                    {Array.isArray(detail.templates) && detail.templates.length > 0 ? (
                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                                            {detail.templates.map(tpl => (
                                                <span
                                                    key={tpl.id}
                                                    style={{
                                                        padding: '4px 10px',
                                                        borderRadius: '6px',
                                                        backgroundColor: 'rgba(59, 130, 246, 0.12)',
                                                        border: '1px solid rgba(59, 130, 246, 0.3)',
                                                        fontSize: '0.8rem',
                                                    }}
                                                >
                                                    <span style={{ color: 'var(--text-secondary)', marginRight: '4px' }}>#{tpl.id}</span>
                                                    {tpl.name}
                                                </span>
                                            ))}
                                        </div>
                                    ) : (
                                        <div style={{ color: 'var(--text-secondary)', fontSize: '0.82rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                            <Info size={14} /> 目前未被任何範本引用
                                        </div>
                                    )}
                                </div>

                                <div style={{
                                    backgroundColor: 'var(--bg-secondary)',
                                    border: '1px solid var(--border-color)',
                                    borderRadius: '10px',
                                    padding: '1rem',
                                }}>
                                    <div style={{
                                        display: 'flex', alignItems: 'center', gap: '6px',
                                        fontWeight: '600', fontSize: '0.9rem', marginBottom: '0.65rem'
                                    }}>
                                        <Send size={16} color="var(--success)" />
                                        發送紀錄使用情況
                                    </div>
                                    <div style={{ fontSize: '0.85rem', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                        <div>
                                            出現在發送紀錄次數：
                                            <strong style={{ marginLeft: '4px', color: 'var(--text-primary)' }}>
                                                {detail.send_usage?.count ?? 0} 次
                                            </strong>
                                        </div>
                                        <div style={{ color: 'var(--text-secondary)', fontSize: '0.8rem' }}>
                                            最近發送時間：{detail.send_usage?.last_sent_at ? formatDateTime(detail.send_usage.last_sent_at, true) : '尚無發送紀錄'}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                {/* Footer actions */}
                {detail && (
                    <div style={{
                        padding: '1rem 1.5rem',
                        borderTop: '1px solid var(--border-color)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '0.75rem',
                        backgroundColor: 'var(--modal-footer-bg)',
                        flexShrink: 0,
                    }}>
                        <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
                            <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => handleCopy('footer_url', detail.url)}
                                disabled={!detail.url}
                            >
                                {copiedKey === 'footer_url' ? <Check size={15} color="var(--success)" /> : <Copy size={15} />}
                                {copiedKey === 'footer_url' ? '已複製網址' : '複製網址'}
                            </Button>
                            <Button
                                variant="secondary"
                                size="sm"
                                onClick={handleDownload}
                                disabled={downloading}
                                title="以原始檔名下載"
                            >
                                <Download size={15} />
                                {downloading ? '準備下載...' : '下載'}
                            </Button>
                            <Button
                                variant="secondary"
                                size="sm"
                                onClick={handleRegeneratePreview}
                                disabled={regenerating}
                            >
                                <RefreshCw size={15} />
                                {regenerating ? '產生中...' : '重新產生預覽圖'}
                            </Button>
                        </div>

                        <div style={{ display: 'flex', gap: '0.6rem' }}>
                            <Button
                                variant="danger"
                                size="sm"
                                onClick={handleDelete}
                                disabled={deleting}
                            >
                                <Trash2 size={15} />
                                {deleting ? '刪除中...' : '刪除媒體'}
                            </Button>
                            <Button variant="secondary" size="sm" onClick={onClose}>
                                關閉
                            </Button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

const DetailRow = ({ label, value, mono = false }) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', alignItems: 'flex-start' }}>
        <span style={{ color: 'var(--text-secondary)', whiteSpace: 'nowrap', flexShrink: 0 }}>{label}</span>
        <span style={{
            color: 'var(--text-primary)',
            textAlign: 'right',
            wordBreak: 'break-all',
            fontFamily: mono ? 'monospace' : 'inherit',
            fontSize: mono ? '0.78rem' : 'inherit',
        }}>
            {value}
        </span>
    </div>
);

const FileStatusBadge = ({ exists, label }) => (
    <span style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        padding: '2px 8px',
        borderRadius: '999px',
        fontSize: '0.75rem',
        fontWeight: '600',
        backgroundColor: exists ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.14)',
        color: exists ? 'var(--success)' : 'var(--danger)',
    }}>
        {exists ? <CheckCircle size={12} /> : <XCircle size={12} />}
        {label}
    </span>
);

const UrlCopyRow = ({ label, url, copied, onCopy }) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
        <span style={{ color: 'var(--text-secondary)', minWidth: '96px', flexShrink: 0 }}>{label}</span>
        <code style={{
            flex: 1,
            minWidth: '180px',
            padding: '4px 8px',
            borderRadius: '6px',
            backgroundColor: 'var(--bg-primary)',
            border: '1px solid var(--border-color)',
            fontSize: '0.76rem',
            wordBreak: 'break-all',
            color: 'var(--text-primary)',
        }}>
            {url || '-'}
        </code>
        {url && (
            <button
                onClick={onCopy}
                style={{
                    padding: '4px 10px',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-primary)',
                    color: copied ? 'var(--success)' : 'var(--text-primary)',
                    fontSize: '0.76rem',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    flexShrink: 0,
                }}
            >
                {copied ? <Check size={13} /> : <Copy size={13} />}
                {copied ? '已複製' : '複製'}
            </button>
        )}
    </div>
);

export default MediaDetailModal;
