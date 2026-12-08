'use client';

import { supabase } from './supabaseClient';

const DEFAULT_TIMEOUT_MS = 18000;

async function doAuthedRequest(
    input: RequestInfo | URL,
    init: RequestInit,
    accessToken?: string
): Promise<Response> {
    const headers = new Headers(init.headers || {});
    if (accessToken) {
        headers.set('Authorization', `Bearer ${accessToken}`);
    }
    if (init.body && !headers.has('Content-Type') && typeof init.body === 'string') {
        headers.set('Content-Type', 'application/json');
    }

    const signal = init.signal ?? (typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
        ? AbortSignal.timeout(DEFAULT_TIMEOUT_MS)
        : undefined);

    return fetch(input, {
        ...init,
        headers,
        signal,
    });
}

/**
 * Wrapper de fetch autenticado com renovação automática de sessão em 401 (pós-hibernação mobile PWA) e timeout seguro.
 */
export async function authFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
    const { data: { session } } = await supabase.auth.getSession();
    let res = await doAuthedRequest(input, init, session?.access_token);

    if (res.status === 401) {
        const { data: refreshed } = await supabase.auth.refreshSession();
        if (refreshed.session?.access_token && refreshed.session.access_token !== session?.access_token) {
            res = await doAuthedRequest(input, init, refreshed.session.access_token);
        }
    }

    return res;
}
