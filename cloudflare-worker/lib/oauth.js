// =============================================================================
// OAuth 2.0 Authentication (Discord & Google) — Pure Web Crypto + fetch
// Integrates directly with existing `users`, `sessions`, and Bearer auth.
// =============================================================================

import {
    SESSION_TTL_MS,
    sha256Hex,
    generateSessionToken,
    generateId,
    cleanText,
    validateEmail
} from './security.js';

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;   // 10 minutes
const OAUTH_EXCHANGE_TTL_MS = 60 * 1000;     // 60 seconds
const DEFAULT_ALLOWED_ORIGINS = [
    'https://aneadas.github.io'
];

const PROVIDERS = {
    discord: {
        authUrl: 'https://discord.com/api/oauth2/authorize',
        tokenUrl: 'https://discord.com/api/oauth2/token',
        userInfoUrl: 'https://discord.com/api/users/@me',
        scope: 'identify email'
    },
    google: {
        authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
        tokenUrl: 'https://oauth2.googleapis.com/token',
        userInfoUrl: 'https://openidconnect.googleapis.com/v1/userinfo',
        scope: 'openid email profile'
    }
};

export function getEnabledProviders(env) {
    return {
        discord: Boolean(env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET),
        google: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)
    };
}

function getProviderCredentials(env, provider) {
    if (provider === 'discord') {
        return {
            clientId: env.DISCORD_CLIENT_ID || '',
            clientSecret: env.DISCORD_CLIENT_SECRET || ''
        };
    }
    if (provider === 'google') {
        return {
            clientId: env.GOOGLE_CLIENT_ID || '',
            clientSecret: env.GOOGLE_CLIENT_SECRET || ''
        };
    }
    return { clientId: '', clientSecret: '' };
}

function isLocalDevOrigin(urlObj) {
    if (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') return false;
    const host = urlObj.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1';
}

function getAllowedOriginsSet(env) {
    const origins = new Set(DEFAULT_ALLOWED_ORIGINS);
    if (typeof env.ALLOWED_FRONTEND_ORIGINS === 'string' && env.ALLOWED_FRONTEND_ORIGINS.trim()) {
        for (const item of env.ALLOWED_FRONTEND_ORIGINS.split(',')) {
            const trimmed = item.trim().replace(/\/+$/, '');
            if (!trimmed) continue;
            try {
                const parsed = new URL(trimmed);
                origins.add(parsed.origin);
            } catch {
                // Ignore malformed origin entries
            }
        }
    }
    return origins;
}

export function validateReturnToUrl(rawReturnTo, env) {
    if (typeof rawReturnTo !== 'string' || !rawReturnTo.trim() || rawReturnTo.length > 512) {
        return null;
    }
    let parsed;
    try {
        parsed = new URL(rawReturnTo.trim());
    } catch {
        return null;
    }

    if (parsed.username || parsed.password) return null;

    const allowedOrigins = getAllowedOriginsSet(env);
    const isAllowed = (parsed.protocol === 'https:' && allowedOrigins.has(parsed.origin))
        || (allowedOrigins.has(parsed.origin) && isLocalDevOrigin(parsed))
        || isLocalDevOrigin(parsed);

    if (!isAllowed) return null;

    // Strip any existing hash so we can safely append #oauth_code= or #oauth_error=
    return `${parsed.origin}${parsed.pathname}${parsed.search}`;
}

function redirectToFrontend(returnTo, hashKey, hashValue) {
    const target = `${returnTo}#${hashKey}=${encodeURIComponent(hashValue)}`;
    return new Response(null, {
        status: 302,
        headers: {
            Location: target,
            'Cache-Control': 'no-store'
        }
    });
}

function sanitizeBaseUsername(raw) {
    const cleaned = String(raw || '')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .replace(/_{2,}/g, '_')
        .slice(0, 18);

    if (cleaned.length >= 3) return cleaned;
    if (cleaned.length > 0) return `${cleaned}_esc`;
    return 'EuroFan';
}

function randomDigits(len = 4) {
    const bytes = new Uint8Array(len);
    crypto.getRandomValues(bytes);
    let out = '';
    for (let i = 0; i < len; i++) {
        out += String(bytes[i] % 10);
    }
    return out;
}

async function allocateUniqueUsername(env, rawPreferred) {
    const base = sanitizeBaseUsername(rawPreferred);
    const firstLower = base.toLowerCase();
    const existingFirst = await env.DB.prepare(
        'SELECT id FROM users WHERE username_lower = ?'
    ).bind(firstLower).first();
    if (!existingFirst) {
        return { username: base, usernameLower: firstLower };
    }

    for (let attempt = 0; attempt < 12; attempt++) {
        const suffix = randomDigits(attempt < 6 ? 3 : 5);
        const candidate = `${base.slice(0, 24 - suffix.length - 1)}_${suffix}`;
        const lower = candidate.toLowerCase();
        const clash = await env.DB.prepare(
            'SELECT id FROM users WHERE username_lower = ?'
        ).bind(lower).first();
        if (!clash) {
            return { username: candidate, usernameLower: lower };
        }
    }

    const fallback = `EuroFan_${randomDigits(6)}`;
    return { username: fallback, usernameLower: fallback.toLowerCase() };
}

export async function getUserOAuthMeta(env, userId) {
    try {
        const res = await env.DB.prepare(
            'SELECT provider, username_changed FROM user_oauth_accounts WHERE user_id = ? ORDER BY created_at ASC'
        ).bind(userId).all();
        const rows = res.results || [];
        const providers = rows.map(r => r.provider);
        const hasOAuth = rows.length > 0;
        const alreadyChanged = rows.some(r => Number(r.username_changed || 0) === 1);
        return {
            oauth_providers: providers,
            can_change_username: hasOAuth && !alreadyChanged
        };
    } catch {
        // Graceful fallback if migration 003 has not been executed yet
        return {
            oauth_providers: [],
            can_change_username: false
        };
    }
}

export function handleGetAuthProviders(env, json) {
    return json(getEnabledProviders(env));
}

export async function handleOAuthStart(request, env, url, provider, json) {
    if (!PROVIDERS[provider]) {
        return json({ error: 'Unsupported OAuth provider.' }, 404);
    }

    const rawReturnTo = url.searchParams.get('return_to') || '';
    const returnTo = validateReturnToUrl(rawReturnTo, env);
    if (!returnTo) {
        return json({ error: 'Invalid or disallowed return_to URL.' }, 400);
    }

    const { clientId, clientSecret } = getProviderCredentials(env, provider);
    if (!clientId || !clientSecret) {
        return redirectToFrontend(returnTo, 'oauth_error', 'provider_not_configured');
    }

    const state = generateSessionToken();
    const now = Date.now();
    const expiresAt = now + OAUTH_STATE_TTL_MS;

    const stmts = [
        env.DB.prepare(
            'INSERT INTO oauth_states (state, provider, return_to, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'
        ).bind(state, provider, returnTo, now, expiresAt)
    ];
    if (Math.random() < 0.1) {
        stmts.push(env.DB.prepare('DELETE FROM oauth_states WHERE expires_at < ?').bind(now));
    }
    await env.DB.batch(stmts);

    const redirectUri = `${url.origin}/api/auth/oauth/${provider}/callback`;
    const authUrl = new URL(PROVIDERS[provider].authUrl);
    authUrl.searchParams.set('client_id', clientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', PROVIDERS[provider].scope);
    authUrl.searchParams.set('state', state);
    if (provider === 'google') {
        authUrl.searchParams.set('access_type', 'online');
        authUrl.searchParams.set('prompt', 'select_account');
    }

    return new Response(null, {
        status: 302,
        headers: {
            Location: authUrl.toString(),
            'Cache-Control': 'no-store'
        }
    });
}

async function exchangeProviderCode(provider, code, redirectUri, clientId, clientSecret) {
    const form = new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri
    });

    const tokenResp = await fetch(PROVIDERS[provider].tokenUrl, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json'
        },
        body: form.toString()
    });

    const tokenData = await tokenResp.json().catch(() => ({}));
    if (!tokenResp.ok || !tokenData.access_token) {
        throw new Error('token_exchange_failed');
    }

    const userResp = await fetch(PROVIDERS[provider].userInfoUrl, {
        headers: {
            Authorization: `Bearer ${tokenData.access_token}`,
            Accept: 'application/json'
        }
    });
    const profile = await userResp.json().catch(() => ({}));
    if (!userResp.ok) {
        throw new Error('profile_fetch_failed');
    }

    if (provider === 'discord') {
        const providerUserId = cleanText(String(profile.id || ''), 64);
        if (!providerUserId) throw new Error('missing_provider_id');
        const providerUsername = cleanText(profile.global_name || profile.username || '', 64);
        const emailCheck = validateEmail(profile.email);
        return {
            providerUserId,
            providerUsername,
            providerEmail: emailCheck.error ? null : emailCheck.email
        };
    }

    // Google OIDC userinfo
    const providerUserId = cleanText(String(profile.sub || ''), 128);
    if (!providerUserId) throw new Error('missing_provider_id');
    const rawName = profile.name || profile.given_name || (typeof profile.email === 'string' ? profile.email.split('@')[0] : '');
    const providerUsername = cleanText(rawName, 64);
    const emailCheck = validateEmail(profile.email);
    return {
        providerUserId,
        providerUsername,
        providerEmail: emailCheck.error ? null : emailCheck.email
    };
}

export async function handleOAuthCallback(request, env, url, provider, json) {
    if (!PROVIDERS[provider]) {
        return json({ error: 'Unsupported OAuth provider.' }, 404);
    }

    const stateParam = cleanText(url.searchParams.get('state') || '', 128);
    if (!stateParam) {
        return json({ error: 'Missing OAuth state parameter.' }, 400);
    }

    // Atomically consume the single-use state row to prevent concurrent replay
    const stateRow = await env.DB.prepare(
        'DELETE FROM oauth_states WHERE state = ? AND provider = ? RETURNING state, provider, return_to, expires_at'
    ).bind(stateParam, provider).first();

    if (!stateRow) {
        return json({ error: 'Invalid or already used OAuth state.' }, 400);
    }

    const returnTo = validateReturnToUrl(stateRow.return_to, env);
    if (!returnTo) {
        return json({ error: 'Invalid return destination.' }, 400);
    }

    const now = Date.now();
    if (Number(stateRow.expires_at) <= now) {
        return redirectToFrontend(returnTo, 'oauth_error', 'state_expired');
    }

    const providerError = url.searchParams.get('error');
    if (providerError) {
        return redirectToFrontend(returnTo, 'oauth_error', cleanText(providerError, 48) || 'access_denied');
    }

    const code = cleanText(url.searchParams.get('code') || '', 512);
    if (!code) {
        return redirectToFrontend(returnTo, 'oauth_error', 'missing_code');
    }

    const { clientId, clientSecret } = getProviderCredentials(env, provider);
    if (!clientId || !clientSecret) {
        return redirectToFrontend(returnTo, 'oauth_error', 'provider_not_configured');
    }

    let profile;
    try {
        const redirectUri = `${url.origin}/api/auth/oauth/${provider}/callback`;
        profile = await exchangeProviderCode(provider, code, redirectUri, clientId, clientSecret);
    } catch (err) {
        return redirectToFrontend(returnTo, 'oauth_error', err?.message || 'oauth_failed');
    }

    // Find existing linked user or provision a brand-new OAUTH_ONLY account
    const existingLink = await env.DB.prepare(
        'SELECT user_id FROM user_oauth_accounts WHERE provider = ? AND provider_user_id = ?'
    ).bind(provider, profile.providerUserId).first();

    let userId;
    if (existingLink) {
        userId = existingLink.user_id;
        await env.DB.prepare(
            'UPDATE user_oauth_accounts SET provider_username = ?, provider_email = ? WHERE provider = ? AND provider_user_id = ?'
        ).bind(profile.providerUsername || null, profile.providerEmail || null, provider, profile.providerUserId).run();
    } else {
        userId = generateId();
        const { username, usernameLower } = await allocateUniqueUsername(env, profile.providerUsername);
        await env.DB.batch([
            env.DB.prepare(
                `INSERT INTO users (id, username, username_lower, email, password_hash, password_salt, avatar_flag, bio, created_at)
                 VALUES (?, ?, ?, ?, 'OAUTH_ONLY', 'OAUTH_ONLY', 'eu', '', ?)`
            ).bind(userId, username, usernameLower, profile.providerEmail, now),
            env.DB.prepare(
                `INSERT INTO user_oauth_accounts (provider, provider_user_id, user_id, provider_username, provider_email, username_changed, created_at)
                 VALUES (?, ?, ?, ?, ?, 0, ?)`
            ).bind(provider, profile.providerUserId, userId, profile.providerUsername || null, profile.providerEmail || null, now)
        ]);
    }

    // Issue short-lived single-use exchange code (60s TTL) and redirect to hash fragment
    const exchangeCode = generateSessionToken();
    const codeHash = await sha256Hex(exchangeCode);
    const codeExpiresAt = now + OAUTH_EXCHANGE_TTL_MS;

    const codeStmts = [
        env.DB.prepare(
            'INSERT INTO oauth_exchange_codes (code_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
        ).bind(codeHash, userId, now, codeExpiresAt)
    ];
    if (Math.random() < 0.1) {
        codeStmts.push(env.DB.prepare('DELETE FROM oauth_exchange_codes WHERE expires_at < ?').bind(now));
    }
    await env.DB.batch(codeStmts);

    return redirectToFrontend(returnTo, 'oauth_code', exchangeCode);
}

export async function handleOAuthExchange(request, env, json, getFollowCounts) {
    let body;
    try {
        body = await request.json();
    } catch {
        return json({ error: 'Invalid JSON body.' }, 400);
    }

    const code = typeof body?.code === 'string' ? body.code.trim() : '';
    if (!code || code.length < 16 || code.length > 256) {
        return json({ error: 'Invalid exchange code.' }, 400);
    }

    const codeHash = await sha256Hex(code);
    // Atomically consume the single-use exchange code to prevent concurrent replay
    const row = await env.DB.prepare(
        'DELETE FROM oauth_exchange_codes WHERE code_hash = ? RETURNING code_hash, user_id, expires_at'
    ).bind(codeHash).first();

    if (!row) {
        return json({ error: 'Invalid or already used login code.' }, 401);
    }

    const now = Date.now();
    if (Number(row.expires_at) <= now) {
        return json({ error: 'Login code has expired. Please try signing in again.' }, 401);
    }

    const userRow = await env.DB.prepare(
        'SELECT id, username, username_lower, email, avatar_flag, bio, created_at FROM users WHERE id = ?'
    ).bind(row.user_id).first();
    if (!userRow) {
        return json({ error: 'Account not found.' }, 401);
    }

    const sessionToken = generateSessionToken();
    const sessionHash = await sha256Hex(sessionToken);
    const expiresAt = now + SESSION_TTL_MS;

    const stmts = [
        env.DB.prepare(
            'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
        ).bind(sessionHash, userRow.id, now, expiresAt)
    ];
    if (Math.random() < 0.1) {
        stmts.push(env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now));
    }
    await env.DB.batch(stmts);

    const [counts, oauthMeta] = await Promise.all([
        getFollowCounts(env, userRow.id),
        getUserOAuthMeta(env, userRow.id)
    ]);

    return json({
        token: sessionToken,
        user: {
            id: userRow.id,
            username: userRow.username,
            email: userRow.email || null,
            avatar_flag: userRow.avatar_flag || 'eu',
            bio: userRow.bio || '',
            created_at: Number(userRow.created_at),
            followers_count: counts.followers_count,
            following_count: counts.following_count,
            oauth_providers: oauthMeta.oauth_providers,
            can_change_username: oauthMeta.can_change_username
        }
    });
}
