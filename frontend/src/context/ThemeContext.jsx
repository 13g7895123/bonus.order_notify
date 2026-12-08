import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { THEME_OPTIONS, THEME_STORAGE_KEY, getSystemTheme, readStoredTheme } from './themeStore';

const ThemeContext = createContext(null);

export const ThemeProvider = ({ children }) => {
    const [theme, setThemeState] = useState(readStoredTheme);
    const [systemTheme, setSystemTheme] = useState(getSystemTheme);

    // Follow OS theme changes live (only matters while theme === 'system').
    useEffect(() => {
        if (!window.matchMedia) return undefined;
        const mql = window.matchMedia('(prefers-color-scheme: light)');
        const onChange = () => setSystemTheme(mql.matches ? 'light' : 'dark');
        mql.addEventListener('change', onChange);
        return () => mql.removeEventListener('change', onChange);
    }, []);

    const resolvedTheme = theme === 'system' ? systemTheme : theme;

    useEffect(() => {
        document.documentElement.setAttribute('data-theme', resolvedTheme);
    }, [resolvedTheme]);

    const setTheme = useCallback((next) => {
        if (!THEME_OPTIONS.includes(next)) return;
        setThemeState(next);
        try { localStorage.setItem(THEME_STORAGE_KEY, next); } catch { /* storage unavailable */ }
    }, []);

    const value = useMemo(() => ({ theme, resolvedTheme, setTheme }), [theme, resolvedTheme, setTheme]);

    return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

// eslint-disable-next-line react-refresh/only-export-components
export const useTheme = () => {
    const ctx = useContext(ThemeContext);
    if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
    return ctx;
};
