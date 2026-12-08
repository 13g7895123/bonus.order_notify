import React, { useState, useEffect } from 'react';
import { api } from '../services/api';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Input from '../components/ui/Input';
import { Save, MessageSquare, Key, User, Copy, Check, ExternalLink, Edit2, Image as ImageIcon, Globe, PlugZap, Trash2 } from 'lucide-react';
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

const Settings = () => {
    const { user } = useAuth();
    const [profile, setProfile] = useState(null);
    const [editName, setEditName] = useState('');
    const [isEditingName, setIsEditingName] = useState(false);
    const [channelSecret, setChannelSecret] = useState('');
    const [channelAccessToken, setChannelAccessToken] = useState('');
    const [currentPassword, setCurrentPassword] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [inviteCode, setInviteCode] = useState('');
    const [editQuota, setEditQuota] = useState('');
    const [isEditingQuota, setIsEditingQuota] = useState(false);
    const [saved, setSaved] = useState(false);
    const [passwordSaved, setPasswordSaved] = useState(false);
    const [nameSaved, setNameSaved] = useState(false);
    const [quotaSaved, setQuotaSaved] = useState(false);
    const [inviteCodeSaved, setInviteCodeSaved] = useState(false);
    const [error, setError] = useState('');
    const [copied, setCopied] = useState(false);
    const [mediaState, setMediaState] = useState(null);
    const [mediaInput, setMediaInput] = useState('');
    const [mediaMsg, setMediaMsg] = useState(null); // { type: 'success'|'error'|'neutral', text, testedUrl? }
    const [mediaBusy, setMediaBusy] = useState(''); // '' | 'test' | 'save' | 'clear'

    useEffect(() => {
        loadProfile();
        if (user?.role === 'admin') {
            loadInviteCode();
            loadMediaBaseUrl();
        }
    }, [user]);

    const loadProfile = async () => {
        try {
            const data = await api.users.me();
            setProfile(data);
            setEditName(data.name || '');
            setEditQuota(data.message_quota || 200);
        } catch (e) {
            console.error('Failed to load profile', e);
        }
    };

    const loadInviteCode = async () => {
        try {
            const data = await api.applications.getInviteCode();
            setInviteCode(data.invite_code || '');
        } catch (e) {
            console.error('Failed to load invite code', e);
        }
    };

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
        } catch (e) {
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
        } catch (e) {
            setMediaMsg({ type: 'error', text: '測試失敗' });
        } finally {
            setMediaBusy('');
        }
    };

    const isHttpsOrigin = window.location.protocol === 'https:';

    const handleSaveName = async () => {
        setError('');
        try {
            const res = await api.users.updateProfile({ name: editName });
            if (res.ok) {
                setNameSaved(true);
                setTimeout(() => setNameSaved(false), 2000);
                setIsEditingName(false);
                loadProfile();
            } else {
                const result = await res.json();
                setError(result.messages?.error || '儲存失敗');
            }
        } catch (e) {
            setError('儲存失敗');
        }
    };

    const handleSaveLineSettings = async () => {
        setError('');
        try {
            const data = {};
            if (channelSecret) data.line_channel_secret = channelSecret;
            if (channelAccessToken) data.line_channel_access_token = channelAccessToken;

            const res = await api.users.updateProfile(data);
            if (res.ok) {
                setSaved(true);
                setTimeout(() => setSaved(false), 2000);
                setChannelSecret('');
                setChannelAccessToken('');
                loadProfile();
            } else {
                const result = await res.json();
                setError(result.messages?.error || '儲存失敗');
            }
        } catch (e) {
            setError('儲存失敗');
        }
    };

    const handleChangePassword = async () => {
        setError('');
        if (newPassword !== confirmPassword) {
            setError('新密碼與確認密碼不一致');
            return;
        }
        if (newPassword.length < 4) {
            setError('新密碼至少需要 4 個字元');
            return;
        }

        try {
            const res = await api.users.updateProfile({
                current_password: currentPassword,
                password: newPassword
            });
            if (res.ok) {
                setPasswordSaved(true);
                setTimeout(() => setPasswordSaved(false), 2000);
                setCurrentPassword('');
                setNewPassword('');
                setConfirmPassword('');
            } else {
                const result = await res.json();
                setError(result.messages?.error || '密碼更新失敗');
            }
        } catch (e) {
            setError('密碼更新失敗');
        }
    };

    const handleSaveInviteCode = async () => {
        setError('');
        try {
            const result = await api.applications.updateInviteCode(inviteCode);
            if (result.success) {
                setInviteCodeSaved(true);
                setTimeout(() => setInviteCodeSaved(false), 2000);
            } else {
                setError(result.message || '儲存失敗');
            }
        } catch (e) {
            setError('儲存失敗');
        }
    };

    const copyWebhookUrl = async () => {
        if (!profile?.webhook_key) return;
        const baseUrl = window.location.origin.replace(':8080', ':8081');
        const url = `${baseUrl}/api/line/webhook?key=${profile.webhook_key}`;
        await navigator.clipboard.writeText(url);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    if (!profile) {
        return (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '50vh' }}>
                <div style={{ textAlign: 'center', color: 'var(--text-secondary)' }}>載入中...</div>
            </div>
        );
    }

    return (
        <div>
            <div className="flex justify-between items-center" style={{ marginBottom: '2rem' }}>
                <div>
                    <h1 style={{ fontSize: '2rem', fontWeight: 'bold' }}>個人設定</h1>
                    <p style={{ color: 'var(--text-secondary)' }}>管理您的帳號資訊、LINE Bot 設定與密碼。</p>
                </div>
            </div>

            {error && (
                <div style={{ padding: '1rem', backgroundColor: 'rgba(239, 68, 68, 0.1)', border: '1px solid var(--danger)', borderRadius: '8px', marginBottom: '1rem', color: 'var(--danger)' }}>
                    {error}
                </div>
            )}

            <div style={{ display: 'grid', gap: '2rem' }}>
                {/* Profile Info */}
                <Card title="帳號資訊">
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '1rem' }}>
                        <div>
                            <label style={{ display: 'block', marginBottom: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.9rem' }}>使用者名稱</label>
                            <div style={{ padding: '12px', backgroundColor: 'var(--bg-tertiary)', borderRadius: '8px', color: 'var(--text-primary)' }}>
                                {profile.username}
                            </div>
                        </div>
                        <div>
                            <label style={{ display: 'block', marginBottom: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.9rem' }}>顯示名稱</label>
                            {isEditingName ? (
                                <div style={{ display: 'flex', gap: '0.5rem' }}>
                                    <Input
                                        value={editName}
                                        onChange={(e) => setEditName(e.target.value)}
                                        style={{ marginBottom: 0, flex: 1 }}
                                    />
                                    <Button onClick={handleSaveName} variant="success">
                                        <Save size={16} />
                                    </Button>
                                    <Button onClick={() => { setIsEditingName(false); setEditName(profile.name); }} variant="secondary">
                                        取消
                                    </Button>
                                </div>
                            ) : (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                    <div style={{ padding: '12px', backgroundColor: 'var(--bg-tertiary)', borderRadius: '8px', color: 'var(--text-primary)', flex: 1 }}>
                                        {profile.name}
                                    </div>
                                    <Button onClick={() => setIsEditingName(true)} variant="secondary">
                                        <Edit2 size={16} />
                                    </Button>
                                </div>
                            )}
                            {nameSaved && <span style={{ color: 'var(--success)', fontSize: '0.85rem' }}>已儲存！</span>}
                        </div>
                        <div>
                            <label style={{ display: 'block', marginBottom: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.9rem' }}>角色</label>
                            <div style={{ padding: '12px', backgroundColor: 'var(--bg-tertiary)', borderRadius: '8px', color: 'var(--text-primary)' }}>
                                {profile.role === 'admin' ? '管理員' : '一般使用者'}
                            </div>
                        </div>
                        <div>
                            <label style={{ display: 'block', marginBottom: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.9rem' }}>每月配額</label>
                            {isEditingQuota ? (
                                <div style={{ display: 'flex', gap: '0.5rem' }}>
                                    <Input
                                        type="number"
                                        value={editQuota}
                                        onChange={(e) => setEditQuota(parseInt(e.target.value) || 0)}
                                        style={{ marginBottom: 0, flex: 1 }}
                                        min="0"
                                    />
                                    <Button onClick={async () => {
                                        setError('');
                                        try {
                                            const res = await api.users.updateProfile({ message_quota: editQuota });
                                            if (res.ok) {
                                                setQuotaSaved(true);
                                                setTimeout(() => setQuotaSaved(false), 2000);
                                                setIsEditingQuota(false);
                                                loadProfile();
                                            }
                                        } catch (e) {
                                            setError('儲存失敗');
                                        }
                                    }} variant="success">
                                        <Save size={16} />
                                    </Button>
                                    <Button onClick={() => { setIsEditingQuota(false); setEditQuota(profile.message_quota); }} variant="secondary">
                                        取消
                                    </Button>
                                </div>
                            ) : (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                    <div style={{ padding: '12px', backgroundColor: 'var(--bg-tertiary)', borderRadius: '8px', color: 'var(--text-primary)', flex: 1 }}>
                                        {profile.message_quota} 則
                                    </div>
                                    <Button onClick={() => setIsEditingQuota(true)} variant="secondary">
                                        <Edit2 size={16} />
                                    </Button>
                                </div>
                            )}
                            {quotaSaved && <span style={{ color: 'var(--success)', fontSize: '0.85rem' }}>已儲存！</span>}
                        </div>
                    </div>
                </Card>

                {/* Invite Code (Admin Only) */}
                {user?.role === 'admin' && (
                    <Card title="邀請碼設定">
                        <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', marginBottom: '1rem' }}>
                            新使用者需要輸入此邀請碼才能註冊帳號。
                        </p>
                        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-end' }}>
                            <div style={{ flex: 1 }}>
                                <Input
                                    label="邀請碼"
                                    value={inviteCode}
                                    onChange={(e) => setInviteCode(e.target.value)}
                                    placeholder="請輸入邀請碼"
                                    style={{ marginBottom: 0 }}
                                />
                            </div>
                            <Button onClick={handleSaveInviteCode}>
                                <Save size={18} /> 儲存
                            </Button>
                        </div>
                        {inviteCodeSaved && <span style={{ color: 'var(--success)', fontSize: '0.85rem', marginTop: '0.5rem', display: 'block' }}>邀請碼已更新！</span>}
                    </Card>
                )}

                {/* Media Base URL (Admin Only) */}
                {user?.role === 'admin' && (
                    <Card title={<span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}><ImageIcon size={20} /> 媒體公開網址（LINE 圖片／影片）</span>}>
                        <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', marginBottom: '1rem' }}>
                            LINE 必須透過公開的 https 網址下載範本中的圖片與影片。存檔後立即生效。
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
                )}

                {/* Webhook URL */}
                <Card title="您的 Webhook URL">
                    <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', marginBottom: '1rem' }}>
                        請將此 URL 設定到 LINE Developers Console 中的 Messaging API → Webhook URL
                    </p>
                    <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                        <code style={{
                            flex: 1,
                            display: 'block',
                            padding: '12px',
                            backgroundColor: 'var(--surface-sunken)',
                            borderRadius: '8px',
                            fontSize: '0.85rem',
                            wordBreak: 'break-all',
                            color: 'var(--text-primary)'
                        }}>
                            {window.location.origin.replace(':8080', ':8081')}/api/line/webhook?key={profile.webhook_key}
                        </code>
                        <Button onClick={copyWebhookUrl} variant="secondary">
                            {copied ? <><Check size={16} /> 已複製</> : <><Copy size={16} /> 複製</>}
                        </Button>
                    </div>
                </Card>

                {/* LINE Settings */}
                <Card title="LINE Bot 設定">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '1rem' }}>
                        <Key size={18} />
                        <span>LINE Bot 憑證狀態：</span>
                        {profile.has_line_config ? (
                            <span style={{ color: 'var(--success)' }}>✓ 已設定</span>
                        ) : (
                            <span style={{ color: 'var(--danger)' }}>✗ 未設定</span>
                        )}
                    </div>
                    <Input
                        label="Channel Secret（留空不變更）"
                        type="password"
                        value={channelSecret}
                        onChange={e => setChannelSecret(e.target.value)}
                        placeholder="請輸入 Channel Secret"
                    />
                    <Input
                        label="Channel Access Token（留空不變更）"
                        type="password"
                        value={channelAccessToken}
                        onChange={e => setChannelAccessToken(e.target.value)}
                        placeholder="請輸入 Channel Access Token"
                    />
                    <div className="flex justify-end gap-2 items-center" style={{ marginTop: '1rem' }}>
                        {saved && <span style={{ color: 'var(--success)' }}>已儲存！</span>}
                        <Button onClick={handleSaveLineSettings}>
                            <Save size={18} /> 儲存 LINE 設定
                        </Button>
                    </div>
                </Card>

                {/* Password Change */}
                <Card title="變更密碼">
                    <Input
                        label="目前密碼"
                        type="password"
                        value={currentPassword}
                        onChange={e => setCurrentPassword(e.target.value)}
                        placeholder="請輸入目前的密碼"
                    />
                    <Input
                        label="新密碼"
                        type="password"
                        value={newPassword}
                        onChange={e => setNewPassword(e.target.value)}
                        placeholder="請輸入新密碼（至少 4 個字元）"
                    />
                    <Input
                        label="確認新密碼"
                        type="password"
                        value={confirmPassword}
                        onChange={e => setConfirmPassword(e.target.value)}
                        placeholder="請再次輸入新密碼"
                    />
                    <div className="flex justify-end gap-2 items-center" style={{ marginTop: '1rem' }}>
                        {passwordSaved && <span style={{ color: 'var(--success)' }}>密碼已更新！</span>}
                        <Button onClick={handleChangePassword}>
                            <Key size={18} /> 變更密碼
                        </Button>
                    </div>
                </Card>
            </div>
        </div>
    );
};

export default Settings;
