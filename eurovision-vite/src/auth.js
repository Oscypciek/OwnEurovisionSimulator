import { API_BASE_URL } from './state.js';

export const AUTH_TOKEN_KEY = 'esc_auth_token_v1';
export const AUTH_USER_CACHE_KEY = 'esc_auth_user_v1';
export const AUTO_SAVE_HISTORY_KEY = 'esc_auto_save_history_v1';

let currentUser = null;
let authInitialized = false;
let resolveAuthReady;
let providersCache = null;
let providersCacheAt = 0;
let pendingToast = null;
let oauthExchangeInFlight = false;
const exchangedOAuthCodes = new Set();

export const authReady = new Promise(resolve => {
    resolveAuthReady = resolve;
});

const OAUTH_ERROR_MESSAGES = {
    access_denied: 'Sign-in was canceled.',
    state_expired: 'Login session expired. Please try signing in again.',
    missing_code: 'Missing OAuth authorization code. Please try again.',
    provider_not_configured: 'This OAuth provider is not configured on the server yet.',
    token_exchange_failed: 'Could not verify login with the provider. Please try again.',
    profile_fetch_failed: 'Could not read your profile from the provider. Please try again.'
};

function emitAuthToast(message, variant = 'success') {
    pendingToast = { message, variant };
    window.dispatchEvent(new CustomEvent('auth:toast', {
        detail: { message, variant }
    }));
}

export function consumePendingAuthToast() {
    const out = pendingToast;
    pendingToast = null;
    return out;
}

function getApiBase() {
    return String(API_BASE_URL || '').trim().replace(/\/+$/, '');
}

export function getAuthToken() {
    try {
        return localStorage.getItem(AUTH_TOKEN_KEY) || '';
    } catch {
        return '';
    }
}

function readCachedUser() {
    try {
        const raw = localStorage.getItem(AUTH_USER_CACHE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' && parsed.username ? parsed : null;
    } catch {
        return null;
    }
}

function writeCachedUser(user) {
    try {
        if (user) {
            localStorage.setItem(AUTH_USER_CACHE_KEY, JSON.stringify(user));
        } else {
            localStorage.removeItem(AUTH_USER_CACHE_KEY);
        }
    } catch {
        // Ignore storage errors
    }
}

function emitAuthChanged(reason = 'update') {
    window.dispatchEvent(new CustomEvent('auth:changed', {
        detail: { user: currentUser, reason }
    }));
}

export function getCurrentUser() {
    return currentUser;
}

export function isAuthenticated() {
    return Boolean(getAuthToken() && currentUser);
}

export function setAuthSession(token, user, reason = 'login') {
    try {
        if (token) {
            localStorage.setItem(AUTH_TOKEN_KEY, token);
        }
    } catch {
        // Ignore storage errors
    }
    currentUser = user || null;
    writeCachedUser(currentUser);
    emitAuthChanged(reason);
}

export function updateCachedUser(user, reason = 'profile') {
    currentUser = user || null;
    writeCachedUser(currentUser);
    emitAuthChanged(reason);
}

export function clearAuthSession(reason = 'logout') {
    const hadSession = Boolean(currentUser || getAuthToken());
    try {
        localStorage.removeItem(AUTH_TOKEN_KEY);
        localStorage.removeItem(AUTH_USER_CACHE_KEY);
    } catch {
        // Ignore storage errors
    }
    currentUser = null;
    if (hadSession || reason === 'expired') {
        emitAuthChanged(reason);
    }
}

export function getAutoSaveHistoryPref() {
    try {
        return localStorage.getItem(AUTO_SAVE_HISTORY_KEY) === 'true';
    } catch {
        return false;
    }
}

export function setAutoSaveHistoryPref(enabled) {
    try {
        localStorage.setItem(AUTO_SAVE_HISTORY_KEY, enabled ? 'true' : 'false');
    } catch {
        // Ignore storage errors
    }
}

export async function apiFetch(path, options = {}) {
    const base = getApiBase();
    if (!base) {
        throw new Error('API URL is not configured.');
    }

    const { skipAuth = false, headers: rawHeaders = {}, body: rawBody, ...rest } = options;
    const headers = { ...rawHeaders };

    let body = rawBody;
    if (body !== undefined && body !== null && typeof body === 'object' && !(body instanceof FormData)) {
        body = JSON.stringify(body);
        if (!headers['Content-Type']) {
            headers['Content-Type'] = 'application/json';
        }
    } else if (typeof body === 'string' && !headers['Content-Type']) {
        headers['Content-Type'] = 'application/json';
    }

    const token = !skipAuth ? getAuthToken() : '';
    if (token && !headers.Authorization) {
        headers.Authorization = `Bearer ${token}`;
    }

    const resp = await fetch(`${base}${path}`, {
        ...rest,
        headers,
        body
    });

    const data = await resp.json().catch(() => ({}));

    if (resp.status === 401 && token && !skipAuth) {
        clearAuthSession('expired');
    }

    if (!resp.ok) {
        const err = new Error(data?.error || `HTTP ${resp.status}`);
        err.status = resp.status;
        err.data = data;
        throw err;
    }

    return data;
}

export async function refreshMe() {
    const token = getAuthToken();
    if (!token) {
        if (currentUser) {
            clearAuthSession('logout');
        }
        return null;
    }
    try {
        const data = await apiFetch('/api/auth/me');
        if (data?.user) {
            currentUser = data.user;
            writeCachedUser(currentUser);
            emitAuthChanged('refresh');
            return currentUser;
        }
        clearAuthSession('expired');
        return null;
    } catch (err) {
        if (err.status === 401) {
            return null;
        }
        // Keep cached user on transient offline/network errors
        return currentUser;
    }
}

export async function registerAccount({ username, password, email, avatar_flag }) {
    const payload = { username, password, avatar_flag };
    if (email) payload.email = email;
    const data = await apiFetch('/api/auth/register', {
        method: 'POST',
        body: payload,
        skipAuth: true
    });
    setAuthSession(data.token, data.user, 'register');
    return data.user;
}

export async function loginAccount({ username, password }) {
    const data = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: { username, password },
        skipAuth: true
    });
    setAuthSession(data.token, data.user, 'login');
    return data.user;
}

export async function logoutAccount(allDevices = false) {
    const endpoint = allDevices ? '/api/auth/logout-all' : '/api/auth/logout';
    try {
        if (getAuthToken()) {
            await apiFetch(endpoint, { method: 'POST' });
        }
    } catch {
        // Always clear local session even if server call fails
    } finally {
        clearAuthSession(allDevices ? 'logout-all' : 'logout');
    }
}

export async function saveProfileUpdates({ username, avatar_flag, bio, email }) {
    const body = { avatar_flag, bio, email };
    if (username !== undefined) {
        body.username = username;
    }
    const data = await apiFetch('/api/profile', {
        method: 'PATCH',
        body
    });
    if (data?.user) {
        updateCachedUser(data.user, 'profile');
    }
    return data.user;
}

export async function fetchAuthProviders(force = false) {
    const now = Date.now();
    if (!force && providersCache && (now - providersCacheAt) < 5 * 60 * 1000) {
        return providersCache;
    }
    try {
        const data = await apiFetch('/api/auth/providers', { skipAuth: true });
        providersCache = {
            discord: Boolean(data?.discord),
            google: Boolean(data?.google),
            loaded: true
        };
        providersCacheAt = now;
        return providersCache;
    } catch {
        return { discord: true, google: true, loaded: false };
    }
}

export function getOAuthStartUrl(provider) {
    const base = getApiBase();
    const returnTo = `${window.location.origin}${window.location.pathname}${window.location.search}`;
    return `${base}/api/auth/oauth/${encodeURIComponent(provider)}/start?return_to=${encodeURIComponent(returnTo)}`;
}

async function handleOAuthHashCallback() {
    const rawHash = window.location.hash || '';
    if (!rawHash.includes('oauth_code=') && !rawHash.includes('oauth_error=')) {
        return false;
    }

    const params = new URLSearchParams(rawHash.replace(/^#/, ''));
    const oauthCode = params.get('oauth_code');
    const oauthError = params.get('oauth_error');

    // Immediately scrub single-use code/error from address bar & history
    try {
        history.replaceState(null, '', window.location.pathname + window.location.search);
    } catch {
        // Ignore history errors
    }

    if (oauthError) {
        const friendly = OAUTH_ERROR_MESSAGES[oauthError] || `Sign-in failed (${oauthError}).`;
        emitAuthToast(friendly, 'danger');
        return true;
    }

    if (oauthCode) {
        if (oauthExchangeInFlight || exchangedOAuthCodes.has(oauthCode)) {
            return true;
        }
        oauthExchangeInFlight = true;
        exchangedOAuthCodes.add(oauthCode);
        try {
            const data = await apiFetch('/api/auth/oauth/exchange', {
                method: 'POST',
                body: { code: oauthCode },
                skipAuth: true
            });
            if (!data?.token || !data?.user?.username) {
                throw new Error('Invalid OAuth response from server.');
            }
            setAuthSession(data.token, data.user, 'login');
            emitAuthToast(`Welcome, @${data.user.username}! Signed in successfully.`, 'success');
        } catch (err) {
            emitAuthToast(err.message || 'Could not complete OAuth sign-in.', 'danger');
        } finally {
            oauthExchangeInFlight = false;
        }
        return true;
    }

    return false;
}

export async function linkFanContest(contestCode, role = 'participant', contestName = '') {
    if (!getAuthToken() || !contestCode) return null;
    try {
        return await apiFetch('/api/fan-contests/link', {
            method: 'POST',
            body: {
                contest_code: String(contestCode).trim().toUpperCase(),
                role,
                contest_name: String(contestName || '').trim().slice(0, 100)
            }
        });
    } catch {
        // Non-blocking best-effort account link
        return null;
    }
}

export function initAuth() {
    if (authInitialized) return authReady;
    authInitialized = true;

    const token = getAuthToken();
    if (token) {
        currentUser = readCachedUser();
        if (currentUser) {
            emitAuthChanged('hydrated');
        }
    } else {
        currentUser = null;
        writeCachedUser(null);
    }

    // Keep auth state synchronized across index.html and fan-contest.html tabs
    window.addEventListener('storage', (e) => {
        if (e.key !== AUTH_TOKEN_KEY && e.key !== AUTH_USER_CACHE_KEY) return;
        const nextToken = getAuthToken();
        if (!nextToken) {
            if (currentUser) {
                currentUser = null;
                emitAuthChanged('storage-logout');
            }
            return;
        }
        currentUser = readCachedUser();
        emitAuthChanged('storage-sync');
        refreshMe();
    });

    (async () => {
        const handledOAuth = await handleOAuthHashCallback();
        if (!handledOAuth && getAuthToken()) {
            await refreshMe();
        }
        resolveAuthReady(currentUser);
    })();

    window.ESC = Object.assign(window.ESC || {}, {
        auth: {
            getAuthToken,
            getCurrentUser,
            isAuthenticated,
            apiFetch,
            refreshMe,
            fetchAuthProviders,
            getOAuthStartUrl,
            registerAccount,
            loginAccount,
            logoutAccount,
            saveProfileUpdates,
            linkFanContest,
            getAutoSaveHistoryPref,
            setAutoSaveHistoryPref
        }
    });

    return authReady;
}
