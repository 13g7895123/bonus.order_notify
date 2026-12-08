import React, { useState, useEffect } from 'react';
import { api } from '../services/api';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Input from '../components/ui/Input';
import { Save, Image as ImageIcon, Globe, PlugZap, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

// 與後端 MediaService::normalizeBaseUrl 相同的規則（以後端為準）
// 回傳 { value } 或 { error }；空字串代表清除
const normalizeMediaBaseUrl = (input) => {
    const value = (input || '').trim().replace(/\/+$/, '');
    if (value === '') return { value: '' };
    if (value.length > 255) return { error: '網址長度不可超過 255 個字元' };
    if (!/^https:\/\//i.test(value)) return { error: '網址必須以 https:// 開頭' };
    let url;
    try {
        url = new URL(value);
    } catch {
        return { error: '網址格式不正確' };
    }
    if (!url.hostname) return { error: '網址缺少網域（host）' };
    const authority = value.slice('https://'.length).split('/')[0];
    if (authority.includes('@') || url.username || url.password) return { error: '網址不可包含帳號密碼（user:pass@）' };
    if (value.includes('?')) return { error: '網址不可包含查詢參數（?）' };
    if (value.includes('#')) return { error: '網址不可包含錨點（#）' };
    return { value };
};

const MEDIA_SOURCE_LABELS = {
    settings: { text: '設定頁', color: 'var(--success)' },
    env: { text: '環境變數', color: 'var(--text-secondary)' },
    none: { text: '未設定', color: 'var(--danger)' },
};

const MEDIA_MSG_COLORS = {
    success: 'var(--success)',
    error: 'var(--danger)',
    neutral: 'var(--text-secondary)',
};

const SystemSettings = () => {
    const { user } = useAuth();
    const isAdmin = user?.role === 'admin' && !user?.impersonating;
    const [mediaState, setMediaState] = useState(null);
    const [mediaInput, setMediaInput] = useState('');
    const [mediaMsg, setMediaMsg] = useState(null); // { type: 'success'|'error'|'neutral', text, testedUrl? }
    const [mediaBusy, setMediaBusy] = useState(''); // '' | 'test' | 'save' | 'clear'

    useEffect(() => {
        if (isAdmin) {
            loadMediaBaseUrl();
        }
    }, [isAdmin]);

    const loadMediaBaseUrl = async () => {
        try {
            const data = await api.settings.mediaBaseUrl.get();
            if (data && typeof data.source === 'string') {
                setMediaState(data);
                setMediaInput(data.value || '');
            } else {
                setMediaMsg({ type: 'error', text: data?.messages?.error || '無法載入媒體公開網址設定' });
            }
        } catch (e) {
            console.error('Failed to load media base url', e);
            setMediaMsg({ type: 'error', text: '無法載入媒體公開網址設定' });
        }
    };

    const readError = async (res, fallback) => {
        try {
            const result = await res.json();
            return result?.messages?.error || result?.message || fallback;
        } catch {
            return fallback;
        }
    };

    const submitMediaBaseUrl = async (value, kind) => {
        setMediaBusy(kind);
        setMediaMsg(null);
        try {
            const res = await api.settings.mediaBaseUrl.save(value);
            if (res.ok) {
                const data = await res.json();
                setMediaState(data);
                setMediaInput(data.value || '');
                setMediaMsg({
                    type: 'success',
                    text: kind === 'clear'
                        ? '已清除設定頁的值，改用環境變數'
                        : '已套用，之後發送立即使用新網址',
                });
            } else {
                setMediaMsg({ type: 'error', text: await readError(res, '儲存失敗') });
            }
        } catch {
            setMediaMsg({ type: 'error', text: '儲存失敗' });
        } finally {
            setMediaBusy('');
        }
    };

    const handleSaveMediaBaseUrl = async () => {
        const { value, error: invalid } = normalizeMediaBaseUrl(mediaInput);
        if (invalid) {
            setMediaMsg({ type: 'error', text: invalid });
            return;
        }
        if (value === '') {
            if (mediaState?.value) {
                handleClearMediaBaseUrl();
            } else {
                setMediaMsg({ type: 'error', text: '請輸入媒體公開網址（必須為 https://）' });
            }
            return;
        }
        setMediaInput(value);
        await submitMediaBaseUrl(value, 'save');
    };

    const handleClearMediaBaseUrl = async () => {
        if (!window.confirm('確定要清除設定頁的媒體公開網址，改用環境變數嗎？')) return;
        await submitMediaBaseUrl('', 'clear');
    };

    const handleTestMediaBaseUrl = async () => {
        const { value, error: invalid } = normalizeMediaBaseUrl(mediaInput);
        if (invalid) {
            setMediaMsg({ type: 'error', text: invalid });
            return;
        }
        setMediaBusy('test');
        setMediaMsg(null);
        try {
            // 輸入框空白時不帶參數，測試目前生效中的網址
            const res = await api.settings.mediaBaseUrl.test(value === '' ? undefined : value);
            if (res.ok) {
                const data = await res.json();
                const type = data.ok === true ? 'success' : data.ok === false ? 'error' : 'neutral';
                const statusInfo = data.status ? `（HTTP ${data.status}${data.content_type ? `，${data.content_type}` : ''}）` : '';
                setMediaMsg({
                    type,
                    text: (data.message || (data.ok ? '測試成功' : '測試失敗')) + (data.ok === false ? statusInfo : ''),
                    testedUrl: data.tested_url,
                });
            } else {
                setMediaMsg({ type: 'error', text: await readError(res, '測試失敗') });
            }
        } catch {
            setMediaMsg({ type: 'error', text: '測試失敗' });
        } finally {
            setMediaBusy('');
        }
    };

    const isHttpsOrigin = window.location.protocol === 'https:';

    if (!isAdmin) {
        return (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '50vh' }}>
                <div style={{ textAlign: 'center', color: 'var(--text-secondary)' }}>只有管理員可以使用此頁面</div>
            </div>
        );
    }

    return (
        <div>
            <div className="flex justify-between items-center" style={{ marginBottom: '2rem' }}>
                <div>
                    <h1 style={{ fontSize: '2rem', fontWeight: 'bold' }}>系統設定</h1>
                    <p style={{ color: 'var(--text-secondary)' }}>以下設定套用到所有使用者</p>
                </div>
            </div>

            <div style={{ display: 'grid', gap: '2rem' }}>
                {/* Media Base URL */}
                <Card title={<span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}><ImageIcon size={20} /> 媒體公開網址（LINE 圖片／影片）</span>}>
                    <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', marginBottom: '1rem' }}>
                        此為全系統共用設定，會套用到所有使用者的發送。LINE 必須透過公開的 https 網址下載範本中的圖片與影片。存檔後立即生效。
                    </p>

                    {/* 目前狀態 */}
                    <div style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        gap: '0.5rem',
                        padding: '12px',
                        backgroundColor: 'var(--surface-sunken)',
                        borderRadius: '8px',
                        marginBottom: '1rem',
                        fontSize: '0.9rem',
                    }}>
                        <span style={{ color: 'var(--text-secondary)' }}>目前生效：</span>
                        {mediaState ? (
                            <>
                                <code style={{ color: 'var(--text-primary)', wordBreak: 'break-all' }}>
                                    {mediaState.effective || '（無）'}
                                </code>
                                {(() => {
                                    const label = MEDIA_SOURCE_LABELS[mediaState.source] || MEDIA_SOURCE_LABELS.none;
                                    return (
                                        <span style={{
                                            color: label.color,
                                            border: '1px solid currentColor',
                                            borderRadius: '999px',
                                            padding: '1px 10px',
                                            fontSize: '0.8rem',
                                            fontWeight: 600,
                                            whiteSpace: 'nowrap',
                                        }}>
                                            {label.text}
                                        </span>
                                    );
                                })()}
                            </>
                        ) : (
                            <span style={{ color: 'var(--text-secondary)' }}>載入中...</span>
                        )}
                    </div>

                    <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                        <div style={{ flex: 1, minWidth: '240px' }}>
                            <Input
                                label="媒體公開網址"
                                value={mediaInput}
                                onChange={(e) => setMediaInput(e.target.value)}
                                placeholder={mediaState?.env_value || 'https://你的網域'}
                                style={{ marginBottom: 0 }}
                            />
                        </div>
                        <span
                            title={isHttpsOrigin ? `填入 ${window.location.origin}` : '目前網域不是 https（例如本機開發），無法使用'}
                            style={{ display: 'inline-flex' }}
                        >
                            <Button
                                variant="secondary"
                                onClick={() => setMediaInput(window.location.origin)}
                                disabled={!isHttpsOrigin}
                                style={!isHttpsOrigin ? { opacity: 0.5, cursor: 'not-allowed', pointerEvents: 'none' } : undefined}
                            >
                                <Globe size={16} /> 使用目前網域
                            </Button>
                        </span>
                    </div>

                    {mediaMsg && (
                        <div style={{
                            marginTop: '1rem',
                            padding: '12px',
                            borderRadius: '8px',
                            border: `1px solid ${MEDIA_MSG_COLORS[mediaMsg.type]}`,
                            backgroundColor: 'var(--surface-sunken)',
                            color: MEDIA_MSG_COLORS[mediaMsg.type],
                            fontSize: '0.9rem',
                        }}>
                            <div>{mediaMsg.text}</div>
                            {mediaMsg.testedUrl && (
                                <div style={{ marginTop: '0.25rem', color: 'var(--text-secondary)', wordBreak: 'break-all' }}>
                                    測試網址：<code>{mediaMsg.testedUrl}</code>
                                </div>
                            )}
                        </div>
                    )}

                    <div className="flex justify-end gap-2 items-center" style={{ marginTop: '1rem', flexWrap: 'wrap' }}>
                        {mediaState?.value && (
                            <Button
                                variant="danger"
                                onClick={handleClearMediaBaseUrl}
                                disabled={!!mediaBusy}
                                style={mediaBusy ? { opacity: 0.6, cursor: 'not-allowed' } : undefined}
                            >
                                <Trash2 size={16} /> {mediaBusy === 'clear' ? '清除中...' : '清除（改用環境變數）'}
                            </Button>
                        )}
                        <Button
                            variant="secondary"
                            onClick={handleTestMediaBaseUrl}
                            disabled={!!mediaBusy}
                            style={mediaBusy ? { opacity: 0.6, cursor: 'not-allowed' } : undefined}
                        >
                            <PlugZap size={16} /> {mediaBusy === 'test' ? '測試中...' : '測試連線'}
                        </Button>
                        <Button
                            onClick={handleSaveMediaBaseUrl}
                            disabled={!!mediaBusy}
                            style={mediaBusy ? { opacity: 0.6, cursor: 'not-allowed' } : undefined}
                        >
                            <Save size={18} /> {mediaBusy === 'save' ? '儲存中...' : '儲存並套用'}
                        </Button>
                    </div>
                </Card>
            </div>
        </div>
    );
};

export default SystemSettings;
