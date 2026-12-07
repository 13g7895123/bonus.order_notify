/**
 * Format byte count into human-readable B / KB / MB / GB / TB string.
 */
export function formatBytes(bytes) {
    if (bytes === null || bytes === undefined || bytes === '') return '-';
    const num = Number(bytes);
    if (!Number.isFinite(num) || num < 0) return '-';
    if (num < 1024) return `${num} B`;
    if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
    if (num < 1024 * 1024 * 1024) return `${(num / (1024 * 1024)).toFixed(2)} MB`;
    if (num < 1024 * 1024 * 1024 * 1024) return `${(num / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    return `${(num / (1024 * 1024 * 1024 * 1024)).toFixed(2)} TB`;
}

/**
 * Format ISO string, MySQL datetime, or Unix timestamp (seconds/ms) as YYYY/MM/DD HH:mm.
 */
export function formatDateTime(value, withSeconds = false) {
    if (value === null || value === undefined || value === '') return '-';
    let d;
    if (typeof value === 'number' || /^\d+$/.test(String(value))) {
        const num = Number(value);
        d = new Date(num < 1e12 ? num * 1000 : num);
    } else {
        d = new Date(value);
    }
    if (Number.isNaN(d.getTime())) return String(value);
    const base = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return withSeconds ? `${base}:${String(d.getSeconds()).padStart(2, '0')}` : base;
}
