// Theme-aware text colours for the "r,g,b" tone strings used by stat cards and chips.
// The dark-theme values of these variables equal rgb(r,g,b), so dark mode is unchanged;
// light mode gets darker shades that keep WCAG AA contrast.
const TONE_VARS = {
    '59,130,246': 'var(--accent-primary)',
    '16,185,129': 'var(--success)',
    '239,68,68': 'var(--danger)',
    '245,158,11': 'var(--warning)',
    '139,92,246': 'var(--violet)',
    '236,72,153': 'var(--pink)',
    '107,114,128': 'var(--neutral)',
};

export function toneText(rgb) {
    return TONE_VARS[String(rgb).replace(/\s+/g, '')] || `rgb(${rgb})`;
}
