import React, { useState, useEffect, useRef, useMemo } from 'react';
import { api } from '../services/api';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import { Send, CheckCircle, AlertCircle, Upload, Users, Info, Settings, X, Eye, Search, Download, Play, Image as ImageIcon, ListChecks, PenLine, Eraser } from 'lucide-react';
import MediaPreviewModal from '../components/MediaPreviewModal';

const LinePreviewBubble = ({ htmlContent, mediaList = [] }) => {
    const hasText = Boolean(htmlContent && htmlContent.trim().length > 0);
    const hasMedia = Array.isArray(mediaList) && mediaList.length > 0;
    const [previewIndex, setPreviewIndex] = useState(null);

    if (!hasText && !hasMedia) {
        return (
            <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
                （此範本無內容）
            </div>
        );
    }

    return (
        <div style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-start',
            gap: '8px',
            padding: '12px',
            borderRadius: '10px',
            backgroundColor: 'var(--bg-primary)',
            border: '1px solid var(--border-color)'
        }}>
            {hasText && (
                <div
                    style={{
                        maxWidth: '92%',
                        padding: '10px 14px',
                        borderRadius: '14px',
                        borderTopLeftRadius: '4px',
                        backgroundColor: 'rgba(16, 185, 129, 0.14)',
                        border: '1px solid rgba(16, 185, 129, 0.32)',
                        whiteSpace: 'pre-wrap',
                        lineHeight: '1.6',
                        fontSize: '0.92rem'
                    }}
                    dangerouslySetInnerHTML={{ __html: htmlContent }}
                />
            )}

            {hasMedia && mediaList.map((m, idx) => {
                const thumbSrc = m.preview_url || m.url;
                const isVideo = m.type === 'video';
                return (
                    <button
                        type="button"
                        key={m.id || idx}
                        onClick={() => setPreviewIndex(idx)}
                        title={m.original_name ? `預覽：${m.original_name}` : '預覽媒體'}
                        style={{
                            position: 'relative',
                            display: 'block',
                            padding: 0,
                            textAlign: 'left',
                            cursor: 'zoom-in',
                            width: '210px',
                            maxWidth: '100%',
                            borderRadius: '12px',
                            overflow: 'hidden',
                            border: '1px solid var(--border-color)',
                            backgroundColor: 'var(--bg-secondary)',
                            textDecoration: 'none'
                        }}
                    >
                        {thumbSrc ? (
                            <img
                                src={thumbSrc}
                                alt={m.original_name || (isVideo ? '影片預覽' : '圖片預覽')}
                                style={{
                                    width: '100%',
                                    maxHeight: '170px',
                                    objectFit: 'cover',
                                    display: 'block'
                                }}
                            />
                        ) : (
                            <div style={{
                                height: '100px',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: 'var(--text-secondary)',
                                fontSize: '0.8rem'
                            }}>
                                無法載入縮圖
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
                                    width: '40px',
                                    height: '40px',
                                    borderRadius: '50%',
                                    backgroundColor: 'rgba(0, 0, 0, 0.72)',
                                    border: '1px solid rgba(255, 255, 255, 0.7)',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    color: 'white'
                                }}>
                                    <Play size={18} fill="white" />
                                </div>
                                <span style={{
                                    position: 'absolute',
                                    bottom: '6px',
                                    right: '6px',
                                    padding: '2px 6px',
                                    borderRadius: '4px',
                                    backgroundColor: 'rgba(0, 0, 0, 0.72)',
                                    color: 'white',
                                    fontSize: '0.7rem',
                                    fontWeight: '600'
                                }}>
                                    影片
                                </span>
                            </div>
                        )}
                    </button>
                );
            })}

            {previewIndex !== null && hasMedia && (
                <MediaPreviewModal
                    items={mediaList}
                    initialIndex={previewIndex}
                    onClose={() => setPreviewIndex(null)}
                />
            )}
        </div>
    );
};

const RESULT_TONES = {
    success: { bg: 'rgba(16, 185, 129, 0.1)', color: 'var(--success)', border: 'var(--success)' },
    warning: { bg: 'rgba(234, 179, 8, 0.1)', color: 'var(--warning-text)', border: 'var(--warning)' },
    error:   { bg: 'rgba(239, 68, 68, 0.1)', color: 'var(--danger)', border: 'var(--danger)' },
};

const SendNotification = () => {
    const [templates, setTemplates] = useState([]);
    const [customers, setCustomers] = useState([]);
    const [selectedTemplate, setSelectedTemplate] = useState('');
    const [selectedCustomers, setSelectedCustomers] = useState([]);
    const [sending, setSending] = useState(false);
    const [result, setResult] = useState(null);
    const [uploading, setUploading] = useState(false);
    const [downloading, setDownloading] = useState(false);

    // Import Data State
    const [importData, setImportData] = useState(null); // { headers: [], matched: [], not_found: [] }
    const [searchTerm, setSearchTerm] = useState('');

    // Variable Support
    const [variables, setVariables] = useState([]);

    // Global manual values for variables
    const [variableValues, setVariableValues] = useState({});

    // Mapping from Template Variable -> XLS Header
    const [variableMapping, setVariableMapping] = useState({});

    // Modal State
    const [showPreviewModal, setShowPreviewModal] = useState(false);

    const fileInputRef = useRef(null);

    useEffect(() => {
        loadData();
    }, []);

    // Extract variables when template changes
    useEffect(() => {
        if (!selectedTemplate) {
            setVariables([]);
            setVariableValues({});
            setVariableMapping({});
            return;
        }

        // Ensure we match by ID (both as numbers or strings)
        const tmpl = templates.find(t => String(t.id) === String(selectedTemplate));
        if (!tmpl) return;

        // Regex to find {{variable}}
        const regex = /\{\{(.*?)\}\}/g;
        const found = [];
        let match;
        const tmplContent = tmpl.content || ''; // Safety check

        while ((match = regex.exec(tmplContent)) !== null) {
            const varName = match[1].trim();
            // 'name' is a system reserved variable (customer name)
            if (varName !== 'name' && !found.includes(varName)) {
                found.push(varName);
            }
        }
        setVariables(found);

        // Reset values
        setVariableValues(prev => {
            const next = {};
            found.forEach(v => {
                next[v] = prev[v] || '';
            });
            return next;
        });

        // Initialize mapping
        setVariableMapping(prev => {
            const next = {};
            // Parse template variables JSON settings if available
            let defaultStats = {};
            try {
                defaultStats = typeof tmpl.variables === 'string'
                    ? JSON.parse(tmpl.variables)
                    : (tmpl.variables || {});
            } catch (e) { console.error('Error parsing template variables', e); }

            found.forEach(v => {
                // Priority: Previous state -> Template Default -> Empty (Manual)
                // Actually, if a template changes, we probably want to load its defaults.
                // But if we toggle back and forth, maybe keep user selection? 
                // Let's prioritize Template Default for better UX on fresh select.
                next[v] = defaultStats[v] || '';
            });
            return next;
        });

    }, [selectedTemplate, templates]);

    const loadData = async () => {
        const t = await api.templates.list();
        setTemplates(t);
        const c = await api.customers.list();
        // Ensure IDs are numbers
        setCustomers(c.map(cust => ({ ...cust, id: Number(cust.id) })));
    };

    const handlePreSend = () => {
        // Validation
        // If variable is mapped to Manual (empty string), check if manual value is provided
        const missing = [];
        variables.forEach(v => {
            const source = variableMapping[v];
            if (!source) { // Manual
                if (!variableValues[v]) missing.push(v);
            }
            // If mapped to XLS header, we assume it's fine for now (or we could warn if some rows miss it)
        });

        if (missing.length > 0) {
            alert(`請填寫以下變數的內容 (或選擇對應的 XLS 欄位): ${missing.join(', ')}`);
            return;
        }

        if (selectedCustomers.length === 0) {
            alert('請至少選擇一位客戶');
            return;
        }

        // Warn if there are unmatched customers and some variables are XLS-mapped without manual fallback
        if (importData) {
            const matchedIds = new Set((importData.matched || []).map(m => Number(m.id)));
            const unmatchedSelected = selectedCustomers.filter(cid => !matchedIds.has(Number(cid)));

            if (unmatchedSelected.length > 0) {
                // Check if any variable is XLS-mapped and has no manual fallback
                const xlsMappedWithoutFallback = variables.filter(v => variableMapping[v] && !variableValues[v]);

                if (xlsMappedWithoutFallback.length > 0) {
                    const unmatchedNames = unmatchedSelected
                        .map(cid => {
                            const c = customers.find(x => x.id === Number(cid));
                            return c ? (c.custom_name || c.name || `ID:${cid}`) : `ID:${cid}`;
                        })
                        .join(', ');

                    const confirmed = window.confirm(
                        `警告：以下 ${unmatchedSelected.length} 位客戶不在 XLS 名單中，` +
                        `但變數「${xlsMappedWithoutFallback.join('、')}」僅設定了 XLS 欄位來源且無手動備用值，` +
                        `發送後這些變數將為空白。\n\n` +
                        `未匹配客戶：${unmatchedNames}\n\n` +
                        `是否仍要繼續發送？`
                    );
                    if (!confirmed) return;
                } else {
                    // Variables have manual fallback, just remind user
                    const confirmed = window.confirm(
                        `注意：有 ${unmatchedSelected.length} 位客戶不在 XLS 名單中，` +
                        `將使用手動填寫的變數值發送。\n\n是否繼續？`
                    );
                    if (!confirmed) return;
                }
            }
        }

        setShowPreviewModal(true);
    };

    const handleConfirmSend = async () => {
        setSending(true);
        setResult(null);
        setShowPreviewModal(false);

        // Build recipients list
        // Strategy: 
        // 1. Identify which customers are from XLS import (for mapping)
        // 2. Others use global manual values

        const recipients = [];
        const matchedIds = new Set((importData?.matched || []).map(m => Number(m.id)));

        selectedCustomers.forEach(cid => {
            const recipient = { id: cid, variables: {}, is_from_xls: matchedIds.has(Number(cid)) };

            // Check if this customer is in import matched list (ensure ID match)
            const imported = importData?.matched?.find(m => Number(m.id) === Number(cid));

            variables.forEach(v => {
                const header = variableMapping[v];
                if (header && imported && imported.row_data && imported.row_data[header]) {
                    // Use XLS value
                    recipient.variables[v] = imported.row_data[header];
                } else {
                    // Use Manual value (Global fallback)
                    recipient.variables[v] = variableValues[v];
                }
            });

            recipients.push(recipient);
        });

        // Build XLS import metadata for audit log
        const xlsImport = importData ? {
            has_import: true,
            matched_count: importData.matched?.length || 0,
            not_matched_customer_count: selectedCustomers.filter(cid => !matchedIds.has(Number(cid))).length,
            not_found_count: importData.not_found?.length || 0,
            not_found_names: importData.not_found || []
        } : { has_import: false };

        try {
            const res = await api.notifications.send({
                template_id: selectedTemplate,
                recipients: recipients,
                variables: variableValues,
                xls_import: xlsImport
            });
            if (res.suspended) {
                setResult({ success: false, tone: 'warning', message: res.notice, suspended: true });
            } else {
                const msg = res.message || res.messages?.error || '發送失敗，請確認 LINE 設定是否正確';
                // status: success | partial | failed（舊版後端沒有 status 時退回 success 判斷）
                const status = res.status || (res.success ? 'success' : 'failed');
                // 全部被「今日已發送」略過、實際一筆都沒送，也要提醒使用者
                const allSkipped = status === 'success' && (res.sent_count ?? 0) === 0 && (res.skipped_count ?? 0) > 0;
                setResult({
                    success: status === 'success' && !allSkipped,
                    tone: status === 'success' ? (allSkipped ? 'warning' : 'success') : status === 'partial' ? 'warning' : 'error',
                    title: status === 'partial' ? '部分發送失敗' : status === 'failed' ? '發送失敗' : allSkipped ? '沒有送出任何訊息' : null,
                    quotaNotice: res.quota_exceeded ? res.quota_notice : null,
                    message: msg,
                    errors: Array.isArray(res.errors) ? res.errors : [],
                });
            }
        } catch (e) {
            console.error('[SendNotification] send failed', e);
            const hint = e?.status === 504 || e?.status === 502
                ? '（伺服器處理逾時，訊息可能已部分送出，請先到發送紀錄確認再重送）'
                : '';
            setResult({ success: false, tone: 'error', message: `發送失敗：${e?.message || '網路錯誤'}${hint}` });
        }

        setSending(false);
        if (result?.success) {
            // Optional: reset selection
            // setSelectedCustomers([]);
        }
    };

    const handleFileUpload = async (e) => {
        const file = e.target.files[0];
        if (!file) return;

        setUploading(true);
        setImportData(null);

        try {
            const res = await api.notifications.importPreview(file);
            setImportData(res);

            // Auto-select matched customers
            if (res.matched && res.matched.length > 0) {
                const matchedIds = res.matched.map(c => Number(c.id));
                // Merge matched IDs with current selection avoiding duplicates
                setSelectedCustomers(prev => {
                    // Ensure prev are numbers too
                    const prevNums = prev.map(p => Number(p));
                    return [...new Set([...prevNums, ...matchedIds])];
                });
            }
        } catch (e) {
            alert('匯入失敗，請確認檔案格式是否正確');
        } finally {
            setUploading(false);
            if (fileInputRef.current) fileInputRef.current.value = '';
        }
    };

    const handleDownloadNotFound = async () => {
        if (!importData?.not_found || importData.not_found.length === 0) {
            return;
        }

        setDownloading(true);
        try {
            await api.notifications.downloadNotFound(importData.headers, importData.not_found);
        } catch (e) {
            alert('下載失敗，請稍後再試');
        } finally {
            setDownloading(false);
        }
    };

    // 目前搜尋結果（列表與批次選取按鈕共用，避免兩邊計算不一致）
    const filteredCustomers = useMemo(() => {
        const term = searchTerm.toLowerCase();
        return customers.filter(c =>
            (c.name && c.name.toLowerCase().includes(term)) ||
            (c.custom_name && c.custom_name.toLowerCase().includes(term)) ||
            (c.line_uid && c.line_uid.toLowerCase().includes(term))
        );
    }, [customers, searchTerm]);

    // 舊後端沒有 custom_name_edited 欄位時視為 0
    const isNameEdited = (c) => Number(c.custom_name_edited) === 1;

    const editedFilteredCustomers = useMemo(
        () => filteredCustomers.filter(isNameEdited),
        [filteredCustomers]
    );

    // 全選：把目前搜尋結果全部加入勾選，保留其他已勾選者
    const selectAllFiltered = () => {
        setSelectedCustomers(prevSelected => {
            const merged = new Set(prevSelected);
            filteredCustomers.forEach(c => merged.add(Number(c.id)));
            return Array.from(merged);
        });
    };

    // 僅已改暱稱：勾選改為目前搜尋結果中已改暱稱者（取代原勾選）
    const selectEditedOnly = () => {
        setSelectedCustomers(editedFilteredCustomers.map(c => Number(c.id)));
    };

    // 清除：只清空勾選，不關閉 XLS 匯入結果面板
    const clearSelection = () => {
        setSelectedCustomers([]);
    };

    const toggleCustomer = (id) => {
        const numId = Number(id);
        if (selectedCustomers.includes(numId)) {
            setSelectedCustomers(selectedCustomers.filter(cid => cid !== numId));
        } else {
            setSelectedCustomers([...selectedCustomers, numId]);
        }
    };

    const getPreviewContent = (previewLocal = true) => {
        // previewLocal = true: uses manual values (for Main Page Preview)
        // previewLocal = false: logic for Modal (showing specific user example)

        if (!selectedTemplate) return null;
        // Ensure we match by ID (both as numbers or strings)
        const tmpl = templates.find(t => String(t.id) === String(selectedTemplate));
        if (!tmpl) return null;

        let content = tmpl.content || '';

        // Determine Preview Target Data
        let previewName = '王小明';
        let previewData = null;

        if (!previewLocal && selectedCustomers.length > 0) {
            const firstCid = selectedCustomers[0];
            const customer = customers.find(c => c.id === firstCid);
            if (customer) {
                previewName = customer.custom_name || customer.name || '客戶';
            }
            if (importData?.matched) {
                const match = importData.matched.find(m => m.id === firstCid);
                if (match) previewData = match.row_data;
            }
        }

        // 1. Highlight system variable
        const nameDisplay = previewLocal
            ? '<span class="var-system">王小明</span>'
            : `<span class="var-system">${previewName}</span>`;
        content = content.replace(/\{\{name\}\}/g, nameDisplay);

        // 2. Highlight user variables
        variables.forEach(v => {
            let val = '';
            const header = variableMapping[v];

            if (previewLocal) {
                // Main page: show manual value or headers
                if (header) {
                    val = `[欄位: ${header}]`;
                } else {
                    val = variableValues[v];
                }
            } else {
                // Modal Preview
                if (header && previewData) {
                    val = previewData[header] || '';
                }

                // Fallback to manual value if empty or no XLS data found for this specific user
                if (!val) {
                    val = variableValues[v] || '';
                }

                if (!val) val = '(空)';
            }

            const display = val ? `<span class="var-filled">${val}</span>` : `<span class="var-empty">{{${v}}}</span>`;
            content = content.replace(new RegExp(`\\{\\{${v}\\}\\}`, 'g'), display);
        });

        return content;
    };

    // Helper to get preview user name
    const getPreviewUserName = () => {
        if (selectedCustomers.length > 0) {
            const c = customers.find(x => x.id === selectedCustomers[0]);
            return c ? (c.custom_name || c.name) : '未知客戶';
        }
        return '';
    };

    const selectedTmplObj = templates.find(t => String(t.id) === String(selectedTemplate));
    const selectedMedia = Array.isArray(selectedTmplObj?.media) ? selectedTmplObj.media : [];
    const hasSelectedText = Boolean(selectedTmplObj?.content && selectedTmplObj.content.trim().length > 0);

    return (
        <div>
            <style>{`
                .var-system { color: var(--success); font-weight: bold; background: rgba(16, 185, 129, 0.1); padding: 0 4px; border-radius: 4px; }
                .var-empty { color: var(--danger); font-weight: bold; background: rgba(239, 68, 68, 0.1); padding: 0 4px; border-radius: 4px; }
                .var-filled { color: var(--accent-primary); font-weight: bold; background: rgba(59, 130, 246, 0.1); padding: 0 4px; border-radius: 4px; }
                .modal-overlay {
                    position: fixed; top: 0; left: 0; right: 0; bottom: 0;
                    background: var(--overlay);
                    display: flex; justify-content: center; align-items: center;
                    z-index: 1000;
                    backdrop-filter: blur(5px);
                }
                .modal-content {
                    background: var(--modal-bg);
                    padding: 2rem;
                    border-radius: 12px;
                    width: 90%; max-width: 600px;
                    max-height: 90vh;
                    overflow-y: auto;
                    border: 1px solid var(--border-color);
                    box-shadow: var(--shadow);
                }
            `}</style>

            {showPreviewModal && (
                <div className="modal-overlay">
                    <div className="modal-content">
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
                            <h2 style={{ fontSize: '1.5rem', fontWeight: 'bold' }}>確認發送內容</h2>
                            <button onClick={() => setShowPreviewModal(false)} style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                                <X size={24} />
                            </button>
                        </div>

                        <div style={{ marginBottom: '1.5rem' }}>
                            <p style={{ marginBottom: '0.5rem', color: 'var(--text-secondary)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
                                <span>您即將發送通知給 <strong>{selectedCustomers.length}</strong> 位客戶。</span>
                                <span style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    padding: '2px 10px',
                                    borderRadius: '999px',
                                    fontSize: '0.82rem',
                                    fontWeight: '600',
                                    backgroundColor: selectedMedia.length > 0 ? 'rgba(59, 130, 246, 0.18)' : 'var(--surface-muted)',
                                    color: selectedMedia.length > 0 ? 'var(--accent-primary)' : 'var(--text-secondary)',
                                    border: `1px solid ${selectedMedia.length > 0 ? 'rgba(59, 130, 246, 0.35)' : 'var(--border-color)'}`
                                }}>
                                    <ImageIcon size={13} /> 本次附帶 {selectedMedia.length} 個媒體
                                </span>
                            </p>
                            {importData && (() => {
                                const matchedIds = new Set((importData.matched || []).map(m => Number(m.id)));
                                const unmatchedCount = selectedCustomers.filter(cid => !matchedIds.has(Number(cid))).length;
                                if (unmatchedCount === 0) return null;
                                const xlsMappedWithoutFallback = variables.filter(v => variableMapping[v] && !variableValues[v]);
                                return (
                                    <div style={{
                                        padding: '10px 12px',
                                        marginBottom: '0.75rem',
                                        borderRadius: '6px',
                                        backgroundColor: xlsMappedWithoutFallback.length > 0 ? 'rgba(239,68,68,0.1)' : 'rgba(234,179,8,0.1)',
                                        border: `1px solid ${xlsMappedWithoutFallback.length > 0 ? 'rgba(239,68,68,0.4)' : 'rgba(234,179,8,0.4)'}`,
                                        color: xlsMappedWithoutFallback.length > 0 ? 'var(--danger)' : 'var(--warning-text)',
                                        fontSize: '0.85rem',
                                        display: 'flex',
                                        gap: '8px',
                                        alignItems: 'flex-start'
                                    }}>
                                        <AlertCircle size={16} style={{ flexShrink: 0, marginTop: '1px' }} />
                                        <span>
                                            {unmatchedCount} 位客戶不在 XLS 名單中
                                            {xlsMappedWithoutFallback.length > 0
                                                ? `，且變數「${xlsMappedWithoutFallback.join('、')}」無手動備用值，這些客戶的訊息將含有空白變數。`
                                                : `，將使用手動填寫的變數值發送。`}
                                        </span>
                                    </div>
                                );
                            })()}
                            <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>以下是預覽 (以第一位選取者 <strong>{getPreviewUserName()}</strong> 為例)：</p>
                        </div>

                        <div style={{ marginBottom: '2rem' }}>
                            <LinePreviewBubble
                                htmlContent={hasSelectedText ? getPreviewContent(false) : ''}
                                mediaList={selectedMedia}
                            />
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem' }}>
                            <Button variant="secondary" onClick={() => setShowPreviewModal(false)}>取消</Button>
                            <Button onClick={handleConfirmSend} disabled={sending}>
                                {sending ? '發送中...' : <><Send size={18} /> 確認發送</>}
                            </Button>
                        </div>
                    </div>
                </div>
            )}

            <div className="flex justify-between items-center" style={{ marginBottom: '2rem' }}>
                <div>
                    <h1 style={{ fontSize: '2rem', fontWeight: 'bold' }}>發送通知</h1>
                    <p style={{ color: 'var(--text-secondary)' }}>選擇範本與收件客戶，或透過 Excel 匯入名單。</p>
                </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(400px, 1fr))', gap: '2rem' }}>
                <div>
                    <Card title="1. 設定內容">
                        <div style={{ marginBottom: '1rem' }}>
                            <label style={{ display: 'block', marginBottom: '0.5rem', color: 'var(--text-secondary)' }}>選擇範本</label>
                            <select
                                value={selectedTemplate}
                                onChange={e => setSelectedTemplate(e.target.value)}
                                style={{
                                    width: '100%',
                                    padding: '12px',
                                    backgroundColor: 'var(--bg-secondary)',
                                    border: '1px solid var(--border-color)',
                                    borderRadius: '8px',
                                    color: 'var(--text-primary)',
                                    outline: 'none',
                                    cursor: 'pointer'
                                }}
                            >
                                <option value="">-- 請選擇範本 --</option>
                                {templates.map(t => (
                                    <option key={t.id} value={t.id}>
                                        {t.name}{Array.isArray(t.media) && t.media.length > 0 ? `（含 ${t.media.length} 個媒體）` : ''}
                                    </option>
                                ))}
                            </select>
                        </div>

                        {variables.length > 0 && (
                            <div style={{ marginBottom: '1.5rem', padding: '1rem', border: '1px solid var(--border-color)', borderRadius: '8px', backgroundColor: 'var(--surface-subtle)' }}>
                                <h4 style={{ fontSize: '0.9rem', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                    <Settings size={14} /> 填寫變數
                                </h4>
                                <div style={{ display: 'grid', gap: '1rem' }}>
                                    {variables.map(v => (
                                        <div key={v}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.4rem' }}>
                                                <label style={{ fontSize: '0.85rem' }}>{v}</label>
                                                {importData?.headers && (
                                                    <select
                                                        value={variableMapping[v] || ''}
                                                        onChange={e => setVariableMapping(prev => ({ ...prev, [v]: e.target.value }))}
                                                        style={{
                                                            fontSize: '0.8rem',
                                                            padding: '2px 6px',
                                                            borderRadius: '4px',
                                                            background: 'var(--bg-primary)',
                                                            color: 'var(--text-secondary)',
                                                            border: '1px solid var(--border-color)'
                                                        }}
                                                    >
                                                        <option value="">手動輸入</option>
                                                        {importData.headers.map(h => (
                                                            <option key={h} value={h}>從 XLS: {h}</option>
                                                        ))}
                                                    </select>
                                                )}
                                            </div>

                                            {(!variableMapping[v]) ? (
                                                <input
                                                    type="text"
                                                    value={variableValues[v] || ''}
                                                    onChange={e => setVariableValues(prev => ({ ...prev, [v]: e.target.value }))}
                                                    placeholder={`請輸入 ${v} 的通用內容`}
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
                                            ) : (
                                                <div style={{
                                                    padding: '10px',
                                                    background: 'rgba(59, 130, 246, 0.1)',
                                                    borderRadius: '6px',
                                                    fontSize: '0.85rem',
                                                    color: 'var(--text-secondary)',
                                                    border: '1px dashed var(--border-color)'
                                                }}>
                                                    將使用 XLS 欄位「{variableMapping[v]}」的值
                                                </div>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        {selectedTemplate && (
                            <div style={{ padding: '1rem', backgroundColor: 'var(--surface-faint)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem' }}>
                                    <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>LINE 訊息預覽：</span>
                                    {selectedMedia.length > 0 && (
                                        <span style={{ fontSize: '0.75rem', color: 'var(--accent-primary)', fontWeight: '600' }}>
                                            附帶 {selectedMedia.length} 個媒體
                                        </span>
                                    )}
                                </div>
                                <LinePreviewBubble
                                    htmlContent={hasSelectedText ? getPreviewContent(true) : ''}
                                    mediaList={selectedMedia}
                                />
                            </div>
                        )}
                    </Card>

                    {/* Customer Selection Card moved below or kept aside depending on layout preference. 
                        Original layout was 2 columns. Left: Template. Right: Customers. 
                        Let's keep the split but rename titles.
                     */}
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
                    <Card title="2. 選擇客戶">
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                            <div style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
                                {selectedCustomers.length} 位已選取
                            </div>
                            <div>
                                <input
                                    type="file"
                                    ref={fileInputRef}
                                    onChange={handleFileUpload}
                                    accept=".xls,.xlsx"
                                    style={{ display: 'none' }}
                                />
                                <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => fileInputRef.current.click()}
                                    disabled={uploading}
                                >
                                    <Upload size={16} /> {uploading ? '辨識中...' : '匯入 XLS'}
                                </Button>
                            </div>
                        </div>

                        <div style={{ marginBottom: '1rem', position: 'relative' }}>
                            <Search size={16} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-secondary)' }} />
                            <input
                                type="text"
                                placeholder="搜尋客戶名稱或 LINE ID..."
                                value={searchTerm}
                                onChange={e => setSearchTerm(e.target.value)}
                                style={{
                                    width: '100%',
                                    padding: '10px 10px 10px 36px',
                                    borderRadius: '6px',
                                    border: '1px solid var(--border-color)',
                                    backgroundColor: 'var(--bg-secondary)',
                                    color: 'var(--text-primary)',
                                    outline: 'none'
                                }}
                            />
                        </div>

                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginBottom: '1rem' }}>
                            <Button
                                variant="secondary"
                                size="sm"
                                onClick={selectAllFiltered}
                                disabled={filteredCustomers.length === 0}
                                style={{ opacity: filteredCustomers.length === 0 ? 0.5 : 1, cursor: filteredCustomers.length === 0 ? 'not-allowed' : 'pointer' }}
                            >
                                <ListChecks size={14} /> 全選
                            </Button>
                            <Button
                                variant="secondary"
                                size="sm"
                                onClick={selectEditedOnly}
                                disabled={editedFilteredCustomers.length === 0}
                                style={{ opacity: editedFilteredCustomers.length === 0 ? 0.5 : 1, cursor: editedFilteredCustomers.length === 0 ? 'not-allowed' : 'pointer' }}
                            >
                                <PenLine size={14} /> 僅已改暱稱（{editedFilteredCustomers.length}）
                            </Button>
                            <Button
                                variant="secondary"
                                size="sm"
                                onClick={clearSelection}
                                disabled={selectedCustomers.length === 0}
                                style={{ opacity: selectedCustomers.length === 0 ? 0.5 : 1, cursor: selectedCustomers.length === 0 ? 'not-allowed' : 'pointer' }}
                            >
                                <Eraser size={14} /> 清除
                            </Button>
                            <div style={{ marginLeft: 'auto', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                                已選 {selectedCustomers.length}／共 {filteredCustomers.length} 位
                            </div>
                        </div>

                        {importData && (
                            <div style={{
                                marginBottom: '1.5rem',
                                padding: '1rem',
                                border: '1px solid var(--border-color)',
                                borderRadius: '8px',
                                backgroundColor: 'var(--surface-subtle)'
                            }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.8rem' }}>
                                    <h4 style={{ fontSize: '0.9rem', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                        <Info size={14} /> 匯入結果
                                    </h4>
                                    <button
                                        onClick={() => { setImportData(null); setSelectedCustomers([]); }}
                                        style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: '1.2rem' }}
                                    >
                                        &times;
                                    </button>
                                </div>
                                <div style={{ fontSize: '0.85rem' }}>
                                    <div style={{ color: 'var(--success)', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                        <CheckCircle size={14} /> 成功對應並自動勾選 {importData.matched?.length || 0} 位客戶
                                    </div>
                                    <div style={{ color: 'var(--text-secondary)', marginBottom: '6px', marginLeft: '20px' }}>
                                        已偵測欄位: {importData.headers?.join(', ')}
                                    </div>
                                    {importData.not_found?.length > 0 && (
                                        <div style={{ color: 'var(--danger)', marginTop: '8px' }}>
                                            <div style={{ marginBottom: '6px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                    <AlertCircle size={14} /> 找不到以下自定義名稱 (共 {importData.not_found.length} 筆)：
                                                </div>
                                                <Button
                                                    variant="secondary"
                                                    size="sm"
                                                    onClick={handleDownloadNotFound}
                                                    disabled={downloading}
                                                    style={{ fontSize: '0.75rem', padding: '4px 10px' }}
                                                >
                                                    <Download size={12} /> {downloading ? '下載中...' : '下載 Excel'}
                                                </Button>
                                            </div>
                                            <div style={{
                                                maxHeight: '100px',
                                                overflowY: 'auto',
                                                backgroundColor: 'rgba(239, 68, 68, 0.05)',
                                                padding: '10px',
                                                borderRadius: '6px',
                                                fontSize: '0.8rem',
                                                color: 'var(--text-secondary)',
                                                lineHeight: '1.6'
                                            }}>
                                                {importData.not_found.join(', ')}
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}

                        <div style={{ maxHeight: '350px', overflowY: 'auto', border: '1px solid var(--border-color)', borderRadius: '8px' }}>
                            {filteredCustomers.map(c => (
                                <div
                                    key={c.id}
                                    onClick={() => toggleCustomer(c.id)}
                                    style={{
                                        padding: '12px',
                                        borderBottom: '1px solid var(--divider)',
                                        cursor: 'pointer',
                                        backgroundColor: selectedCustomers.includes(c.id) ? 'rgba(59, 130, 246, 0.12)' : 'transparent',
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        transition: 'background-color 0.2s'
                                    }}
                                >
                                    <div>
                                        <div style={{ fontWeight: '500', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                            {c.custom_name || c.name || '未命名'}
                                            {isNameEdited(c) && (
                                                <span style={{
                                                    fontSize: '0.7rem',
                                                    fontWeight: '500',
                                                    padding: '1px 6px',
                                                    borderRadius: '4px',
                                                    backgroundColor: 'rgba(59, 130, 246, 0.15)',
                                                    color: 'var(--accent-primary)'
                                                }}>
                                                    已改暱稱
                                                </span>
                                            )}
                                        </div>
                                        <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                                            {isNameEdited(c) && c.line_display_name && (
                                                <span>LINE：{c.line_display_name} · </span>
                                            )}
                                            <span style={{ fontFamily: 'monospace' }}>{c.line_uid}</span>
                                        </div>
                                    </div>
                                    {selectedCustomers.includes(c.id) && <CheckCircle size={18} color="var(--accent-primary)" />}
                                </div>
                            ))}
                            {customers.length === 0 && (
                                <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                                    無客戶資料。
                                </div>
                            )}
                        </div>
                    </Card>

                    <Card title="3. 確認並發送">
                        <div style={{ marginBottom: '1.5rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '1rem' }}>
                                <div style={{
                                    width: '45px',
                                    height: '45px',
                                    borderRadius: '50%',
                                    backgroundColor: 'rgba(59, 130, 246, 0.1)',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    color: 'var(--accent-primary)',
                                    fontSize: '1.3rem',
                                    fontWeight: 'bold'
                                }}>
                                    {selectedCustomers.length}
                                </div>
                                <div>
                                    <div style={{ fontWeight: '600' }}>位收件者</div>
                                    <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                                        {variables.length > 0 ? `使用 ${variables.length} 個自訂變數` : '無自訂變數'}
                                        {selectedMedia.length > 0 ? ` · 附帶 ${selectedMedia.length} 個媒體` : ''}
                                    </div>
                                </div>
                            </div>

                        </div>

                        {result && (() => {
                            const tone = RESULT_TONES[result.tone || (result.success ? 'success' : 'error')];
                            return (
                            <div style={{
                                padding: '1rem',
                                backgroundColor: tone.bg,
                                color: tone.color,
                                borderLeft: `4px solid ${tone.border}`,
                                borderRadius: '4px',
                                marginBottom: '1.5rem',
                                display: 'flex',
                                alignItems: 'flex-start',
                                gap: '12px'
                            }}>
                                {result.success ? <CheckCircle size={20} /> : <AlertCircle size={20} style={{ flexShrink: 0, marginTop: '2px' }} />}
                                <div>
                                    {result.suspended && (
                                        <div style={{ fontWeight: '600', marginBottom: '4px' }}>帳號已暫停使用</div>
                                    )}
                                    {result.title && (
                                        <div style={{ fontWeight: '600', marginBottom: '4px' }}>{result.title}</div>
                                    )}
                                    {result.quotaNotice && (
                                        <div style={{
                                            fontWeight: '600', marginBottom: '8px', padding: '8px 10px', borderRadius: '4px',
                                            backgroundColor: 'rgba(239, 68, 68, 0.12)', color: 'var(--danger)',
                                        }}>
                                            ⚠ {result.quotaNotice}
                                        </div>
                                    )}
                                    <span>{result.message}</span>
                                    {result.errors && result.errors.length > 0 && (
                                        <ul style={{ margin: '8px 0 0', paddingLeft: '18px', fontSize: '0.8rem', lineHeight: '1.5' }}>
                                            {result.errors.slice(0, 10).map((err, i) => (
                                                <li key={i}>{err}</li>
                                            ))}
                                            {result.errors.length > 10 && (
                                                <li>…還有 {result.errors.length - 10} 筆，詳見發送紀錄</li>
                                            )}
                                        </ul>
                                    )}
                                </div>
                            </div>
                            );
                        })()}

                        <Button
                            onClick={handlePreSend}
                            disabled={!selectedTemplate || selectedCustomers.length === 0 || sending}
                            style={{
                                width: '100%',
                                padding: '15px',
                                fontSize: '1.1rem',
                                justifyContent: 'center',
                                opacity: (!selectedTemplate || selectedCustomers.length === 0 || sending) ? 0.5 : 1,
                                cursor: 'pointer'
                            }}
                        >
                            {sending ? '發送中...' : <><Eye size={20} /> 預覽並發送</>}
                        </Button>
                    </Card>
                </div>
            </div>
        </div>
    );
};

export default SendNotification;
