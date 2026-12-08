import Swal from 'sweetalert2';

/**
 * Shared SweetAlert2 defaults. background/color point at the theme CSS variables,
 * so every popup follows the current theme (and a theme switch while it is open).
 */
const ThemedSwal = Swal.mixin({
    background: 'var(--bg-secondary)',
    color: 'var(--text-primary)',
});

export default ThemedSwal;
