// Use relative path - Nginx proxy will forward /api to backend
const API_URL = import.meta.env.VITE_API_URL || '/api';

import Swal from '../utils/swal';

const showSessionExpired = async () => {
    await Swal.fire({
        icon: 'warning',
        title: '登入已過期',
        text: '請重新登入以繼續使用。',
        confirmButtonText: '前往登入',
        allowOutsideClick: false,
        allowEscapeKey: false,
    });
    window.location.href = '/login';
};

// Common fetch options with credentials for cookies
const fetchOptions = {
    credentials: 'include' // include cookies in requests
};

const getHeaders = () => ({
    'Content-Type': 'application/json'
});

// Flag to prevent multiple refresh attempts
let isRefreshing = false;
let refreshSubscribers = [];

const subscribeTokenRefresh = (callback) => {
    refreshSubscribers.push(callback);
};

const onTokenRefreshed = () => {
    refreshSubscribers.forEach(callback => callback());
    refreshSubscribers = [];
};

// Wrapper for fetch with automatic token refresh
const fetchWithAuth = async (url, options = {}) => {
    // Don't set Content-Type for FormData - browser will set it automatically with boundary
    const isFormData = options.body instanceof FormData;
    const headers = isFormData
        ? { ...options.headers }
        : { ...getHeaders(), ...options.headers };

    const response = await fetch(url, {
        ...options,
        ...fetchOptions,
        headers
    });

    // If unauthorized, try to refresh token
    if (response.status === 401) {
        if (!isRefreshing) {
            isRefreshing = true;

            try {
                const refreshResponse = await fetch(`${API_URL}/auth/refresh`, {
                    method: 'POST',
                    ...fetchOptions
                });

                if (refreshResponse.ok) {
                    isRefreshing = false;
                    onTokenRefreshed();

                    // Retry original request
                    return fetch(url, {
                        ...options,
                        ...fetchOptions,
                        headers
                    });
                } else {
                    isRefreshing = false;
                    // Redirect to login
                    showSessionExpired();
                    throw new Error('Session expired');
                }
            } catch (error) {
                isRefreshing = false;
                if (error.message !== 'Session expired') {
                    showSessionExpired();
                }
                throw error;
            }
        } else {
            // Wait for token refresh
            return new Promise((resolve) => {
                subscribeTokenRefresh(() => {
                    resolve(fetch(url, {
                        ...options,
                        ...fetchOptions,
                        headers
                    }));
                });
            });
        }
    }

    return response;
};

const normalizeTemplatePayload = (data = {}) => ({
    ...data,
    media: Array.isArray(data?.media)
        ? data.media.map(m => (m && typeof m === 'object' ? Number(m.id) : Number(m))).filter(id => Number.isInteger(id) && id > 0)
        : []
});

const parseApiJson = async (res, fallbackMessage) => {
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        const err = new Error(data?.messages?.error || data?.message || data?.error || fallbackMessage);
        err.status = res.status;
        err.data = data;
        throw err;
    }
    return data;
};

export const api = {
    auth: {
        login: async (username, password) => {
            const res = await fetch(`${API_URL}/auth/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                ...fetchOptions,
                body: JSON.stringify({ username, password })
            });
            if (!res.ok) return false;
            const data = await res.json();
            return data.success ? data.user : false;
        },
        logout: async () => {
            await fetch(`${API_URL}/auth/logout`, {
                method: 'POST',
                ...fetchOptions
            });
        },
        refresh: async () => {
            const res = await fetch(`${API_URL}/auth/refresh`, {
                method: 'POST',
                ...fetchOptions
            });
            if (!res.ok) return null;
            const data = await res.json();
            return data.success ? data.user : null;
        },
        me: async () => {
            const res = await fetch(`${API_URL}/auth/me`, {
                ...fetchOptions
            });
            if (!res.ok) return null;
            return res.json();
        },
        impersonate: async (userId) => {
            const res = await fetchWithAuth(`${API_URL}/auth/impersonate/${userId}`, { method: 'POST' });
            return res.json();
        },
        stopImpersonate: async () => {
            const res = await fetchWithAuth(`${API_URL}/auth/stop-impersonate`, { method: 'POST' });
            return res.json();
        }
    },
    templates: {
        list: async () => (await fetchWithAuth(`${API_URL}/templates`)).json(),
        create: async (data) => fetchWithAuth(`${API_URL}/templates`, { method: 'POST', body: JSON.stringify(normalizeTemplatePayload(data)) }),
        update: async (id, data) => fetchWithAuth(`${API_URL}/templates/${id}`, { method: 'PUT', body: JSON.stringify(normalizeTemplatePayload(data)) }),
        delete: async (id) => fetchWithAuth(`${API_URL}/templates/${id}`, { method: 'DELETE' })
    },
    media: {
        list: async () => {
            const res = await fetchWithAuth(`${API_URL}/media`);
            const data = await res.json().catch(() => []);
            if (!res.ok) {
                const err = new Error(data?.messages?.error || data?.message || '載入媒體列表失敗');
                err.status = res.status;
                err.data = data;
                throw err;
            }
            return Array.isArray(data) ? data : [];
        },
        upload: (file, onProgress) => {
            const sendRequest = (hasRetried = false) => new Promise((resolve, reject) => {
                const xhr = new XMLHttpRequest();
                xhr.open('POST', `${API_URL}/media`);
                xhr.withCredentials = true;

                xhr.upload.onprogress = (event) => {
                    if (event.lengthComputable && typeof onProgress === 'function') {
                        const percent = Math.round((event.loaded / event.total) * 100);
                        onProgress(percent, event.loaded, event.total);
                    }
                };

                xhr.onload = async () => {
                    let data = null;
                    try {
                        data = xhr.responseText ? JSON.parse(xhr.responseText) : null;
                    } catch {
                        data = null;
                    }

                    if (xhr.status === 401 && !hasRetried) {
                        try {
                            const refreshResponse = await fetch(`${API_URL}/auth/refresh`, {
                                method: 'POST',
                                ...fetchOptions
                            });
                            if (refreshResponse.ok) {
                                if (typeof onProgress === 'function') onProgress(0, 0, file?.size || 0);
                                sendRequest(true).then(resolve, reject);
                                return;
                            }
                        } catch {
                            // Fall through to session expired handling
                        }
                        showSessionExpired();
                        reject(new Error('Session expired'));
                        return;
                    }

                    if (xhr.status >= 200 && xhr.status < 300) {
                        resolve(data);
                        return;
                    }

                    const fallbackMsg = xhr.status === 413
                        ? '檔案大小超過伺服器限制'
                        : `上傳失敗（HTTP ${xhr.status}）`;
                    const msg = data?.messages?.error || data?.message || data?.error || fallbackMsg;
                    const err = new Error(msg);
                    err.status = xhr.status;
                    err.data = data;
                    reject(err);
                };

                xhr.onerror = () => reject(new Error('網路連線錯誤，檔案上傳失敗'));
                xhr.onabort = () => reject(new Error('已取消上傳'));

                const formData = new FormData();
                formData.append('file', file);
                xhr.send(formData);
            });

            return sendRequest(false);
        },
        remove: async (id) => {
            const res = await fetchWithAuth(`${API_URL}/media/${id}`, { method: 'DELETE' });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                const err = new Error(data?.messages?.error || data?.message || '刪除媒體失敗');
                err.status = res.status;
                err.data = data;
                throw err;
            }
            return data;
        },
        /**
         * Download a media file with its original filename.
         * 1. HEAD request through fetchWithAuth (triggers the existing 401 auto refresh and surfaces 404).
         * 2. Let the browser download via <a href> — never read the file into a blob (videos up to 200MB).
         */
        download: async (item) => {
            const id = Number(item && typeof item === 'object' ? item.id : item);
            if (!Number.isInteger(id) || id <= 0) {
                throw new Error('無法下載此媒體');
            }
            const url = `${API_URL}/media/${id}/download`;
            const res = await fetchWithAuth(url, { method: 'HEAD' });
            if (!res.ok) {
                // HEAD responses have no body; fall back to SPEC-defined messages.
                const data = await res.json().catch(() => null);
                const backendMsg = data?.messages?.error || data?.message || data?.error;
                const fallback = res.status === 404
                    ? '此媒體已被刪除'
                    : res.status === 401
                        ? '登入已過期，請重新登入'
                        : `下載失敗（HTTP ${res.status}）`;
                const err = new Error(backendMsg || fallback);
                err.status = res.status;
                err.data = data;
                throw err;
            }
            const a = document.createElement('a');
            a.href = url;
            a.download = ''; // filename comes from Content-Disposition
            a.rel = 'noopener';
            a.style.display = 'none';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
        }
    },
    customers: {
        list: async (search = '') => (await fetchWithAuth(`${API_URL}/customers?search=${search}`)).json(),
        save: async (data) => fetchWithAuth(`${API_URL}/customers`, { method: 'POST', body: JSON.stringify(data) }),
        delete: async (id) => fetchWithAuth(`${API_URL}/customers/${id}`, { method: 'DELETE' })
    },
    notifications: {
        send: async (data) => {
            const started = Date.now();
            const res = await fetchWithAuth(`${API_URL}/notifications/send`, { method: 'POST', body: JSON.stringify(data) });
            const text = await res.text();
            try {
                return JSON.parse(text);
            } catch {
                // Non-JSON response: usually nginx 502/504 (timeout) or a PHP fatal error page.
                const elapsed = ((Date.now() - started) / 1000).toFixed(1);
                const snippet = text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
                console.error('[notifications.send] non-JSON response', { status: res.status, elapsed, body: text.slice(0, 2000) });
                const err = new Error(`HTTP ${res.status}（${elapsed}s）${snippet ? '：' + snippet : ''}`);
                err.status = res.status;
                throw err;
            }
        },
        importPreview: async (file) => {
            const formData = new FormData();
            formData.append('file', file);
            const res = await fetchWithAuth(`${API_URL}/notifications/import-preview`, {
                method: 'POST',
                headers: {}, // Don't set Content-Type for FormData
                body: formData
            });
            return res.json();
        },
        downloadNotFound: async (headers, notFoundNames) => {
            const res = await fetchWithAuth(`${API_URL}/notifications/download-not-found`, {
                method: 'POST',
                body: JSON.stringify({ headers, not_found: notFoundNames })
            });

            if (!res.ok) {
                throw new Error('下載失敗');
            }

            // Get filename from Content-Disposition header
            const contentDisposition = res.headers.get('Content-Disposition');
            let filename = '未匹配客戶.xlsx';
            if (contentDisposition) {
                // Support both filename= and filename*=UTF-8'' format
                const filenameMatch = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i)
                    || contentDisposition.match(/filename="?([^";]+)"?/i);
                if (filenameMatch) {
                    // filenameMatch[1] contains the actual filename, maybe URL encoded
                    try {
                        filename = decodeURIComponent(filenameMatch[1]);
                    } catch (e) {
                        filename = filenameMatch[1];
                    }
                }
            }

            // Download the file
            const blob = await res.blob();
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            window.URL.revokeObjectURL(url);
            document.body.removeChild(a);
        }
    },
    settings: {
        get: async () => (await fetchWithAuth(`${API_URL}/settings`)).json(),
        update: async (data) => fetchWithAuth(`${API_URL}/settings`, { method: 'POST', body: JSON.stringify(data) }),
        mediaBaseUrl: {
            get: async () => (await fetchWithAuth(`${API_URL}/settings/media-base-url`)).json(),
            save: async (media_base_url) => fetchWithAuth(`${API_URL}/settings/media-base-url`, {
                method: 'POST',
                body: JSON.stringify({ media_base_url })
            }),
            test: async (media_base_url) => fetchWithAuth(`${API_URL}/settings/media-base-url/test`, {
                method: 'POST',
                body: JSON.stringify(media_base_url === undefined ? {} : { media_base_url })
            })
        }
    },
    messages: {
        list: async () => (await fetchWithAuth(`${API_URL}/messages`)).json()
    },
    line: {
        getUsers: async () => (await fetchWithAuth(`${API_URL}/line/users`)).json(),
        getWebhookLogs: async (params = {}) => {
            const query = new URLSearchParams(params).toString();
            return (await fetchWithAuth(`${API_URL}/line/webhook-logs/database${query ? '?' + query : ''}`)).json();
        },
        getWebhookStats: async () => (await fetchWithAuth(`${API_URL}/line/webhook-logs/stats`)).json(),
        testWebhook: async (userId) => (await fetchWithAuth(`${API_URL}/line/webhook/test/${userId}`, { method: 'POST' })).json()
    },
    logTokens: {
        list: async () => (await fetchWithAuth(`${API_URL}/admin/log-tokens`)).json(),
        create: async (name) => (await fetchWithAuth(`${API_URL}/admin/log-tokens`, { method: 'POST', body: JSON.stringify({ name }) })).json(),
        refresh: async (id) => (await fetchWithAuth(`${API_URL}/admin/log-tokens/${id}/refresh`, { method: 'POST' })).json(),
        revoke: async (id) => (await fetchWithAuth(`${API_URL}/admin/log-tokens/${id}/revoke`, { method: 'POST' })).json(),
    },
    stats: {
        get: async () => (await fetchWithAuth(`${API_URL}/stats`)).json(),
        adminDashboard: async () => (await fetchWithAuth(`${API_URL}/admin/dashboard`)).json(),
        adminDuplicateLogs: async (params = {}) => {
            const query = new URLSearchParams(params).toString();
            return (await fetchWithAuth(`${API_URL}/admin/duplicate-send-logs${query ? '?' + query : ''}`)).json();
        }
    },
    users: {
        list: async () => (await fetchWithAuth(`${API_URL}/users`)).json(),
        me: async () => (await fetchWithAuth(`${API_URL}/users/me`)).json(),
        updateProfile: async (data) => fetchWithAuth(`${API_URL}/users/me`, { method: 'PUT', body: JSON.stringify(data) }),
        create: async (data) => fetchWithAuth(`${API_URL}/users`, { method: 'POST', body: JSON.stringify(data) }),
        update: async (id, data) => fetchWithAuth(`${API_URL}/users/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
        delete: async (id) => fetchWithAuth(`${API_URL}/users/${id}`, { method: 'DELETE' }),
        regenerateWebhook: async (id) => (await fetchWithAuth(`${API_URL}/users/${id}/regenerate-webhook`, { method: 'POST' })).json(),
        details: async (id, type = 'customers', page = 1, limit = 10) => {
            const params = new URLSearchParams({ type, page, limit }).toString();
            return (await fetchWithAuth(`${API_URL}/users/${id}/details?${params}`)).json();
        },
        testLineConfig: async (id) => (await fetchWithAuth(`${API_URL}/users/${id}/test-line-config`)).json(),
        setSuspend: async (id, isSuspended, suspendNotice = '') => {
            const res = await fetchWithAuth(`${API_URL}/users/${id}`, {
                method: 'PUT',
                body: JSON.stringify({ is_suspended: isSuspended, suspend_notice: suspendNotice })
            });
            return res.json();
        },
        setExpiry: async (id, expiresAt) => {
            const res = await fetchWithAuth(`${API_URL}/users/${id}`, {
                method: 'PUT',
                body: JSON.stringify({ expires_at: expiresAt || null })
            });
            return res.json();
        },
        adminSendStats: async (params = {}) => {
            const query = new URLSearchParams(params).toString();
            return (await fetchWithAuth(`${API_URL}/admin/user-send-stats${query ? '?' + query : ''}`)).json();
        },
        adminUserSendDetail: async (userId, params = {}) => {
            const query = new URLSearchParams(params).toString();
            return (await fetchWithAuth(`${API_URL}/admin/user-send-detail/${userId}${query ? '?' + query : ''}`)).json();
        }
    },
    activityLogs: {
        list: async (params = {}) => {
            const query = new URLSearchParams(params).toString();
            return (await fetchWithAuth(`${API_URL}/activity-logs${query ? '?' + query : ''}`)).json();
        },
        show: async (id) => (await fetchWithAuth(`${API_URL}/activity-logs/${id}`)).json(),
        stats: async () => (await fetchWithAuth(`${API_URL}/activity-logs/stats`)).json(),
        clear: async (days = 30) => fetchWithAuth(`${API_URL}/activity-logs?days=${days}`, { method: 'DELETE' })
    },
    applications: {
        // Public - no auth required (with invite code)
        apply: async (data) => {
            const res = await fetch(`${API_URL}/applications/apply`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data)
            });
            return res.json();
        },
        // Logged-in users can invite
        inviteUsers: async (users) => (await fetchWithAuth(`${API_URL}/applications/invite`, { method: 'POST', body: JSON.stringify({ users }) })).json(),
        // Admin only
        list: async (status = '') => (await fetchWithAuth(`${API_URL}/applications${status ? '?status=' + status : ''}`)).json(),
        pendingCount: async () => (await fetchWithAuth(`${API_URL}/applications/pending-count`)).json(),
        approve: async (id) => (await fetchWithAuth(`${API_URL}/applications/${id}/approve`, { method: 'POST' })).json(),
        reject: async (id, reason = '') => (await fetchWithAuth(`${API_URL}/applications/${id}/reject`, { method: 'POST', body: JSON.stringify({ reason }) })).json(),
        getInviteCode: async () => (await fetchWithAuth(`${API_URL}/applications/invite-code`)).json(),
        updateInviteCode: async (code) => (await fetchWithAuth(`${API_URL}/applications/invite-code`, { method: 'PUT', body: JSON.stringify({ invite_code: code }) })).json()
    },
    adminMedia: {
        stats: async () => {
            const res = await fetchWithAuth(`${API_URL}/admin/media/stats`);
            return parseApiJson(res, '載入媒體統計失敗');
        },
        list: async (params = {}) => {
            const cleaned = {};
            Object.entries(params).forEach(([key, val]) => {
                if (val !== undefined && val !== null && val !== '') {
                    cleaned[key] = String(val);
                }
            });
            const query = new URLSearchParams(cleaned).toString();
            const res = await fetchWithAuth(`${API_URL}/admin/media${query ? `?${query}` : ''}`);
            return parseApiJson(res, '載入媒體列表失敗');
        },
        detail: async (id) => {
            const res = await fetchWithAuth(`${API_URL}/admin/media/${id}`);
            return parseApiJson(res, '載入媒體詳細資訊失敗');
        },
        remove: async (id, force = false) => {
            const res = await fetchWithAuth(`${API_URL}/admin/media/${id}${force ? '?force=1' : ''}`, {
                method: 'DELETE'
            });
            return parseApiJson(res, '刪除媒體失敗');
        },
        batchDelete: async (ids, force = false) => {
            const res = await fetchWithAuth(`${API_URL}/admin/media/batch-delete`, {
                method: 'POST',
                body: JSON.stringify({ ids, force: Boolean(force) })
            });
            return parseApiJson(res, '批次刪除媒體失敗');
        },
        regeneratePreview: async (id) => {
            const res = await fetchWithAuth(`${API_URL}/admin/media/${id}/regenerate-preview`, {
                method: 'POST'
            });
            return parseApiJson(res, '重新產生預覽圖失敗');
        },
        integrity: async () => {
            const res = await fetchWithAuth(`${API_URL}/admin/media/integrity`);
            return parseApiJson(res, '執行一致性檢查失敗');
        },
        deleteOrphans: async (paths) => {
            const res = await fetchWithAuth(`${API_URL}/admin/media/orphans/delete`, {
                method: 'POST',
                body: JSON.stringify({ paths })
            });
            return parseApiJson(res, '清除孤兒檔失敗');
        }
    }
};
