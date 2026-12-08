import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Swal from '../utils/swal';
import {
    HardDrive, Image as ImageIcon, Film, Database, RefreshCw, Search, Filter,
    Trash2, Eye, CheckCircle, AlertTriangle, XCircle, ChevronLeft, ChevronRight,
    Users, ShieldAlert, FileWarning, FolderX, RotateCcw
} from 'lucide-react';
import { api } from '../services/api';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import MediaThumbnail from '../components/MediaThumbnail';
import MediaDetailModal from '../components/MediaDetailModal';
import { formatBytes, formatDateTime } from '../utils/format';

const DEFAULT_FILTERS = {
    user_id: '',
    type: '',
    date_from: '',
    date_to: '',
    keyword: '',
    referenced: '',
    status: '',
    sort: 'created_at',
    order: 'desc',
};

const MAX_BATCH_DELETE = 100;

const escapeHtml = (str) => String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const buildPageNumbers = (current, total) => {
    if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
    const pages = [1];
    if (current > 3) pages.push('...');
    const start = Math.max(2, current - 1);
    const end = Math.min(total - 1, current + 1);
    for (let p = start; p <= end; p += 1) pages.push(p);
    if (current < total - 2) pages.push('...');
    pages.push(total);
    return pages;
};

const MediaManagement = () => {
    const [activeTab, setActiveTab] = useState('list');

    // Stats state
    const [stats, setStats] = useState(null);
    const [statsLoading, setStatsLoading] = useState(true);
    const [statsError, setStatsError] = useState('');

    // List & Filter state
    const [filters, setFilters] = useState(DEFAULT_FILTERS);
    const [keywordInput, setKeywordInput] = useState('');
    const [page, setPage] = useState(1);
    const [listData, setListData] = useState({ items: [], total: 0, page: 1, limit: 20 });
    const [listLoading, setListLoading] = useState(true);
    const [listError, setListError] = useState('');
    const [selectedIds, setSelectedIds] = useState([]);
    const [batchDeleting, setBatchDeleting] = useState(false);

    // Detail modal state
    const [detailMediaId, setDetailMediaId] = useState(null);

    // Integrity check state
    const [integrityData, setIntegrityData] = useState(null);
    const [integrityLoading, setIntegrityLoading] = useState(false);
    const [integrityError, setIntegrityError] = useState('');
    const [selectedOrphans, setSelectedOrphans] = useState([]);
    const [deletingOrphans, setDeletingOrphans] = useState(false);

    const loadStats = useCallback(async () => {
        setStatsLoading(true);
        setStatsError('');
        try {
            const data = await api.adminMedia.stats();
            setStats(data);
        } catch (err) {
            setStatsError(err.message || '載入統計資料失敗');
        } finally {
            setStatsLoading(false);
        }
    }, []);

    const loadList = useCallback(async (targetPage, activeFilters) => {
        setListLoading(true);
        setListError('');
        try {
            const data = await api.adminMedia.list({
                ...activeFilters,
                page: targetPage,
            });
            setListData({
                items: Array.isArray(data?.items) ? data.items : [],
                total: Number(data?.total ?? 0),
                page: Number(data?.page ?? targetPage),
                limit: Number(data?.limit ?? 20),
            });
            setPage(Number(data?.page ?? targetPage));
            setSelectedIds([]);
        } catch (err) {
            setListError(err.message || '載入媒體列表失敗');
        } finally {
            setListLoading(false);
        }
    }, []);

    const loadIntegrity = useCallback(async () => {
        setIntegrityLoading(true);
        setIntegrityError('');
        try {
            const data = await api.adminMedia.integrity();
            setIntegrityData({
                missing: Array.isArray(data?.missing) ? data.missing : [],
                orphans: Array.isArray(data?.orphans) ? data.orphans : [],
                scanned_files: Number(data?.scanned_files ?? 0),
            });
            setSelectedOrphans([]);
        } catch (err) {
            setIntegrityError(err.message || '一致性檢查失敗');
        } finally {
            setIntegrityLoading(false);
        }
    }, []);

    useEffect(() => {
        loadStats();
    }, [loadStats]);

    useEffect(() => {
        loadList(page, filters);
    }, [loadList, page, filters]);

    const handleSwitchTab = (tab) => {
        setActiveTab(tab);
        if (tab === 'integrity' && !integrityData && !integrityLoading) {
            loadIntegrity();
        }
    };

    const handleRefreshAll = () => {
        loadStats();
        if (activeTab === 'list') {
            loadList(page, filters);
        } else {
            loadIntegrity();
        }
    };

    const updateFilter = (key, value) => {
        setFilters(prev => ({ ...prev, [key]: value }));
        setPage(1);
    };

    const handleKeywordSubmit = (e) => {
        e.preventDefault();
        updateFilter('keyword', keywordInput.trim());
    };

    const handleClearFilters = () => {
        setKeywordInput('');
        setFilters(DEFAULT_FILTERS);
        setPage(1);
    };

    const handleToggleUserFilter = (userId) => {
        const nextId = String(userId);
        setFilters(prev => ({
            ...prev,
            user_id: prev.user_id === nextId ? '' : nextId,
        }));
        setPage(1);
    };

    const items = listData.items;
    const totalPages = Math.max(1, Math.ceil((listData.total || 0) / (listData.limit || 20)));
    const allCurrentSelected = items.length > 0 && items.every(item => selectedIds.includes(item.id));

    const toggleSelectAll = () => {
        if (allCurrentSelected) {
            setSelectedIds([]);
        } else {
            setSelectedIds(items.map(item => item.id).slice(0, MAX_BATCH_DELETE));
        }
    };

    const toggleSelectItem = (id) => {
        setSelectedIds(prev => (
            prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
        ));
    };

    const handleBatchDelete = async () => {
        if (selectedIds.length === 0) return;
        if (selectedIds.length > MAX_BATCH_DELETE) {
            Swal.fire({
                icon: 'warning',
                title: '超過單次上限',
                text: `單次批次刪除最多支援 ${MAX_BATCH_DELETE} 筆，請減少勾選數量。`,
            });
            return;
        }

        const selectedItems = items.filter(item => selectedIds.includes(item.id));
        const referencedCount = selectedItems.filter(item => Number(item.template_count) > 0).length;

        let force = false;
        if (referencedCount > 0) {
            const choice = await Swal.fire({
                icon: 'warning',
                title: '批次刪除確認',
                html: `<div style="text-align:left;font-size:0.9rem;">
                    <p>已選取 <strong>${selectedIds.length}</strong> 筆媒體，其中 <strong>${referencedCount}</strong> 筆正被範本引用。</p>
                    <p style="margin-top:8px;color:var(--text-secondary);font-size:0.84rem;">
                        若選擇「強制刪除全部」，系統會從可移除的範本中移出該媒體（若範本移除後文字與媒體皆為空仍會拒絕）；若選擇「僅刪未引用」，被引用的項目將回報失敗並保留。
                    </p>
                </div>`,
                showDenyButton: true,
                showCancelButton: true,
                confirmButtonText: '強制刪除全部',
                denyButtonText: '僅刪未引用',
                cancelButtonText: '取消',
                confirmButtonColor: 'var(--danger-strong)',
                denyButtonColor: 'var(--accent-primary)',
            });
            if (choice.isDismissed) return;
            force = choice.isConfirmed;
        } else {
            const confirmRes = await Swal.fire({
                icon: 'warning',
                title: '批次刪除確認',
                text: `確定要刪除選取的 ${selectedIds.length} 筆媒體檔案嗎？此操作將永久移除資料庫紀錄與磁碟檔案。`,
                showCancelButton: true,
                confirmButtonText: '確認刪除',
                cancelButtonText: '取消',
                confirmButtonColor: 'var(--danger)',
            });
            if (!confirmRes.isConfirmed) return;
        }

        setBatchDeleting(true);
        try {
            const res = await api.adminMedia.batchDelete(selectedIds, force);
            const results = Array.isArray(res?.results) ? res.results : [];
            const succeeded = results.filter(r => r.success);
            const failed = results.filter(r => !r.success);

            const failedHtml = failed.length > 0
                ? `<div style="margin-top:10px;text-align:left;max-height:180px;overflow-y:auto;font-size:0.82rem;background:rgba(239,68,68,0.08);padding:8px 10px;border-radius:6px;">
                    <div style="font-weight:600;color:var(--danger);margin-bottom:4px;">失敗項目（${failed.length} 筆）：</div>
                    ${failed.map(f => `<div>#${escapeHtml(f.id)}：${escapeHtml(f.error || '刪除失敗')}</div>`).join('')}
                </div>`
                : '';

            await Swal.fire({
                icon: failed.length === 0 ? 'success' : (succeeded.length > 0 ? 'warning' : 'error'),
                title: '批次刪除完成',
                html: `<div style="font-size:0.9rem;">
                    <div>成功：<strong>${succeeded.length}</strong> 筆，失敗：<strong>${failed.length}</strong> 筆</div>
                    ${failedHtml}
                </div>`,
            });

            setSelectedIds([]);
            loadStats();
            loadList(page, filters);
            if (integrityData) loadIntegrity();
        } catch (err) {
            Swal.fire({
                icon: 'error',
                title: '批次刪除失敗',
                text: err.message || '未知錯誤',
            });
        } finally {
            setBatchDeleting(false);
        }
    };

    const handleOrphanToggleAll = () => {
        const orphans = integrityData?.orphans || [];
        if (orphans.length === 0) return;
        if (selectedOrphans.length === orphans.length) {
            setSelectedOrphans([]);
        } else {
            setSelectedOrphans(orphans.map(o => o.path));
        }
    };

    const handleOrphanToggle = (path) => {
        setSelectedOrphans(prev => (
            prev.includes(path) ? prev.filter(p => p !== path) : [...prev, path]
        ));
    };

    const handleDeleteOrphans = async () => {
        if (selectedOrphans.length === 0) return;
        const orphanMap = new Map((integrityData?.orphans || []).map(o => [o.path, o]));
        const totalSelectedBytes = selectedOrphans.reduce((sum, p) => sum + Number(orphanMap.get(p)?.size_bytes || 0), 0);

        const confirmRes = await Swal.fire({
            icon: 'warning',
            title: '確認清除孤兒檔？',
            html: `<div style="font-size:0.9rem;">
                確定要刪除選取的 <strong>${selectedOrphans.length}</strong> 個孤兒檔案嗎？
                <div style="margin-top:6px;color:var(--text-secondary);">預計釋放空間：${escapeHtml(formatBytes(totalSelectedBytes))}</div>
            </div>`,
            showCancelButton: true,
            confirmButtonText: '確認清除',
            cancelButtonText: '取消',
            confirmButtonColor: 'var(--danger)',
        });
        if (!confirmRes.isConfirmed) return;

        setDeletingOrphans(true);
        try {
            const res = await api.adminMedia.deleteOrphans(selectedOrphans);
            const results = Array.isArray(res?.results) ? res.results : [];
            const succeeded = results.filter(r => r.success);
            const failed = results.filter(r => !r.success);

            const failedHtml = failed.length > 0
                ? `<div style="margin-top:10px;text-align:left;max-height:180px;overflow-y:auto;font-size:0.82rem;background:rgba(239,68,68,0.08);padding:8px 10px;border-radius:6px;">
                    ${failed.map(f => `<div><code>${escapeHtml(f.path)}</code>：${escapeHtml(f.error || '清除失敗')}</div>`).join('')}
                </div>`
                : '';

            await Swal.fire({
                icon: failed.length === 0 ? 'success' : (succeeded.length > 0 ? 'warning' : 'error'),
                title: '清除孤兒檔完成',
                html: `<div style="font-size:0.9rem;">
                    <div>成功清除：<strong>${succeeded.length}</strong> 個，失敗：<strong>${failed.length}</strong> 個</div>
                    ${failedHtml}
                </div>`,
            });

            setSelectedOrphans([]);
            loadIntegrity();
            loadStats();
        } catch (err) {
            Swal.fire({
                icon: 'error',
                title: '清除孤兒檔失敗',
                text: err.message || '未知錯誤',
            });
        } finally {
            setDeletingOrphans(false);
        }
    };

    // Disk usage computation
    const diskTotal = Number(stats?.disk?.total_bytes ?? 0);
    const diskFree = Number(stats?.disk?.free_bytes ?? 0);
    const diskUsed = Math.max(0, diskTotal - diskFree);
    const diskUsedPct = diskTotal > 0 ? Math.min(100, Math.max(0, (diskUsed / diskTotal) * 100)) : 0;
    const diskBarColor = diskUsedPct >= 90 ? 'var(--danger)' : diskUsedPct >= 75 ? 'var(--warning)' : 'var(--accent-primary)';

    const byUser = useMemo(() => (Array.isArray(stats?.by_user) ? stats.by_user : []), [stats]);
    const hasActiveFilter = Object.entries(filters).some(([k, v]) => v !== DEFAULT_FILTERS[k]);
    const pageNumbers = buildPageNumbers(page, totalPages);

    const orphanTotalBytes = useMemo(
        () => (integrityData?.orphans || []).reduce((sum, o) => sum + Number(o.size_bytes || 0), 0),
        [integrityData]
    );

    const integrityIssuesCount = integrityData
        ? (integrityData.missing?.length || 0) + (integrityData.orphans?.length || 0)
        : 0;

    return (
        <div>
            {/* Page Header */}
            <div style={{
                marginBottom: '1.5rem',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                flexWrap: 'wrap',
                gap: '1rem',
            }}>
                <div>
                    <h1 style={{ fontSize: '1.85rem', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                        <HardDrive size={28} color="var(--accent-primary)" /> 媒體管理
                    </h1>
                    <p style={{ color: 'var(--text-secondary)', marginTop: '4px' }}>
                        跨使用者檢視與管理媒體檔案、磁碟使用率及檔案一致性檢查
                    </p>
                </div>
                <Button variant="secondary" size="sm" onClick={handleRefreshAll}>
                    <RefreshCw size={15} /> 重新整理
                </Button>
            </div>

            {/* Tabs */}
            <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1.5rem', flexWrap: 'wrap' }}>
                <TabButton
                    active={activeTab === 'list'}
                    onClick={() => handleSwitchTab('list')}
                    icon={<Database size={16} />}
                    label="媒體總覽與列表"
                />
                <TabButton
                    active={activeTab === 'integrity'}
                    onClick={() => handleSwitchTab('integrity')}
                    icon={<ShieldAlert size={16} />}
                    label="一致性檢查"
                    badge={integrityData ? integrityIssuesCount : null}
                    badgeDanger={integrityIssuesCount > 0}
                />
            </div>

            {activeTab === 'list' ? (
                <>
                    {/* Stats Overview Cards */}
                    {statsError && (
                        <Card style={{ borderColor: 'rgba(239,68,68,0.4)', marginBottom: '1.5rem' }}>
                            <div style={{ color: 'var(--danger)', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.9rem' }}>
                                <AlertTriangle size={16} /> 統計資訊載入失敗：{statsError}
                            </div>
                        </Card>
                    )}

                    <div style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                        gap: '1rem',
                        marginBottom: '1.5rem',
                    }}>
                        <StatCard
                            icon={<Database size={20} color="var(--accent-primary)" />}
                            label="媒體總數"
                            value={statsLoading ? '...' : `${stats?.total_count ?? 0} 筆`}
                            sub={stats ? `共佔用 ${formatBytes(stats.total_bytes)}` : ''}
                        />
                        <StatCard
                            icon={<ImageIcon size={20} color="var(--success)" />}
                            label="圖片 / 影片數量"
                            value={statsLoading ? '...' : `${stats?.image_count ?? 0} / ${stats?.video_count ?? 0}`}
                            sub="圖片張數 / 影片部數"
                        />
                        <StatCard
                            icon={<Film size={20} color="var(--warning)" />}
                            label="媒體總容量"
                            value={statsLoading ? '...' : formatBytes(stats?.total_bytes)}
                            sub="所有使用者媒體合計"
                        />
                        <div className="glass" style={{
                            padding: '1.15rem 1.25rem',
                            borderRadius: '12px',
                            backgroundColor: 'var(--card-bg)',
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'space-between',
                            gap: '0.5rem',
                        }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', fontWeight: '600' }}>
                                    磁碟可用空間
                                </span>
                                <HardDrive size={18} color={diskBarColor} />
                            </div>
                            <div style={{ fontSize: '1.35rem', fontWeight: '700' }}>
                                {statsLoading ? '...' : formatBytes(diskFree)}
                            </div>
                            <div>
                                <div style={{
                                    width: '100%',
                                    height: '8px',
                                    borderRadius: '999px',
                                    backgroundColor: 'var(--surface-raised)',
                                    overflow: 'hidden',
                                    marginBottom: '5px',
                                }}>
                                    <div style={{
                                        width: `${diskUsedPct}%`,
                                        height: '100%',
                                        backgroundColor: diskBarColor,
                                        borderRadius: '999px',
                                        transition: 'width 0.3s ease',
                                    }} />
                                </div>
                                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                                    {diskTotal > 0
                                        ? `已使用 ${diskUsedPct.toFixed(1)}%（總計 ${formatBytes(diskTotal)}）`
                                        : '無法取得磁碟總容量'}
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Per-user Usage Ranking */}
                    {byUser.length > 0 && (
                        <Card style={{ marginBottom: '1.5rem' }}>
                            <div style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                marginBottom: '0.85rem',
                                flexWrap: 'wrap',
                                gap: '0.5rem',
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: '700', fontSize: '0.95rem' }}>
                                    <Users size={17} color="var(--accent-primary)" />
                                    使用者用量排行（點擊可篩選）
                                </div>
                                {filters.user_id && (
                                    <button
                                        onClick={() => updateFilter('user_id', '')}
                                        style={{
                                            fontSize: '0.78rem',
                                            color: 'var(--accent-primary)',
                                            padding: '2px 8px',
                                            borderRadius: '6px',
                                            border: '1px solid rgba(59, 130, 246, 0.35)',
                                        }}
                                    >
                                        取消使用者篩選
                                    </button>
                                )}
                            </div>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                                {byUser.map((u, idx) => {
                                    const active = filters.user_id === String(u.user_id);
                                    return (
                                        <button
                                            key={u.user_id}
                                            onClick={() => handleToggleUserFilter(u.user_id)}
                                            title={`@${u.username} · ${u.count} 筆 · ${formatBytes(u.bytes)}`}
                                            style={{
                                                padding: '6px 12px',
                                                borderRadius: '20px',
                                                border: '1px solid',
                                                borderColor: active ? 'var(--accent-primary)' : 'var(--border-color)',
                                                backgroundColor: active ? 'var(--accent-primary)' : 'var(--surface-soft)',
                                                color: active ? '#fff' : 'var(--text-primary)',
                                                fontSize: '0.8rem',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '6px',
                                                transition: 'all 0.15s',
                                            }}
                                        >
                                            <span style={{
                                                fontSize: '0.72rem',
                                                fontWeight: '700',
                                                color: active ? 'rgba(255,255,255,0.85)' : 'var(--text-secondary)',
                                            }}>
                                                #{idx + 1}
                                            </span>
                                            <span style={{ fontWeight: '600' }}>
                                                {u.name || u.username}
                                            </span>
                                            <span style={{
                                                fontSize: '0.74rem',
                                                padding: '1px 7px',
                                                borderRadius: '10px',
                                                backgroundColor: active ? 'rgba(255,255,255,0.2)' : 'rgba(59, 130, 246, 0.14)',
                                                color: active ? '#fff' : 'var(--accent-primary)',
                                            }}>
                                                {u.count} 筆 · {formatBytes(u.bytes)}
                                            </span>
                                        </button>
                                    );
                                })}
                            </div>
                        </Card>
                    )}

                    {/* Filter Bar */}
                    <Card style={{ marginBottom: '1.5rem' }}>
                        <form onSubmit={handleKeywordSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                <Filter size={16} style={{ color: 'var(--text-secondary)', flexShrink: 0 }} />
                                <div style={{ position: 'relative', flex: '1 1 220px', minWidth: '180px' }}>
                                    <input
                                        type="text"
                                        value={keywordInput}
                                        onChange={e => setKeywordInput(e.target.value)}
                                        placeholder="搜尋原始檔名關鍵字..."
                                        style={{ ...filterInputStyle, width: '100%', paddingLeft: '32px' }}
                                    />
                                    <Search
                                        size={14}
                                        style={{
                                            position: 'absolute',
                                            left: '10px',
                                            top: '50%',
                                            transform: 'translateY(-50%)',
                                            color: 'var(--text-secondary)',
                                            pointerEvents: 'none',
                                        }}
                                    />
                                </div>

                                <select
                                    value={filters.user_id}
                                    onChange={e => updateFilter('user_id', e.target.value)}
                                    style={filterSelectStyle}
                                    aria-label="擁有者篩選"
                                >
                                    <option value="">全部擁有者</option>
                                    {byUser.map(u => (
                                        <option key={u.user_id} value={String(u.user_id)}>
                                            {u.name || u.username} (@{u.username})
                                        </option>
                                    ))}
                                    {filters.user_id && !byUser.some(u => String(u.user_id) === filters.user_id) && (
                                        <option value={filters.user_id}>使用者 #{filters.user_id}</option>
                                    )}
                                </select>

                                <select
                                    value={filters.type}
                                    onChange={e => updateFilter('type', e.target.value)}
                                    style={filterSelectStyle}
                                    aria-label="類型篩選"
                                >
                                    <option value="">全部類型</option>
                                    <option value="image">圖片 (image)</option>
                                    <option value="video">影片 (video)</option>
                                </select>

                                <select
                                    value={filters.referenced}
                                    onChange={e => updateFilter('referenced', e.target.value)}
                                    style={filterSelectStyle}
                                    aria-label="引用狀態篩選"
                                >
                                    <option value="">全部引用狀態</option>
                                    <option value="1">已被範本引用</option>
                                    <option value="0">未被範本引用</option>
                                </select>

                                <select
                                    value={filters.status}
                                    onChange={e => updateFilter('status', e.target.value)}
                                    style={filterSelectStyle}
                                    aria-label="檔案狀態篩選"
                                >
                                    <option value="">全部檔案狀態</option>
                                    <option value="ok">正常 (ok)</option>
                                    <option value="missing">缺檔 (missing)</option>
                                </select>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                                    <span>上傳日期</span>
                                    <input
                                        type="date"
                                        value={filters.date_from}
                                        onChange={e => updateFilter('date_from', e.target.value)}
                                        style={filterInputStyle}
                                        aria-label="開始日期"
                                    />
                                    <span>~</span>
                                    <input
                                        type="date"
                                        value={filters.date_to}
                                        onChange={e => updateFilter('date_to', e.target.value)}
                                        style={filterInputStyle}
                                        aria-label="結束日期"
                                    />
                                </div>

                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                                    <span>排序</span>
                                    <select
                                        value={filters.sort}
                                        onChange={e => updateFilter('sort', e.target.value)}
                                        style={filterSelectStyle}
                                        aria-label="排序欄位"
                                    >
                                        <option value="created_at">上傳時間</option>
                                        <option value="size_bytes">檔案大小</option>
                                    </select>
                                    <select
                                        value={filters.order}
                                        onChange={e => updateFilter('order', e.target.value)}
                                        style={filterSelectStyle}
                                        aria-label="排序方向"
                                    >
                                        <option value="desc">降冪（新→舊 / 大→小）</option>
                                        <option value="asc">升冪（舊→新 / 小→大）</option>
                                    </select>
                                </div>

                                <div style={{ display: 'flex', gap: '0.5rem', marginLeft: 'auto' }}>
                                    {hasActiveFilter && (
                                        <Button type="button" variant="secondary" size="sm" onClick={handleClearFilters}>
                                            <RotateCcw size={14} /> 清除篩選
                                        </Button>
                                    )}
                                    <Button type="submit" size="sm">
                                        <Search size={14} /> 搜尋
                                    </Button>
                                </div>
                            </div>
                        </form>
                    </Card>

                    {/* Batch Action Bar */}
                    {selectedIds.length > 0 && (
                        <div style={{
                            marginBottom: '1rem',
                            padding: '0.75rem 1.1rem',
                            borderRadius: '10px',
                            backgroundColor: 'rgba(239, 68, 68, 0.1)',
                            border: '1px solid rgba(239, 68, 68, 0.35)',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: '0.75rem',
                        }}>
                            <div style={{ fontSize: '0.88rem', fontWeight: '600' }}>
                                已選取 <span style={{ color: 'var(--danger)' }}>{selectedIds.length}</span> 筆媒體
                                <span style={{ color: 'var(--text-secondary)', fontWeight: '400', marginLeft: '8px', fontSize: '0.8rem' }}>
                                    （單次最多 {MAX_BATCH_DELETE} 筆）
                                </span>
                            </div>
                            <div style={{ display: 'flex', gap: '0.5rem' }}>
                                <Button variant="secondary" size="sm" onClick={() => setSelectedIds([])}>
                                    取消選取
                                </Button>
                                <Button
                                    variant="danger"
                                    size="sm"
                                    onClick={handleBatchDelete}
                                    disabled={batchDeleting}
                                >
                                    <Trash2 size={14} />
                                    {batchDeleting ? '刪除中...' : `批次刪除 (${selectedIds.length})`}
                                </Button>
                            </div>
                        </div>
                    )}

                    {/* Media List Table */}
                    <Card>
                        {listLoading ? (
                            <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-secondary)' }}>
                                載入媒體列表中...
                            </div>
                        ) : listError ? (
                            <div style={{ textAlign: 'center', padding: '2.5rem' }}>
                                <AlertTriangle size={36} color="var(--danger)" style={{ marginBottom: '0.75rem' }} />
                                <p style={{ color: 'var(--danger)', marginBottom: '1rem' }}>{listError}</p>
                                <Button variant="secondary" size="sm" onClick={() => loadList(page, filters)}>
                                    <RefreshCw size={14} /> 重試
                                </Button>
                            </div>
                        ) : items.length === 0 ? (
                            <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-secondary)' }}>
                                <HardDrive size={40} style={{ opacity: 0.3, marginBottom: '0.75rem' }} />
                                <p>查無符合條件的媒體檔案</p>
                            </div>
                        ) : (
                            <>
                                <div style={{ overflowX: 'auto' }}>
                                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.86rem' }}>
                                        <thead>
                                            <tr style={{ borderBottom: '2px solid var(--border-color)' }}>
                                                <th style={{ ...thStyle, width: '38px', textAlign: 'center' }}>
                                                    <input
                                                        type="checkbox"
                                                        checked={allCurrentSelected}
                                                        onChange={toggleSelectAll}
                                                        aria-label="全選本頁"
                                                        style={{ cursor: 'pointer', width: '15px', height: '15px' }}
                                                    />
                                                </th>
                                                <th style={{ ...thStyle, width: '68px' }}>縮圖</th>
                                                <th style={thStyle}>原始檔名</th>
                                                <th style={thStyle}>擁有者</th>
                                                <th style={thStyle}>類型</th>
                                                <th style={{ ...thStyle, textAlign: 'right' }}>大小</th>
                                                <th style={thStyle}>上傳時間</th>
                                                <th style={{ ...thStyle, textAlign: 'center' }}>引用範本數</th>
                                                <th style={{ ...thStyle, textAlign: 'center' }}>檔案狀態</th>
                                                <th style={{ ...thStyle, textAlign: 'center' }}>操作</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {items.map(item => {
                                                const checked = selectedIds.includes(item.id);
                                                const isOk = Boolean(item.file_exists && item.preview_exists);
                                                const statusLabel = isOk
                                                    ? '正常'
                                                    : (!item.file_exists && !item.preview_exists)
                                                        ? '原檔/預覽遺失'
                                                        : !item.file_exists
                                                            ? '原檔遺失'
                                                            : '預覽遺失';
                                                return (
                                                    <tr
                                                        key={item.id}
                                                        style={{
                                                            borderBottom: '1px solid var(--divider-muted)',
                                                            backgroundColor: checked ? 'rgba(59, 130, 246, 0.07)' : 'transparent',
                                                        }}
                                                    >
                                                        <td style={{ ...tdStyle, textAlign: 'center' }}>
                                                            <input
                                                                type="checkbox"
                                                                checked={checked}
                                                                onChange={() => toggleSelectItem(item.id)}
                                                                aria-label={`選取媒體 ${item.original_name || item.id}`}
                                                                style={{ cursor: 'pointer', width: '15px', height: '15px' }}
                                                            />
                                                        </td>
                                                        <td style={tdStyle}>
                                                            <button
                                                                type="button"
                                                                onClick={() => setDetailMediaId(item.id)}
                                                                title="點擊檢視詳細資訊"
                                                                style={{ display: 'block', borderRadius: '6px' }}
                                                            >
                                                                <MediaThumbnail
                                                                    src={item.preview_url || item.url}
                                                                    type={item.type}
                                                                    alt={item.original_name || `媒體 #${item.id}`}
                                                                    size={48}
                                                                />
                                                            </button>
                                                        </td>
                                                        <td style={{ ...tdStyle, maxWidth: '240px' }}>
                                                            <div
                                                                onClick={() => setDetailMediaId(item.id)}
                                                                style={{
                                                                    fontWeight: '600',
                                                                    color: 'var(--text-primary)',
                                                                    overflow: 'hidden',
                                                                    textOverflow: 'ellipsis',
                                                                    whiteSpace: 'nowrap',
                                                                    cursor: 'pointer',
                                                                }}
                                                                title={item.original_name || ''}
                                                            >
                                                                {item.original_name || '（無檔名）'}
                                                            </div>
                                                            <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', fontFamily: 'monospace' }}>
                                                                ID #{item.id}
                                                            </div>
                                                        </td>
                                                        <td style={tdStyle}>
                                                            <div style={{ fontWeight: '500' }}>
                                                                {item.owner?.name || item.owner?.username || `使用者 #${item.user_id}`}
                                                            </div>
                                                            {item.owner?.username && (
                                                                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                                                                    @{item.owner.username}
                                                                </div>
                                                            )}
                                                        </td>
                                                        <td style={tdStyle}>
                                                            <span style={{
                                                                display: 'inline-flex',
                                                                alignItems: 'center',
                                                                gap: '4px',
                                                                padding: '2px 8px',
                                                                borderRadius: '6px',
                                                                fontSize: '0.76rem',
                                                                fontWeight: '600',
                                                                backgroundColor: item.type === 'video' ? 'rgba(245, 158, 11, 0.14)' : 'rgba(59, 130, 246, 0.14)',
                                                                color: item.type === 'video' ? 'var(--warning)' : 'var(--accent-primary)',
                                                            }}>
                                                                {item.type === 'video' ? <Film size={12} /> : <ImageIcon size={12} />}
                                                                {item.type === 'video' ? '影片' : '圖片'}
                                                            </span>
                                                            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                                                                {item.mime || '-'}
                                                            </div>
                                                        </td>
                                                        <td style={{ ...tdStyle, textAlign: 'right', whiteSpace: 'nowrap', fontWeight: '500' }}>
                                                            {formatBytes(item.size_bytes)}
                                                        </td>
                                                        <td style={{ ...tdStyle, whiteSpace: 'nowrap', color: 'var(--text-secondary)', fontSize: '0.82rem' }}>
                                                            {formatDateTime(item.created_at)}
                                                        </td>
                                                        <td style={{ ...tdStyle, textAlign: 'center' }}>
                                                            <span style={{
                                                                padding: '2px 9px',
                                                                borderRadius: '999px',
                                                                fontSize: '0.76rem',
                                                                fontWeight: '600',
                                                                backgroundColor: Number(item.template_count) > 0
                                                                    ? 'rgba(59, 130, 246, 0.15)'
                                                                    : 'rgba(148, 163, 184, 0.12)',
                                                                color: Number(item.template_count) > 0
                                                                    ? 'var(--accent-primary)'
                                                                    : 'var(--text-secondary)',
                                                            }}>
                                                                {item.template_count ?? 0}
                                                            </span>
                                                        </td>
                                                        <td style={{ ...tdStyle, textAlign: 'center', whiteSpace: 'nowrap' }}>
                                                            <span style={{
                                                                display: 'inline-flex',
                                                                alignItems: 'center',
                                                                gap: '4px',
                                                                padding: '2px 8px',
                                                                borderRadius: '999px',
                                                                fontSize: '0.75rem',
                                                                fontWeight: '600',
                                                                backgroundColor: isOk ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.14)',
                                                                color: isOk ? 'var(--success)' : 'var(--danger)',
                                                            }}>
                                                                {isOk ? <CheckCircle size={12} /> : <XCircle size={12} />}
                                                                {statusLabel}
                                                            </span>
                                                        </td>
                                                        <td style={{ ...tdStyle, textAlign: 'center', whiteSpace: 'nowrap' }}>
                                                            <button
                                                                onClick={() => setDetailMediaId(item.id)}
                                                                style={{
                                                                    padding: '5px 10px',
                                                                    borderRadius: '6px',
                                                                    border: '1px solid var(--border-color)',
                                                                    backgroundColor: 'rgba(59, 130, 246, 0.08)',
                                                                    color: 'var(--accent-primary)',
                                                                    fontSize: '0.78rem',
                                                                    display: 'inline-flex',
                                                                    alignItems: 'center',
                                                                    gap: '4px',
                                                                }}
                                                            >
                                                                <Eye size={13} /> 詳細
                                                            </button>
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>

                                {/* Pagination */}
                                <div style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    flexWrap: 'wrap',
                                    gap: '0.75rem',
                                    marginTop: '1.25rem',
                                    paddingTop: '1rem',
                                    borderTop: '1px solid var(--border-color)',
                                }}>
                                    <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                                        共 <strong style={{ color: 'var(--text-primary)' }}>{listData.total}</strong> 筆資料，
                                        第 <strong style={{ color: 'var(--text-primary)' }}>{page}</strong> / {totalPages} 頁
                                    </div>
                                    {totalPages > 1 && (
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                                            <button
                                                disabled={page <= 1}
                                                onClick={() => setPage(p => Math.max(1, p - 1))}
                                                style={pageBtnStyle(false, page <= 1)}
                                                aria-label="上一頁"
                                            >
                                                <ChevronLeft size={15} />
                                            </button>
                                            {pageNumbers.map((p, idx) => (
                                                p === '...' ? (
                                                    <span key={`ellipsis-${idx}`} style={{ padding: '0 6px', color: 'var(--text-secondary)' }}>...</span>
                                                ) : (
                                                    <button
                                                        key={p}
                                                        onClick={() => setPage(p)}
                                                        style={pageBtnStyle(p === page, false)}
                                                    >
                                                        {p}
                                                    </button>
                                                )
                                            ))}
                                            <button
                                                disabled={page >= totalPages}
                                                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                                                style={pageBtnStyle(false, page >= totalPages)}
                                                aria-label="下一頁"
                                            >
                                                <ChevronRight size={15} />
                                            </button>
                                        </div>
                                    )}
                                </div>
                            </>
                        )}
                    </Card>
                </>
            ) : (
                /* Consistency Check Tab */
                <div>
                    <Card style={{ marginBottom: '1.5rem' }}>
                        <div style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: '1rem',
                        }}>
                            <div>
                                <h2 style={{ fontSize: '1.1rem', fontWeight: '700', marginBottom: '4px' }}>
                                    磁碟與資料庫一致性掃描
                                </h2>
                                <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                                    比對資料表 <code>media_files</code> 與磁碟目錄 <code>public/media</code>，找出缺檔紀錄與未登錄孤兒檔。
                                </p>
                            </div>
                            <Button onClick={loadIntegrity} disabled={integrityLoading} size="sm">
                                <RefreshCw size={15} />
                                {integrityLoading ? '掃描中...' : '重新掃描'}
                            </Button>
                        </div>
                    </Card>

                    {integrityLoading && !integrityData ? (
                        <Card>
                            <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-secondary)' }}>
                                正在掃描磁碟與資料庫...
                            </div>
                        </Card>
                    ) : integrityError ? (
                        <Card>
                            <div style={{ textAlign: 'center', padding: '2.5rem' }}>
                                <AlertTriangle size={36} color="var(--danger)" style={{ marginBottom: '0.75rem' }} />
                                <p style={{ color: 'var(--danger)', marginBottom: '1rem' }}>{integrityError}</p>
                                <Button variant="secondary" size="sm" onClick={loadIntegrity}>
                                    <RefreshCw size={14} /> 重試掃描
                                </Button>
                            </div>
                        </Card>
                    ) : integrityData && (
                        <>
                            <div style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                                gap: '1rem',
                                marginBottom: '1.5rem',
                            }}>
                                <StatCard
                                    icon={<Database size={20} color="var(--accent-primary)" />}
                                    label="已掃描磁碟檔案數"
                                    value={`${integrityData.scanned_files} 個`}
                                    sub="public/media 目錄檔案總數"
                                />
                                <StatCard
                                    icon={<FileWarning size={20} color={integrityData.missing.length > 0 ? 'var(--danger)' : 'var(--success)'} />}
                                    label="DB 缺檔紀錄"
                                    value={`${integrityData.missing.length} 筆`}
                                    sub="DB 有紀錄但磁碟缺原檔或預覽圖"
                                />
                                <StatCard
                                    icon={<FolderX size={20} color={integrityData.orphans.length > 0 ? 'var(--warning)' : 'var(--success)'} />}
                                    label="磁碟孤兒檔"
                                    value={`${integrityData.orphans.length} 個`}
                                    sub={`合計 ${formatBytes(orphanTotalBytes)}`}
                                />
                            </div>

                            {/* Missing Files List */}
                            <Card
                                title={`缺檔清單 (${integrityData.missing.length})`}
                                style={{ marginBottom: '1.5rem' }}
                            >
                                {integrityData.missing.length === 0 ? (
                                    <div style={{ color: 'var(--success)', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.9rem' }}>
                                        <CheckCircle size={17} /> 所有資料庫媒體紀錄的磁碟檔案皆完整存在。
                                    </div>
                                ) : (
                                    <div style={{ overflowX: 'auto' }}>
                                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
                                            <thead>
                                                <tr style={{ borderBottom: '2px solid var(--border-color)' }}>
                                                    <th style={thStyle}>媒體 ID</th>
                                                    <th style={thStyle}>擁有者 ID</th>
                                                    <th style={thStyle}>原檔路徑 (original_path)</th>
                                                    <th style={thStyle}>預覽路徑 (preview_path)</th>
                                                    <th style={{ ...thStyle, textAlign: 'center' }}>操作</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {integrityData.missing.map(m => (
                                                    <tr key={m.id} style={{ borderBottom: '1px solid var(--divider-muted)' }}>
                                                        <td style={{ ...tdStyle, fontFamily: 'monospace', fontWeight: '600' }}>#{m.id}</td>
                                                        <td style={tdStyle}>使用者 #{m.user_id}</td>
                                                        <td style={tdStyle}>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                                <code style={{ fontSize: '0.76rem', wordBreak: 'break-all' }}>{m.original_path || '-'}</code>
                                                                <ExistsTag exists={m.original_exists} />
                                                            </div>
                                                        </td>
                                                        <td style={tdStyle}>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                                <code style={{ fontSize: '0.76rem', wordBreak: 'break-all' }}>{m.preview_path || '-'}</code>
                                                                <ExistsTag exists={m.preview_exists} />
                                                            </div>
                                                        </td>
                                                        <td style={{ ...tdStyle, textAlign: 'center', whiteSpace: 'nowrap' }}>
                                                            <button
                                                                onClick={() => setDetailMediaId(m.id)}
                                                                style={{
                                                                    padding: '4px 10px',
                                                                    borderRadius: '6px',
                                                                    border: '1px solid var(--border-color)',
                                                                    backgroundColor: 'rgba(59, 130, 246, 0.08)',
                                                                    color: 'var(--accent-primary)',
                                                                    fontSize: '0.78rem',
                                                                    display: 'inline-flex',
                                                                    alignItems: 'center',
                                                                    gap: '4px',
                                                                }}
                                                            >
                                                                <Eye size={13} /> 檢視 / 刪除
                                                            </button>
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                            </Card>

                            {/* Orphan Files List */}
                            <Card
                                title={`孤兒檔清單 (${integrityData.orphans.length})`}
                                action={
                                    selectedOrphans.length > 0 && (
                                        <Button
                                            variant="danger"
                                            size="sm"
                                            onClick={handleDeleteOrphans}
                                            disabled={deletingOrphans}
                                        >
                                            <Trash2 size={14} />
                                            {deletingOrphans ? '清除中...' : `清除選取的孤兒檔 (${selectedOrphans.length})`}
                                        </Button>
                                    )
                                }
                            >
                                {integrityData.orphans.length === 0 ? (
                                    <div style={{ color: 'var(--success)', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.9rem' }}>
                                        <CheckCircle size={17} /> 磁碟內沒有未登錄的孤兒檔案。
                                    </div>
                                ) : (
                                    <div style={{ overflowX: 'auto' }}>
                                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
                                            <thead>
                                                <tr style={{ borderBottom: '2px solid var(--border-color)' }}>
                                                    <th style={{ ...thStyle, width: '38px', textAlign: 'center' }}>
                                                        <input
                                                            type="checkbox"
                                                            checked={selectedOrphans.length === integrityData.orphans.length}
                                                            onChange={handleOrphanToggleAll}
                                                            aria-label="全選孤兒檔"
                                                            style={{ cursor: 'pointer', width: '15px', height: '15px' }}
                                                        />
                                                    </th>
                                                    <th style={thStyle}>檔案路徑 (path)</th>
                                                    <th style={{ ...thStyle, textAlign: 'right' }}>檔案大小</th>
                                                    <th style={thStyle}>最後修改時間</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {integrityData.orphans.map(o => {
                                                    const checked = selectedOrphans.includes(o.path);
                                                    return (
                                                        <tr
                                                            key={o.path}
                                                            style={{
                                                                borderBottom: '1px solid var(--divider-muted)',
                                                                backgroundColor: checked ? 'rgba(239, 68, 68, 0.08)' : 'transparent',
                                                            }}
                                                        >
                                                            <td style={{ ...tdStyle, textAlign: 'center' }}>
                                                                <input
                                                                    type="checkbox"
                                                                    checked={checked}
                                                                    onChange={() => handleOrphanToggle(o.path)}
                                                                    aria-label={`選取孤兒檔 ${o.path}`}
                                                                    style={{ cursor: 'pointer', width: '15px', height: '15px' }}
                                                                />
                                                            </td>
                                                            <td style={tdStyle}>
                                                                <code style={{ fontSize: '0.78rem', wordBreak: 'break-all' }}>{o.path}</code>
                                                            </td>
                                                            <td style={{ ...tdStyle, textAlign: 'right', whiteSpace: 'nowrap' }}>
                                                                {formatBytes(o.size_bytes)}
                                                            </td>
                                                            <td style={{ ...tdStyle, whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>
                                                                {formatDateTime(o.modified_at, true)}
                                                            </td>
                                                        </tr>
                                                    );
                                                })}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                            </Card>
                        </>
                    )}
                </div>
            )}

            {/* Detail Modal */}
            {detailMediaId !== null && (
                <MediaDetailModal
                    mediaId={detailMediaId}
                    onClose={() => setDetailMediaId(null)}
                    onUpdated={() => {
                        loadList(page, filters);
                    }}
                    onDeleted={() => {
                        loadStats();
                        loadList(page, filters);
                        if (integrityData) loadIntegrity();
                    }}
                />
            )}
        </div>
    );
};

const TabButton = ({ active, onClick, icon, label, badge = null, badgeDanger = false }) => (
    <button
        onClick={onClick}
        style={{
            padding: '0.55rem 1.15rem',
            borderRadius: '10px',
            border: '1px solid',
            borderColor: active ? 'var(--accent-primary)' : 'var(--border-color)',
            backgroundColor: active ? 'var(--accent-primary)' : 'var(--card-bg)',
            color: active ? '#fff' : 'var(--text-primary)',
            fontWeight: active ? '600' : '500',
            fontSize: '0.9rem',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            transition: 'all 0.15s',
        }}
    >
        {icon}
        <span>{label}</span>
        {badge !== null && (
            <span style={{
                padding: '1px 7px',
                borderRadius: '999px',
                fontSize: '0.73rem',
                fontWeight: '700',
                backgroundColor: active
                    ? 'rgba(255, 255, 255, 0.25)'
                    : badgeDanger
                        ? 'rgba(239, 68, 68, 0.18)'
                        : 'rgba(16, 185, 129, 0.16)',
                color: active ? '#fff' : badgeDanger ? 'var(--danger)' : 'var(--success)',
            }}>
                {badge}
            </span>
        )}
    </button>
);

const StatCard = ({ icon, label, value, sub }) => (
    <div className="glass" style={{
        padding: '1.15rem 1.25rem',
        borderRadius: '12px',
        backgroundColor: 'var(--card-bg)',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        gap: '0.45rem',
    }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', fontWeight: '600' }}>{label}</span>
            {icon}
        </div>
        <div style={{ fontSize: '1.4rem', fontWeight: '700' }}>{value}</div>
        {sub && <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{sub}</div>}
    </div>
);

const ExistsTag = ({ exists }) => (
    <span style={{
        padding: '1px 7px',
        borderRadius: '999px',
        fontSize: '0.72rem',
        fontWeight: '600',
        backgroundColor: exists ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.14)',
        color: exists ? 'var(--success)' : 'var(--danger)',
        whiteSpace: 'nowrap',
    }}>
        {exists ? '存在' : '遺失'}
    </span>
);

const filterInputStyle = {
    padding: '6px 10px',
    borderRadius: '8px',
    border: '1px solid var(--border-color)',
    backgroundColor: 'var(--bg-secondary)',
    color: 'var(--text-primary)',
    fontSize: '0.84rem',
};

const filterSelectStyle = {
    padding: '6px 10px',
    borderRadius: '8px',
    border: '1px solid var(--border-color)',
    backgroundColor: 'var(--bg-secondary)',
    color: 'var(--text-primary)',
    fontSize: '0.84rem',
    cursor: 'pointer',
};

const thStyle = {
    padding: '0.75rem 0.85rem',
    textAlign: 'left',
    color: 'var(--text-secondary)',
    fontWeight: '600',
    fontSize: '0.78rem',
    whiteSpace: 'nowrap',
};

const tdStyle = {
    padding: '0.75rem 0.85rem',
    verticalAlign: 'middle',
};

const pageBtnStyle = (active, disabled) => ({
    padding: '5px 10px',
    minWidth: '32px',
    borderRadius: '6px',
    border: '1px solid',
    borderColor: active ? 'var(--accent-primary)' : 'var(--border-color)',
    backgroundColor: active ? 'var(--accent-primary)' : 'transparent',
    color: active ? '#fff' : disabled ? 'var(--text-secondary)' : 'var(--text-primary)',
    opacity: disabled ? 0.45 : 1,
    cursor: disabled ? 'not-allowed' : 'pointer',
    fontWeight: active ? '600' : '400',
    fontSize: '0.82rem',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
});

export default MediaManagement;
