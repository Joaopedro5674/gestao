import crypto from 'crypto';
import { NextResponse } from 'next/server';
import type { User } from '@supabase/supabase-js';
import { supabaseAdmin, isSupabaseAdminConfigured } from './supabaseAdmin';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Comparação em tempo constante via SHA-256 (evita vazamento de comprimento do segredo).
 */
function timingSafeEquals(a: string, b: string): boolean {
    const hashA = crypto.createHash('sha256').update(a).digest();
    const hashB = crypto.createHash('sha256').update(b).digest();
    return crypto.timingSafeEqual(hashA, hashB);
}

function extractBearerToken(request: Request): string | null {
    const authHeader = request.headers.get('authorization');
    if (!authHeader) return null;
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    return match ? match[1].trim() : null;
}

export async function requireAuthenticatedUser(
    request: Request
): Promise<{ user: User; errorResponse?: never } | { user?: never; errorResponse: NextResponse }> {
    if (!isSupabaseAdminConfigured()) {
        return {
            errorResponse: NextResponse.json(
                { error: 'Servidor sem configuração de credenciais Supabase.' },
                { status: 500 }
            ),
        };
    }

    const token = extractBearerToken(request);
    if (!token) {
        return {
            errorResponse: NextResponse.json(
                { error: 'Não autorizado: token de sessão ausente.' },
                { status: 401 }
            ),
        };
    }

    try {
        const { data, error } = await supabaseAdmin.auth.getUser(token);
        if (error || !data.user) {
            return {
                errorResponse: NextResponse.json(
                    { error: 'Sessão inválida ou expirada.' },
                    { status: 401 }
                ),
            };
        }
        return { user: data.user };
    } catch {
        return {
            errorResponse: NextResponse.json(
                { error: 'Serviço de autenticação temporariamente indisponível.' },
                { status: 503 }
            ),
        };
    }
}

export function requireN8nAuth(request: Request): NextResponse | null {
    const expectedKey = process.env.N8N_API_KEY;
    if (!expectedKey) {
        return NextResponse.json(
            { error: 'N8N_API_KEY não configurada no servidor.' },
            { status: 500 }
        );
    }

    const token = extractBearerToken(request);
    if (!token || !timingSafeEquals(token, expectedKey)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    return null;
}

export async function requireCronOrUserAuth(
    request: Request
): Promise<{ authorizedBy: 'cron' | 'user'; userId?: string; errorResponse?: never } | { errorResponse: NextResponse }> {
    const cronSecret = process.env.CRON_SECRET;
    const token = extractBearerToken(request);

    if (cronSecret && token && timingSafeEquals(token, cronSecret)) {
        return { authorizedBy: 'cron' };
    }

    if (token) {
        const authResult = await requireAuthenticatedUser(request);
        if (!authResult.errorResponse && authResult.user) {
            return { authorizedBy: 'user', userId: authResult.user.id };
        }
    }

    return {
        errorResponse: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    };
}

/**
 * Resolve e valida o user_id alvo para rotas n8n (via ?user_id=... ou N8N_DEFAULT_USER_ID).
 */
export function resolveAutomationUserId(request: Request): string | null {
    const { searchParams } = new URL(request.url);
    const candidate = (searchParams.get('user_id') || process.env.N8N_DEFAULT_USER_ID || '').trim();
    if (!candidate) return null;
    return UUID_REGEX.test(candidate) ? candidate : null;
}
