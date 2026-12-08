export const THEME_STORAGE_KEY = 'theme';
export const THEME_OPTIONS = ['system', 'light', 'dark'];

export function readStoredTheme() {
    try {
        const value = localStorage.getItem(THEME_STORAGE_KEY);
        return THEME_OPTIONS.includes(value) ? value : 'system';
    } catch {
        return 'system';
    }
}

export function getSystemTheme() {
    if (typeof window === 'undefined' || !window.matchMedia) return 'dark';
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}
