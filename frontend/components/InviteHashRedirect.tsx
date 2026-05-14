'use client';

import { useEffect } from 'react';

/**
 * Supabase redirects invite/recovery callbacks to the Site URL with auth tokens
 * in the URL hash (e.g. `/#access_token=...&type=invite`). When the project's
 * Site URL is the app root, the user lands here without ever hitting our
 * dedicated /auth/accept-invite page. This component watches for that hash
 * shape and forwards to the proper handler, preserving the hash.
 */
export function InviteHashRedirect() {
    useEffect(() => {
        if (typeof window === 'undefined') return;
        if (window.location.pathname.startsWith('/auth/')) return;

        const hash = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : '';
        if (!hash) return;

        const params = new URLSearchParams(hash);
        const type = params.get('type');
        if (type === 'invite' || type === 'recovery' || type === 'signup') {
            window.location.replace(`/auth/accept-invite${window.location.hash}`);
        }
    }, []);

    return null;
}
