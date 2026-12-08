import React from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';

const OPTIONS = [
    { value: 'system', label: '跟隨系統', icon: Monitor },
    { value: 'light', label: '亮色', icon: Sun },
    { value: 'dark', label: '深色', icon: Moon },
];

/** Segmented control for the theme preference (system / light / dark). */
const ThemeToggle = ({ style }) => {
    const { theme, setTheme } = useTheme();

    return (
        <div
            role="radiogroup"
            aria-label="主題"
            style={{
                display: 'inline-flex',
                gap: '2px',
                padding: '3px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--surface-faint)',
                ...style,
            }}
        >
            {OPTIONS.map(({ value, label, icon }) => {
                const active = theme === value;
                return (
                    <button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        aria-label={label}
                        title={label}
                        onClick={() => setTheme(value)}
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            width: '30px',
                            height: '26px',
                            borderRadius: '6px',
                            color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                            backgroundColor: active ? 'var(--bg-tertiary)' : 'transparent',
                            transition: 'background-color 0.15s, color 0.15s',
                        }}
                    >
                        {React.createElement(icon, { size: 15 })}
                    </button>
                );
            })}
        </div>
    );
};

export default ThemeToggle;
