import React, { useState, useEffect, useRef, useCallback } from 'react';
import { api } from '../services/api';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Input from '../components/ui/Input';
import {
    Plus, Trash2, Edit2, Table, Upload, Play, Image as ImageIcon,
    Film, GripVertical, X, FolderOpen, AlertCircle, ArrowLeft, ArrowRight, Eye
} from 'lucide-react';
import MediaPreviewModal from '../components/MediaPreviewModal';

const MAX_MEDIA_COUNT = 4;
const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const VIDEO_MAX_BYTES = 200 * 1024 * 1024;
const ACCEPTED_MIMES = new Set(['image/jpeg', 'image/png', 'video/mp4']);

const EMPTY_TEMPLATE = { id: null, name: '', content: '', variables: {}, media: [] };

const formatBytes = (bytes) => {
    const n = Number(bytes || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
};

const validateMediaFile = (file) => {
    const type = (file.type || '').toLowerCase();
    const ext = (file.name || '').split('.').pop()?.toLowerCase() || '';

    let resolvedKind = null;
    if (type === 'image/jpeg' || type === 'image/png') {
        resolvedKind = 'image';
    } else if (type === 'video/mp4') {
        resolvedKind = 'video';
    } else if (!type && (ext === 'jpg' || ext === 'jpeg' || ext === 'png')) {
        resolvedKind = 'image';
    } else if (!type && ext === 'mp4') {
        resolvedKind = 'video';
    }

    if (!resolvedKind || (type && !ACCEPTED_MIMES.has(type))) {
        return `「${file.name}」格式不支援，僅接受 JPG、PNG 圖片或 MP4 影片。`;
    }

    const maxBytes = resolvedKind === 'video' ? VIDEO_MAX_BYTES : IMAGE_MAX_BYTES;
    if (file.size > maxBytes) {
        return resolvedKind === 'video'
            ? `「${file.name}」超過影片 200MB 上限（目前 ${formatBytes(file.size)}）。`
            : `「${file.name}」超過圖片 10MB 上限（目前 ${formatBytes(file.size)}）。`;
    }

    if (file.size <= 0) {
        return `「${file.name}」檔案內容為空，無法上傳。`;
    }

    return null;
};

const MediaThumb = ({ item, size = 48 }) => {
    const src = item.preview_url || item.url;
    const isVideo = item.type === 'video';

    return (
        <div style={{
            position: 'relative',
            width: `${size}px`,
            height: `${size}px`,
            borderRadius: '6px',
            overflow: 'hidden',
            backgroundColor: 'var(--bg-primary)',
            border: '1px solid var(--border-color)',
            flexShrink: 0
        }}>
            {src ? (
                <img
                    src={src}
                    alt={item.original_name || (isVideo ? '影片縮圖' : '圖片縮圖')}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                />
            ) : (
                <div style={{
                    width: '100%', height: '100%', display: 'flex',
                    alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)'
                }}>
                    {isVideo ? <Film size={18} /> : <ImageIcon size={18} />}
                </div>
            )}
            {isVideo && (
                <div style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: 'rgba(15, 23, 42, 0.35)'
                }}>
                    <div style={{
                        width: Math.max(20, Math.round(size * 0.42)),
                        height: Math.max(20, Math.round(size * 0.42)),
                        borderRadius: '50%',
                        backgroundColor: 'rgba(0, 0, 0, 0.72)',
                        border: '1px solid rgba(255, 255, 255, 0.6)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: 'white'
                    }}>
                        <Play size={Math.max(10, Math.round(size * 0.22))} fill="white" />
                    </div>
                </div>
            )}
        </div>
    );
};

const PreviewTrigger = ({ onOpen, label, children, style }) => (
    <div
        role="button"
        tabIndex={0}
        title={label}
        aria-label={label}
        onClick={(e) => { e.stopPropagation(); onOpen(); }}
        onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                onOpen();
            }
        }}
        style={{ cursor: 'zoom-in', ...style }}
    >
        {children}
    </div>
);

const Templates = () => {
    const [templates, setTemplates] = useState([]);
    const [isEditing, setIsEditing] = useState(false);
    const [currentTemplate, setCurrentTemplate] = useState(EMPTY_TEMPLATE);
    const [detectedVars, setDetectedVars] = useState([]);

    // Media upload & library state
    const [uploadingState, setUploadingState] = useState(null); // { name, progress }
    const [mediaError, setMediaError] = useState('');
    const [formError, setFormError] = useState('');
    const [saving, setSaving] = useState(false);
    const [dragIndex, setDragIndex] = useState(null);
    const [dragOverIndex, setDragOverIndex] = useState(null);

    const [showLibrary, setShowLibrary] = useState(false);
    const [libraryMedia, setLibraryMedia] = useState([]);
    const [loadingLibrary, setLoadingLibrary] = useState(false);
    const [deletingMediaId, setDeletingMediaId] = useState(null);
    const [mediaPreview, setMediaPreview] = useState(null); // { items, index }

    const openMediaPreview = (items, index) => setMediaPreview({ items: Array.isArray(items) ? items : [], index });

    const fileInputRef = useRef(null);

    const loadTemplates = useCallback(async () => {
        const data = await api.templates.list();
        const parsed = (Array.isArray(data) ? data : []).map(t => {
            let vars = {};
            try {
                vars = typeof t.variables === 'string' ? JSON.parse(t.variables) : (t.variables || {});
            } catch {
                vars = {};
            }
            return {
                ...t,
                content: t.content || '',
                variables: vars || {},
                media: Array.isArray(t.media) ? t.media : []
            };
        });
        setTemplates(parsed);
    }, []);

    useEffect(() => {
        loadTemplates();
    }, [loadTemplates]);

    // Auto-detect variables when content changes
    useEffect(() => {
        if (!isEditing) return;

        const regex = /\{\{(.*?)\}\}/g;
        const found = [];
        let match;
        const text = currentTemplate.content || '';
        while ((match = regex.exec(text)) !== null) {
            const varName = match[1].trim();
            if (varName !== 'name' && !found.includes(varName)) {
                found.push(varName);
            }
        }
        setDetectedVars(found);
    }, [currentTemplate.content, isEditing]);

    const loadLibrary = async () => {
        setLoadingLibrary(true);
        setMediaError('');
        try {
            const items = await api.media.list();
            setLibraryMedia(items);
        } catch (err) {
            setMediaError(err.message || '無法載入媒體庫');
        } finally {
            setLoadingLibrary(false);
        }
    };

    const resetEditor = () => {
        setIsEditing(false);
        setCurrentTemplate(EMPTY_TEMPLATE);
        setMediaError('');
        setFormError('');
        setUploadingState(null);
        setShowLibrary(false);
    };

    const handleCreateNew = () => {
        setCurrentTemplate(EMPTY_TEMPLATE);
        setMediaError('');
        setFormError('');
        setShowLibrary(false);
        setIsEditing(true);
    };

    const handleEdit = (tmpl) => {
        setCurrentTemplate({
            ...tmpl,
            content: tmpl.content || '',
            variables: tmpl.variables || {},
            media: Array.isArray(tmpl.media) ? tmpl.media : []
        });
        setMediaError('');
        setFormError('');
        setShowLibrary(false);
        setIsEditing(true);
    };

    const handleDelete = async (id) => {
        if (confirm('確定要刪除此範本嗎？')) {
            await api.templates.delete(id);
            loadTemplates();
        }
    };

    const handleMediaFilesChange = async (e) => {
        const files = Array.from(e.target.files || []);
        if (fileInputRef.current) fileInputRef.current.value = '';
        if (files.length === 0) return;

        setMediaError('');
        setFormError('');

        const currentCount = currentTemplate.media.length;
        const remainingSlots = MAX_MEDIA_COUNT - currentCount;
        if (remainingSlots <= 0) {
            setMediaError(`每個範本最多只能附加 ${MAX_MEDIA_COUNT} 個媒體。`);
            return;
        }

        const filesToUpload = files.slice(0, remainingSlots);
        if (files.length > remainingSlots) {
            setMediaError(`最多只能附加 ${MAX_MEDIA_COUNT} 個媒體，僅上傳前 ${remainingSlots} 個檔案。`);
        }

        for (const file of filesToUpload) {
            const validationError = validateMediaFile(file);
            if (validationError) {
                setMediaError(validationError);
                continue;
            }

            setUploadingState({ name: file.name, progress: 0 });
            try {
                const uploaded = await api.media.upload(file, (percent) => {
                    setUploadingState({ name: file.name, progress: percent });
                });
                if (uploaded && uploaded.id) {
                    setCurrentTemplate(prev => {
                        if (prev.media.length >= MAX_MEDIA_COUNT) return prev;
                        if (prev.media.some(m => Number(m.id) === Number(uploaded.id))) return prev;
                        return { ...prev, media: [...prev.media, uploaded] };
                    });
                    if (showLibrary) {
                        setLibraryMedia(prev => [uploaded, ...prev.filter(m => Number(m.id) !== Number(uploaded.id))]);
                    }
                }
            } catch (err) {
                setMediaError(err.message || `「${file.name}」上傳失敗`);
            } finally {
                setUploadingState(null);
            }
        }
    };

    const handleRemoveMediaFromTemplate = (mediaId) => {
        setCurrentTemplate(prev => ({
            ...prev,
            media: prev.media.filter(m => Number(m.id) !== Number(mediaId))
        }));
    };

    const handleAttachFromLibrary = (item) => {
        setMediaError('');
        setFormError('');
        setCurrentTemplate(prev => {
            if (prev.media.some(m => Number(m.id) === Number(item.id))) {
                return prev;
            }
            if (prev.media.length >= MAX_MEDIA_COUNT) {
                setMediaError(`每個範本最多只能附加 ${MAX_MEDIA_COUNT} 個媒體。`);
                return prev;
            }
            return { ...prev, media: [...prev.media, item] };
        });
    };

    const handleDeleteFromLibrary = async (item) => {
        if (!confirm(`確定要永久刪除「${item.original_name || `媒體 #${item.id}`}」嗎？`)) return;
        setDeletingMediaId(item.id);
        setMediaError('');
        try {
            await api.media.remove(item.id);
            setLibraryMedia(prev => prev.filter(m => Number(m.id) !== Number(item.id)));
            setCurrentTemplate(prev => ({
                ...prev,
                media: prev.media.filter(m => Number(m.id) !== Number(item.id))
            }));
        } catch (err) {
            setMediaError(err.message || '刪除媒體失敗');
        } finally {
            setDeletingMediaId(null);
        }
    };

    const moveMediaItem = (fromIndex, toIndex) => {
        if (fromIndex === toIndex || toIndex < 0) return;
        setCurrentTemplate(prev => {
            if (toIndex >= prev.media.length) return prev;
            const next = [...prev.media];
            const [moved] = next.splice(fromIndex, 1);
            next.splice(toIndex, 0, moved);
            return { ...prev, media: next };
        });
    };

    const handleDragStart = (index) => {
        setDragIndex(index);
    };

    const handleDragOver = (e, index) => {
        e.preventDefault();
        if (dragOverIndex !== index) {
            setDragOverIndex(index);
        }
    };

    const handleDrop = (e, dropIndex) => {
        e.preventDefault();
        if (dragIndex !== null && dragIndex !== dropIndex) {
            moveMediaItem(dragIndex, dropIndex);
        }
        setDragIndex(null);
        setDragOverIndex(null);
    };

    const handleDragEnd = () => {
        setDragIndex(null);
        setDragOverIndex(null);
    };

    const handleSave = async () => {
        setFormError('');
        const trimmedName = (currentTemplate.name || '').trim();
        const hasText = (currentTemplate.content || '').trim().length > 0;
        const hasMedia = currentTemplate.media.length > 0;

        if (!trimmedName) {
            setFormError('請輸入範本名稱。');
            return;
        }
        if (!hasText && !hasMedia) {
            setFormError('文字可留空，但範本至少要有文字或一個媒體。');
            return;
        }
        if (currentTemplate.media.length > MAX_MEDIA_COUNT) {
            setFormError(`每個範本最多只能附加 ${MAX_MEDIA_COUNT} 個媒體。`);
            return;
        }

        const cleanVariables = {};
        detectedVars.forEach(v => {
            cleanVariables[v] = currentTemplate.variables[v] || '';
        });

        const payload = {
            name: trimmedName,
            content: currentTemplate.content || '',
            variables: cleanVariables,
            media: currentTemplate.media.map(m => Number(m.id))
        };

        setSaving(true);
        try {
            const res = currentTemplate.id
                ? await api.templates.update(currentTemplate.id, payload)
                : await api.templates.create(payload);

            if (!res.ok) {
                const errData = await res.json().catch(() => null);
                const msg = errData?.messages?.error
                    || (errData?.messages && Object.values(errData.messages).join('、'))
                    || errData?.message
                    || '儲存範本失敗';
                setFormError(msg);
                return;
            }

            await loadTemplates();
            resetEditor();
        } catch (err) {
            setFormError(err.message || '儲存範本失敗');
        } finally {
            setSaving(false);
        }
    };

    const hasText = (currentTemplate.content || '').trim().length > 0;
    const textCount = hasText ? 1 : 0;
    const mediaCount = currentTemplate.media.length;
    const totalMessageCount = textCount + mediaCount;
    const attachedIds = new Set(currentTemplate.media.map(m => Number(m.id)));

    return (
        <div>
            <div className="flex justify-between items-center" style={{ marginBottom: '2rem' }}>
                <div>
                    <h1 style={{ fontSize: '2rem', fontWeight: 'bold' }}>通知範本</h1>
                    <p style={{ color: 'var(--text-secondary)' }}>設計您的通知訊息內容、變數對應與圖片／影片媒體。</p>
                </div>
                {!isEditing && (
                    <Button onClick={handleCreateNew}>
                        <Plus size={18} /> 新增範本
                    </Button>
                )}
            </div>

            {isEditing ? (
                <Card title={currentTemplate.id ? '編輯範本' : '新增範本'}>
                    <Input
                        label="範本名稱"
                        value={currentTemplate.name}
                        onChange={e => setCurrentTemplate({ ...currentTemplate, name: e.target.value })}
                        placeholder="例如: 訂單出貨通知"
                    />
                    <Input
                        label="內容 (使用 {{variable}} 作為動態變數；若已附加媒體，文字可留空)"
                        multiline
                        value={currentTemplate.content}
                        onChange={e => setCurrentTemplate({ ...currentTemplate, content: e.target.value })}
                        placeholder="哈囉 {{name}}, ..."
                    />

                    {/* Media Section */}
                    <div style={{
                        marginTop: '1.25rem',
                        padding: '1.25rem',
                        border: '1px solid var(--border-color)',
                        borderRadius: '10px',
                        backgroundColor: 'rgba(255, 255, 255, 0.02)'
                    }}>
                        <div style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: '0.75rem',
                            marginBottom: '0.85rem'
                        }}>
                            <div>
                                <h4 style={{ fontSize: '0.95rem', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <ImageIcon size={16} /> 媒體（圖片 / 影片）
                                </h4>
                                <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                                    支援 JPG / PNG（上限 10MB）與 MP4 影片（上限 200MB，系統自動擷取預覽圖），最多 4 個，可拖曳調整順序。
                                </p>
                            </div>
                            <div style={{
                                padding: '4px 10px',
                                borderRadius: '999px',
                                fontSize: '0.8rem',
                                fontWeight: '600',
                                backgroundColor: totalMessageCount === 0
                                    ? 'rgba(239, 68, 68, 0.12)'
                                    : 'rgba(59, 130, 246, 0.12)',
                                color: totalMessageCount === 0 ? 'var(--danger)' : 'var(--accent-primary)',
                                border: `1px solid ${totalMessageCount === 0 ? 'rgba(239, 68, 68, 0.35)' : 'rgba(59, 130, 246, 0.3)'}`
                            }}>
                                文字 {textCount} ＋ 媒體 {mediaCount}/4 ＝ {totalMessageCount} / 5 則（文字＋媒體合計 ≤ 5 則）
                            </div>
                        </div>

                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center', marginBottom: '1rem' }}>
                            <input
                                ref={fileInputRef}
                                type="file"
                                accept="image/jpeg,image/png,video/mp4"
                                multiple
                                onChange={handleMediaFilesChange}
                                style={{ display: 'none' }}
                            />
                            <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={Boolean(uploadingState) || mediaCount >= MAX_MEDIA_COUNT}
                                onClick={() => fileInputRef.current?.click()}
                                style={{
                                    opacity: (Boolean(uploadingState) || mediaCount >= MAX_MEDIA_COUNT) ? 0.55 : 1,
                                    cursor: (Boolean(uploadingState) || mediaCount >= MAX_MEDIA_COUNT) ? 'not-allowed' : 'pointer'
                                }}
                            >
                                <Upload size={15} />
                                {mediaCount >= MAX_MEDIA_COUNT ? '已達 4 個上限' : '上傳圖片 / 影片'}
                            </Button>

                            <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={() => {
                                    const nextOpen = !showLibrary;
                                    setShowLibrary(nextOpen);
                                    if (nextOpen) loadLibrary();
                                }}
                            >
                                <FolderOpen size={15} /> {showLibrary ? '收合媒體庫' : '從媒體庫選擇'}
                            </Button>
                        </div>

                        {uploadingState && (
                            <div style={{
                                marginBottom: '1rem',
                                padding: '0.75rem',
                                borderRadius: '8px',
                                backgroundColor: 'rgba(59, 130, 246, 0.08)',
                                border: '1px solid rgba(59, 130, 246, 0.25)'
                            }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', marginBottom: '6px' }}>
                                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '70%' }}>
                                        正在上傳：{uploadingState.name}
                                    </span>
                                    <span style={{ fontWeight: '600', color: 'var(--accent-primary)' }}>
                                        {uploadingState.progress >= 100
                                            ? '100%（後端處理預覽圖中...）'
                                            : `${uploadingState.progress}%`}
                                    </span>
                                </div>
                                <div style={{
                                    height: '6px',
                                    borderRadius: '999px',
                                    backgroundColor: 'rgba(255, 255, 255, 0.1)',
                                    overflow: 'hidden'
                                }}>
                                    <div style={{
                                        height: '100%',
                                        width: `${uploadingState.progress}%`,
                                        backgroundColor: 'var(--accent-primary)',
                                        transition: 'width 0.15s ease'
                                    }} />
                                </div>
                            </div>
                        )}

                        {mediaError && (
                            <div style={{
                                marginBottom: '1rem',
                                padding: '0.7rem 0.9rem',
                                borderRadius: '6px',
                                backgroundColor: 'rgba(239, 68, 68, 0.12)',
                                border: '1px solid rgba(239, 68, 68, 0.35)',
                                color: 'var(--danger)',
                                fontSize: '0.84rem',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '8px'
                            }}>
                                <AlertCircle size={16} style={{ flexShrink: 0 }} />
                                <span>{mediaError}</span>
                            </div>
                        )}

                        {/* Attached Media List (Draggable) */}
                        {currentTemplate.media.length > 0 ? (
                            <div style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(auto-fill, minmax(185px, 1fr))',
                                gap: '0.85rem'
                            }}>
                                {currentTemplate.media.map((item, idx) => {
                                    const isDragging = dragIndex === idx;
                                    const isDragOver = dragOverIndex === idx && dragIndex !== idx;
                                    return (
                                        <div
                                            key={item.id}
                                            draggable
                                            onDragStart={() => handleDragStart(idx)}
                                            onDragOver={(e) => handleDragOver(e, idx)}
                                            onDrop={(e) => handleDrop(e, idx)}
                                            onDragEnd={handleDragEnd}
                                            style={{
                                                borderRadius: '8px',
                                                border: isDragOver
                                                    ? '2px dashed var(--accent-primary)'
                                                    : '1px solid var(--border-color)',
                                                backgroundColor: 'var(--bg-primary)',
                                                padding: '0.6rem',
                                                opacity: isDragging ? 0.45 : 1,
                                                cursor: 'grab',
                                                display: 'flex',
                                                flexDirection: 'column',
                                                gap: '0.5rem'
                                            }}
                                        >
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                <span style={{
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '4px',
                                                    fontSize: '0.75rem',
                                                    color: 'var(--text-secondary)',
                                                    fontWeight: '600'
                                                }}>
                                                    <GripVertical size={14} /> #{idx + 1} {item.type === 'video' ? '影片' : '圖片'}
                                                </span>
                                                <button
                                                    type="button"
                                                    onClick={() => handleRemoveMediaFromTemplate(item.id)}
                                                    title="從範本移除"
                                                    style={{
                                                        color: 'var(--danger)',
                                                        padding: '2px 4px',
                                                        borderRadius: '4px',
                                                        display: 'flex',
                                                        alignItems: 'center'
                                                    }}
                                                >
                                                    <X size={15} />
                                                </button>
                                            </div>

                                            <PreviewTrigger
                                                onOpen={() => openMediaPreview(currentTemplate.media, idx)}
                                                label={`預覽${item.original_name ? `：${item.original_name}` : ''}`}
                                                style={{ position: 'relative', width: '100%', aspectRatio: '16 / 10', borderRadius: '6px', overflow: 'hidden', backgroundColor: 'var(--bg-secondary)' }}
                                            >
                                                <img
                                                    src={item.preview_url || item.url}
                                                    alt={item.original_name || '媒體預覽'}
                                                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                                                />
                                                {item.type === 'video' && (
                                                    <div style={{
                                                        position: 'absolute',
                                                        inset: 0,
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        backgroundColor: 'rgba(15, 23, 42, 0.35)'
                                                    }}>
                                                        <div style={{
                                                            width: '36px',
                                                            height: '36px',
                                                            borderRadius: '50%',
                                                            backgroundColor: 'rgba(0, 0, 0, 0.72)',
                                                            border: '1px solid rgba(255, 255, 255, 0.65)',
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'center',
                                                            color: 'white'
                                                        }}>
                                                            <Play size={18} fill="white" />
                                                        </div>
                                                    </div>
                                                )}
                                            </PreviewTrigger>

                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '4px' }}>
                                                <div
                                                    title={item.original_name || ''}
                                                    style={{
                                                        fontSize: '0.75rem',
                                                        color: 'var(--text-secondary)',
                                                        overflow: 'hidden',
                                                        textOverflow: 'ellipsis',
                                                        whiteSpace: 'nowrap',
                                                        flex: 1
                                                    }}
                                                >
                                                    {item.original_name || `媒體 #${item.id}`}
                                                </div>
                                                <div style={{ display: 'flex', gap: '2px', flexShrink: 0 }}>
                                                    <button
                                                        type="button"
                                                        disabled={idx === 0}
                                                        onClick={() => moveMediaItem(idx, idx - 1)}
                                                        title="往前移動"
                                                        style={{
                                                            padding: '2px 4px',
                                                            borderRadius: '4px',
                                                            color: idx === 0 ? 'var(--border-color)' : 'var(--text-secondary)',
                                                            cursor: idx === 0 ? 'not-allowed' : 'pointer'
                                                        }}
                                                    >
                                                        <ArrowLeft size={13} />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        disabled={idx === currentTemplate.media.length - 1}
                                                        onClick={() => moveMediaItem(idx, idx + 1)}
                                                        title="往後移動"
                                                        style={{
                                                            padding: '2px 4px',
                                                            borderRadius: '4px',
                                                            color: idx === currentTemplate.media.length - 1 ? 'var(--border-color)' : 'var(--text-secondary)',
                                                            cursor: idx === currentTemplate.media.length - 1 ? 'not-allowed' : 'pointer'
                                                        }}
                                                    >
                                                        <ArrowRight size={13} />
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        ) : (
                            <div style={{
                                padding: '1rem',
                                borderRadius: '8px',
                                border: '1px dashed var(--border-color)',
                                textAlign: 'center',
                                color: 'var(--text-secondary)',
                                fontSize: '0.84rem'
                            }}>
                                尚未附加媒體，可點擊上方按鈕上傳圖片／影片或從媒體庫選取。
                            </div>
                        )}

                        {/* Media Library Drawer */}
                        {showLibrary && (
                            <div style={{
                                marginTop: '1rem',
                                paddingTop: '1rem',
                                borderTop: '1px solid var(--border-color)'
                            }}>
                                <div style={{ fontSize: '0.85rem', fontWeight: '600', marginBottom: '0.6rem', color: 'var(--text-secondary)' }}>
                                    已上傳媒體庫（點擊加入範本，未使用的檔案可永久刪除）
                                </div>
                                {loadingLibrary ? (
                                    <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', padding: '0.5rem 0' }}>載入中...</div>
                                ) : libraryMedia.length === 0 ? (
                                    <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', padding: '0.5rem 0' }}>媒體庫目前沒有檔案。</div>
                                ) : (
                                    <div style={{
                                        display: 'grid',
                                        gridTemplateColumns: 'repeat(auto-fill, minmax(270px, 1fr))',
                                        gap: '0.65rem',
                                        maxHeight: '240px',
                                        overflowY: 'auto'
                                    }}>
                                        {libraryMedia.map((item, libIdx) => {
                                            const isAttached = attachedIds.has(Number(item.id));
                                            return (
                                                <div key={item.id} style={{
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    gap: '0.6rem',
                                                    padding: '0.5rem',
                                                    borderRadius: '6px',
                                                    border: `1px solid ${isAttached ? 'var(--accent-primary)' : 'var(--border-color)'}`,
                                                    backgroundColor: isAttached ? 'rgba(59, 130, 246, 0.08)' : 'var(--bg-primary)'
                                                }}>
                                                    <PreviewTrigger
                                                        onOpen={() => openMediaPreview(libraryMedia, libIdx)}
                                                        label="預覽"
                                                        style={{ flexShrink: 0 }}
                                                    >
                                                        <MediaThumb item={item} size={44} />
                                                    </PreviewTrigger>
                                                    <div style={{ flex: 1, minWidth: 0 }}>
                                                        <div style={{
                                                            fontSize: '0.78rem',
                                                            fontWeight: '500',
                                                            overflow: 'hidden',
                                                            textOverflow: 'ellipsis',
                                                            whiteSpace: 'nowrap'
                                                        }} title={item.original_name || ''}>
                                                            {item.original_name || `媒體 #${item.id}`}
                                                        </div>
                                                        <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>
                                                            {item.type === 'video' ? '影片' : '圖片'} · {formatBytes(item.size_bytes)}
                                                        </div>
                                                    </div>
                                                    <div style={{ display: 'flex', gap: '4px', flexShrink: 0 }}>
                                                        <button
                                                            type="button"
                                                            onClick={() => openMediaPreview(libraryMedia, libIdx)}
                                                            title="預覽"
                                                            style={{
                                                                padding: '4px 8px',
                                                                borderRadius: '4px',
                                                                fontSize: '0.74rem',
                                                                fontWeight: '600',
                                                                border: '1px solid var(--border-color)',
                                                                backgroundColor: 'var(--bg-secondary)',
                                                                color: 'var(--text-primary)',
                                                                display: 'inline-flex',
                                                                alignItems: 'center',
                                                                gap: '3px',
                                                                cursor: 'pointer'
                                                            }}
                                                        >
                                                            <Eye size={12} /> 預覽
                                                        </button>
                                                        <button
                                                            type="button"
                                                            disabled={isAttached || mediaCount >= MAX_MEDIA_COUNT}
                                                            onClick={() => handleAttachFromLibrary(item)}
                                                            style={{
                                                                padding: '4px 8px',
                                                                borderRadius: '4px',
                                                                fontSize: '0.74rem',
                                                                fontWeight: '600',
                                                                backgroundColor: isAttached ? 'rgba(16, 185, 129, 0.15)' : 'var(--accent-primary)',
                                                                color: isAttached ? 'var(--success)' : 'white',
                                                                opacity: (!isAttached && mediaCount >= MAX_MEDIA_COUNT) ? 0.5 : 1,
                                                                cursor: (isAttached || mediaCount >= MAX_MEDIA_COUNT) ? 'default' : 'pointer'
                                                            }}
                                                        >
                                                            {isAttached ? '已選' : '加入'}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            disabled={deletingMediaId === item.id}
                                                            onClick={() => handleDeleteFromLibrary(item)}
                                                            title="永久刪除檔案"
                                                            style={{
                                                                padding: '4px',
                                                                borderRadius: '4px',
                                                                color: 'var(--danger)',
                                                                cursor: deletingMediaId === item.id ? 'wait' : 'pointer'
                                                            }}
                                                        >
                                                            <Trash2 size={14} />
                                                        </button>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    {detectedVars.length > 0 && (
                        <div style={{ marginTop: '1.5rem', padding: '1rem', border: '1px solid var(--border-color)', borderRadius: '8px', backgroundColor: 'rgba(255,255,255,0.02)' }}>
                            <h4 style={{ fontSize: '0.9rem', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <Table size={16} /> Excel 欄位對應設定
                            </h4>
                            <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '1rem' }}>
                                設定每個變數預設對應的 Excel 標題名稱。當匯入包含此標題的 Excel 時，系統將自動取值。
                            </p>
                            <div style={{ display: 'grid', gap: '1rem' }}>
                                {detectedVars.map(v => (
                                    <div key={v}>
                                        <label style={{ display: 'block', marginBottom: '0.4rem', fontSize: '0.85rem' }}>變數 <code>{`{{${v}}}`}</code> 對應 Excel 欄位：</label>
                                        <input
                                            type="text"
                                            value={currentTemplate.variables[v] || ''}
                                            onChange={e => setCurrentTemplate(prev => ({
                                                ...prev,
                                                variables: { ...prev.variables, [v]: e.target.value }
                                            }))}
                                            placeholder={`輸入 Excel 標題 (例如: ${v === 'price' ? '金額' : v})`}
                                            style={{
                                                width: '100%',
                                                padding: '10px',
                                                backgroundColor: 'var(--bg-primary)',
                                                border: '1px solid var(--border-color)',
                                                borderRadius: '6px',
                                                color: 'var(--text-primary)',
                                                outline: 'none'
                                            }}
                                        />
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {formError && (
                        <div style={{
                            marginTop: '1rem',
                            padding: '0.75rem 1rem',
                            borderRadius: '6px',
                            backgroundColor: 'rgba(239, 68, 68, 0.12)',
                            border: '1px solid rgba(239, 68, 68, 0.35)',
                            color: 'var(--danger)',
                            fontSize: '0.85rem',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px'
                        }}>
                            <AlertCircle size={16} style={{ flexShrink: 0 }} />
                            <span>{formError}</span>
                        </div>
                    )}

                    <div className="flex gap-2 justify-end" style={{ marginTop: '1.5rem' }}>
                        <Button variant="secondary" onClick={resetEditor} disabled={saving}>取消</Button>
                        <Button onClick={handleSave} disabled={saving || Boolean(uploadingState)}>
                            {saving ? '儲存中...' : '儲存範本'}
                        </Button>
                    </div>
                </Card>
            ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '1.5rem' }}>
                    {templates.map(tmpl => {
                        const mediaList = Array.isArray(tmpl.media) ? tmpl.media : [];
                        const hasContent = (tmpl.content || '').trim().length > 0;
                        return (
                            <Card key={tmpl.id} style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                                <div className="flex justify-between items-start" style={{ marginBottom: '0.75rem' }}>
                                    <div>
                                        <h3 style={{ fontSize: '1.25rem', fontWeight: '600' }}>{tmpl.name}</h3>
                                        {mediaList.length > 0 && (
                                            <span style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '4px',
                                                marginTop: '4px',
                                                padding: '2px 8px',
                                                borderRadius: '999px',
                                                fontSize: '0.74rem',
                                                fontWeight: '600',
                                                backgroundColor: 'rgba(59, 130, 246, 0.12)',
                                                color: 'var(--accent-primary)'
                                            }}>
                                                <ImageIcon size={12} /> 含 {mediaList.length} 個媒體
                                            </span>
                                        )}
                                    </div>
                                    <div className="flex gap-2">
                                        <button onClick={() => handleEdit(tmpl)} style={{ padding: '8px', color: 'var(--text-secondary)', borderRadius: '4px', cursor: 'pointer' }}><Edit2 size={18} /></button>
                                        <button onClick={() => handleDelete(tmpl.id)} style={{ padding: '8px', color: 'var(--danger)', borderRadius: '4px', cursor: 'pointer' }}><Trash2 size={18} /></button>
                                    </div>
                                </div>

                                <div style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', whiteSpace: 'pre-wrap', flex: 1, marginBottom: '1rem' }}>
                                    {hasContent ? tmpl.content : <span style={{ fontStyle: 'italic', opacity: 0.7 }}>（僅媒體訊息，無文字）</span>}
                                </div>

                                {mediaList.length > 0 && (
                                    <div style={{
                                        display: 'flex',
                                        flexWrap: 'wrap',
                                        gap: '6px',
                                        marginBottom: '0.9rem'
                                    }}>
                                        {mediaList.map((m, mIdx) => (
                                            <PreviewTrigger
                                                key={m.id}
                                                onOpen={() => openMediaPreview(mediaList, mIdx)}
                                                label={`預覽${m.original_name ? `：${m.original_name}` : ''}`}
                                            >
                                                <MediaThumb item={m} size={52} />
                                            </PreviewTrigger>
                                        ))}
                                    </div>
                                )}

                                {tmpl.variables && Object.keys(tmpl.variables).length > 0 && (
                                    <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '0.8rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                                        <strong>變數設定：</strong>
                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '4px' }}>
                                            {Object.entries(tmpl.variables).map(([k, v]) => (
                                                <span key={k} style={{ background: 'rgba(255,255,255,0.05)', padding: '2px 6px', borderRadius: '4px' }}>
                                                    {k} &rarr; {v || '(未設定)'}
                                                </span>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </Card>
                        );
                    })}
                </div>
            )}

            {mediaPreview && (
                <MediaPreviewModal
                    items={mediaPreview.items}
                    initialIndex={mediaPreview.index}
                    onClose={() => setMediaPreview(null)}
                />
            )}
        </div>
    );
};

export default Templates;
