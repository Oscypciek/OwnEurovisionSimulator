// =============================================================================
// Security, Web Crypto Auth, Rate Limiting & Validation Helpers
// Pure Web Crypto API (zero Node-only dependencies) for Cloudflare Workers
// =============================================================================

export const PBKDF2_ITERATIONS = 100000;
export const SALT_BYTE_LENGTH = 16;
export const HASH_BYTE_LENGTH = 32;
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export const MAX_SCENARIO_BYTES = 200 * 1024; // 200 KB
export const MAX_RESULTS_BYTES = 200 * 1024;  // 200 KB
export const MAX_CUSTOM_COUNTRIES_BYTES = 200 * 1024; // 200 KB
export const MAX_THEME_BYTES = 320 * 1024;    // 320 KB (supports compressed custom background)
export const MAX_BG_DATA_URL_CHARS = 260000;  // ~190 KB decoded image
export const MAX_BG_HTTPS_URL_CHARS = 2048;

const encoder = new TextEncoder();

export function byteLength(str) {
    return encoder.encode(String(str ?? '')).byteLength;
}

export function bytesToHex(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
        out += bytes[i].toString(16).padStart(2, '0');
    }
    return out;
}

export function hexToBytes(hex) {
    if (typeof hex !== 'string' || hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
        return null;
    }
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) {
        out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
}

export function timingSafeEqual(a, b) {
    if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) return false;
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
        diff |= a[i] ^ b[i];
    }
    return diff === 0;
}

export async function sha256Hex(value) {
    const digest = await crypto.subtle.digest('SHA-256', encoder.encode(String(value ?? '')));
    return bytesToHex(new Uint8Array(digest));
}

export async function hashIp(ip) {
    const digest = await crypto.subtle.digest('SHA-256', encoder.encode(ip || 'unknown'));
    return bytesToHex(new Uint8Array(digest).slice(0, 12));
}

export function getClientIp(request) {
    const cfIp = request.headers.get('CF-Connecting-IP');
    if (cfIp) return cfIp.trim();
    const xff = request.headers.get('X-Forwarded-For');
    if (xff) return xff.split(',')[0].trim();
    return 'unknown';
}

export function generateSessionToken() {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    return bytesToHex(bytes);
}

export function generateId() {
    if (typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return bytesToHex(bytes);
}

async function derivePbkdf2(password, saltBytes) {
    const keyMaterial = await crypto.subtle.importKey(
        'raw',
        encoder.encode(password),
        'PBKDF2',
        false,
        ['deriveBits']
    );
    const derived = await crypto.subtle.deriveBits(
        {
            name: 'PBKDF2',
            salt: saltBytes,
            iterations: PBKDF2_ITERATIONS,
            hash: 'SHA-256'
        },
        keyMaterial,
        HASH_BYTE_LENGTH * 8
    );
    return new Uint8Array(derived);
}

export async function hashPassword(password) {
    const salt = new Uint8Array(SALT_BYTE_LENGTH);
    crypto.getRandomValues(salt);
    const derived = await derivePbkdf2(password, salt);
    return {
        saltHex: bytesToHex(salt),
        hashHex: bytesToHex(derived)
    };
}

// Constant-time password verification using Web Crypto PBKDF2-SHA256
export async function verifyPassword(password, saltHex, expectedHashHex) {
    if (typeof password !== 'string') return false;
    const saltBytes = hexToBytes(saltHex);
    const expectedBytes = hexToBytes(expectedHashHex);
    if (!saltBytes || !expectedBytes || saltBytes.length !== SALT_BYTE_LENGTH || expectedBytes.length !== HASH_BYTE_LENGTH) {
        return false;
    }
    const derived = await derivePbkdf2(password, saltBytes);
    return timingSafeEqual(derived, expectedBytes);
}

// Dummy PBKDF2 run to equalize timing when a login username does not exist
const DUMMY_SALT_HEX = '00112233445566778899aabbccddeeff';
const DUMMY_HASH_HEX = '0000000000000000000000000000000000000000000000000000000000000000';
export async function dummyPasswordVerify(password) {
    await verifyPassword(typeof password === 'string' ? password : '', DUMMY_SALT_HEX, DUMMY_HASH_HEX);
}

export function cleanText(val, maxLen) {
    if (typeof val !== 'string') return '';
    return val.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim().slice(0, maxLen);
}

export function cleanMultilineText(val, maxLen) {
    if (typeof val !== 'string') return '';
    return val.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').replace(/\r\n/g, '\n').trim().slice(0, maxLen);
}

export function validateUsername(raw) {
    if (typeof raw !== 'string') {
        return { error: 'Username is required.' };
    }
    const username = raw.trim();
    if (!/^[a-zA-Z0-9_-]{3,24}$/.test(username)) {
        return { error: 'Username must be 3-24 characters and use only letters, numbers, underscores, or hyphens.' };
    }
    return { username, usernameLower: username.toLowerCase() };
}

export function validatePassword(raw) {
    if (typeof raw !== 'string' || raw.length < 8) {
        return { error: 'Password must be at least 8 characters long.' };
    }
    if (raw.length > 128) {
        return { error: 'Password must be at most 128 characters long.' };
    }
    return { password: raw };
}

export function validateEmail(raw) {
    if (raw === undefined || raw === null || raw === '') {
        return { email: null };
    }
    if (typeof raw !== 'string') {
        return { error: 'Invalid email address.' };
    }
    const email = raw.trim().toLowerCase();
    if (!email) return { email: null };
    if (email.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        return { error: 'Please enter a valid email address.' };
    }
    return { email };
}

export function sanitizeAvatarFlag(raw) {
    if (typeof raw !== 'string') return 'eu';
    const clean = raw.trim().toLowerCase();
    if (/^[a-z0-9_-]{1,32}$/.test(clean)) return clean;
    return 'eu';
}

export function parseAndValidateJsonPayload(raw, maxBytes, label = 'JSON payload') {
    let parsed;
    if (typeof raw === 'string') {
        if (byteLength(raw) > maxBytes) {
            return { error: `${label} exceeds the ${Math.round(maxBytes / 1024)}KB size limit.` };
        }
        try {
            parsed = JSON.parse(raw);
        } catch {
            return { error: `${label} must be valid JSON.` };
        }
    } else if (raw !== null && typeof raw === 'object') {
        parsed = raw;
    } else {
        return { error: `${label} must be a JSON object or array.` };
    }

    if (parsed === null || typeof parsed !== 'object') {
        return { error: `${label} must be a JSON object or array.` };
    }

    let serialized;
    try {
        serialized = JSON.stringify(parsed);
    } catch {
        return { error: `${label} could not be serialized.` };
    }

    if (byteLength(serialized) > maxBytes) {
        return { error: `${label} exceeds the ${Math.round(maxBytes / 1024)}KB size limit.` };
    }

    return { parsed, serialized };
}

export function safeJsonParse(str, fallback = null) {
    if (typeof str !== 'string' || !str) return fallback;
    try {
        return JSON.parse(str);
    } catch {
        return fallback;
    }
}

// =============================================================================
// D1 Sliding-Window Rate Limiter (uses `auth_rate_limits` table)
// =============================================================================
export async function checkRateLimit(env, key, maxRequests, windowMs) {
    const now = Date.now();
    const row = await env.DB.prepare(
        'SELECT count, reset_at FROM auth_rate_limits WHERE key = ?'
    ).bind(key).first();

    if (!row || Number(row.reset_at) <= now) {
        const nextReset = now + windowMs;
        const stmts = [
            env.DB.prepare(
                'INSERT INTO auth_rate_limits (key, count, reset_at) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = 1, reset_at = excluded.reset_at'
            ).bind(key, nextReset)
        ];
        if (Math.random() < 0.05) {
            stmts.push(env.DB.prepare('DELETE FROM auth_rate_limits WHERE reset_at < ?').bind(now));
        }
        await env.DB.batch(stmts);
        return { allowed: true, remaining: Math.max(0, maxRequests - 1), resetAt: nextReset, retryAfterSec: 0 };
    }

    const currentCount = Number(row.count || 0);
    const resetAt = Number(row.reset_at);
    if (currentCount >= maxRequests) {
        const retryAfterSec = Math.max(1, Math.ceil((resetAt - now) / 1000));
        return { allowed: false, remaining: 0, resetAt, retryAfterSec };
    }

    await env.DB.prepare(
        'UPDATE auth_rate_limits SET count = count + 1 WHERE key = ?'
    ).bind(key).run();

    return { allowed: true, remaining: Math.max(0, maxRequests - (currentCount + 1)), resetAt, retryAfterSec: 0 };
}

// =============================================================================
// Strict Theme JSON Whitelist & Sanitizer (NEVER allows raw CSS strings)
// =============================================================================

const FORBIDDEN_THEME_KEYS = new Set([
    'css',
    'rawcss',
    'customcss',
    'style',
    'styles',
    'stylesheet',
    'html',
    'script',
    'javascript',
    'import',
    '__proto__',
    'constructor',
    'prototype'
]);

const ALLOWED_COLOR_TOKENS = new Set([
    '--bg-canvas',
    '--bg-surface',
    '--bg-surface-alt',
    '--bg-surface-hover',
    '--bg-surface-sunken',
    '--border-subtle',
    '--border-strong',
    '--text-primary',
    '--text-secondary',
    '--text-on-accent',
    '--text-on-gold',
    '--accent',
    '--accent-hover',
    '--accent-tint',
    '--accent-border',
    '--gold',
    '--gold-hover',
    '--gold-tint',
    '--gold-border',
    '--status-good',
    '--status-good-tint',
    '--status-good-border',
    '--status-bad',
    '--status-bad-tint',
    '--status-bad-border',
    '--status-warn',
    '--status-warn-tint',
    '--status-warn-border',
    '--pts-12-bg',
    '--pts-12-text',
    '--pts-10-bg',
    '--pts-10-text',
    '--pts-8-bg',
    '--pts-8-text',
    '--pts-low-bg',
    '--pts-low-text',
    '--self-vote-bg',
    '--self-vote-text',
    '--tele-revealed-bg',
    '--tele-active-bg',
    '--row-voted-bg',
    '--moving-up',
    '--moving-down'
]);

const ALLOWED_RADIUS_TOKENS = new Set([
    '--radius-sm',
    '--radius-md',
    '--radius-lg'
]);

const ALLOWED_FONT_TOKENS = new Set([
    '--font-display',
    '--font-body',
    '--font-sans'
]);

const SAFE_FONT_STACKS = new Set([
    "'Bricolage Grotesque', system-ui, -apple-system, sans-serif",
    "'DM Sans', system-ui, -apple-system, sans-serif",
    "'Inter', system-ui, -apple-system, sans-serif",
    "'Space Grotesk', system-ui, -apple-system, sans-serif",
    "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
    "'Outfit', system-ui, -apple-system, sans-serif",
    "'Syne', system-ui, -apple-system, sans-serif",
    "'Playfair Display', Georgia, serif",
    "'Lora', Georgia, serif",
    "'JetBrains Mono', ui-monospace, monospace",
    'system-ui, -apple-system, sans-serif',
    'Georgia, serif'
]);

const ALLOWED_BG_STYLES = new Set([
    'solid',
    'radial',
    'aurora',
    'stage-lights',
    'spotlight'
]);

const ALLOWED_CARD_STYLES = new Set(['flat', 'frosted', 'neon']);
const ALLOWED_TABLE_DENSITIES = new Set(['compact', 'comfortable']);
const ALLOWED_COMMAND_BAR_POSITIONS = new Set(['top', 'left', 'bottom']);
const COMMAND_SECTIONS = ['run', 'results', 'live', 'presets', 'file'];
const COMMAND_SECTIONS_SET = new Set(COMMAND_SECTIONS);
const HIDEABLE_COMMAND_SECTIONS = new Set(['results', 'live', 'presets', 'file']);
const ALLOWED_BG_FITS = new Set(['cover', 'contain', 'repeat']);
const SAFE_DATA_IMAGE_PATTERN = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const UNSAFE_BG_URL_CHARS = /[\s"'()<>\\;\x00-\x1F\x7F]/;

const DANGEROUS_CSS_PATTERN = /(?:url\s*\(|@import|expression\s*\(|javascript:|behavior\s*:|-moz-binding|[;{}<>\\\n\r])/i;

export function isValidCssColor(val) {
    if (typeof val !== 'string') return false;
    const s = val.trim();
    if (s.length === 0 || s.length > 64 || DANGEROUS_CSS_PATTERN.test(s)) return false;

    // Hex: #RGB, #RRGGBB, #RRGGBBAA
    if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(s)) {
        return true;
    }

    // rgb(r, g, b) or rgba(r, g, b, a)
    const rgbMatch = s.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(0|1|0?\.\d+))?\s*\)$/);
    if (rgbMatch) {
        const r = Number(rgbMatch[1]);
        const g = Number(rgbMatch[2]);
        const b = Number(rgbMatch[3]);
        const isRgba = s.startsWith('rgba(');
        if (isRgba && rgbMatch[4] === undefined) return false;
        if (!isRgba && rgbMatch[4] !== undefined) return false;
        return r <= 255 && g <= 255 && b <= 255;
    }

    // hsl(h, s%, l%) or hsla(h, s%, l%, a)
    const hslMatch = s.match(/^hsla?\(\s*(\d{1,3})\s*,\s*(\d{1,3})%\s*,\s*(\d{1,3})%(?:\s*,\s*(0|1|0?\.\d+))?\s*\)$/);
    if (hslMatch) {
        const h = Number(hslMatch[1]);
        const sat = Number(hslMatch[2]);
        const light = Number(hslMatch[3]);
        const isHsla = s.startsWith('hsla(');
        if (isHsla && hslMatch[4] === undefined) return false;
        if (!isHsla && hslMatch[4] !== undefined) return false;
        return h <= 360 && sat <= 100 && light <= 100;
    }

    return false;
}

function isValidRadiusPx(val) {
    if (typeof val !== 'string') return false;
    const m = val.trim().match(/^(\d{1,2})px$/);
    if (!m) return false;
    const n = Number(m[1]);
    return n >= 0 && n <= 32;
}

function hasForbiddenKeysDeep(obj, depth = 0) {
    if (depth > 4 || !obj || typeof obj !== 'object') return false;
    for (const key of Object.keys(obj)) {
        if (FORBIDDEN_THEME_KEYS.has(key.toLowerCase())) return true;
        const v = obj[key];
        if (v && typeof v === 'object' && hasForbiddenKeysDeep(v, depth + 1)) return true;
    }
    return false;
}

function sanitizeThemeUi(rawUi) {
    if (rawUi === undefined || rawUi === null) return { value: null };
    if (typeof rawUi !== 'object' || Array.isArray(rawUi)) {
        return { error: 'theme_json.ui must be a JSON object.' };
    }

    let cardStyle = 'flat';
    if (rawUi.cardStyle !== undefined) {
        if (typeof rawUi.cardStyle !== 'string' || !ALLOWED_CARD_STYLES.has(rawUi.cardStyle)) {
            return { error: 'Invalid ui.cardStyle. Allowed values: flat, frosted, neon.' };
        }
        cardStyle = rawUi.cardStyle;
    }

    let tableDensity = 'comfortable';
    if (rawUi.tableDensity !== undefined) {
        if (typeof rawUi.tableDensity !== 'string' || !ALLOWED_TABLE_DENSITIES.has(rawUi.tableDensity)) {
            return { error: 'Invalid ui.tableDensity. Allowed values: compact, comfortable.' };
        }
        tableDensity = rawUi.tableDensity;
    }

    return { value: { cardStyle, tableDensity } };
}

function sanitizeThemeLayout(rawLayout) {
    if (rawLayout === undefined || rawLayout === null) return { value: null };
    if (typeof rawLayout !== 'object' || Array.isArray(rawLayout)) {
        return { error: 'theme_json.layout must be a JSON object.' };
    }

    let commandBarPosition = 'top';
    if (rawLayout.commandBarPosition !== undefined) {
        if (typeof rawLayout.commandBarPosition !== 'string' || !ALLOWED_COMMAND_BAR_POSITIONS.has(rawLayout.commandBarPosition)) {
            return { error: 'Invalid layout.commandBarPosition. Allowed values: top, left, bottom.' };
        }
        commandBarPosition = rawLayout.commandBarPosition;
    }

    let commandSectionsOrder = [...COMMAND_SECTIONS];
    if (rawLayout.commandSectionsOrder !== undefined) {
        if (!Array.isArray(rawLayout.commandSectionsOrder) || rawLayout.commandSectionsOrder.length !== COMMAND_SECTIONS.length) {
            return { error: 'layout.commandSectionsOrder must be a permutation of [run, results, live, presets, file].' };
        }
        const seen = new Set();
        const cleaned = [];
        for (const item of rawLayout.commandSectionsOrder) {
            if (typeof item !== 'string' || !COMMAND_SECTIONS_SET.has(item) || seen.has(item)) {
                return { error: 'layout.commandSectionsOrder must be a valid permutation of [run, results, live, presets, file].' };
            }
            seen.add(item);
            cleaned.push(item);
        }
        commandSectionsOrder = cleaned;
    }

    let hiddenCommandSections = [];
    if (rawLayout.hiddenCommandSections !== undefined) {
        if (!Array.isArray(rawLayout.hiddenCommandSections)) {
            return { error: 'layout.hiddenCommandSections must be an array.' };
        }
        const seen = new Set();
        const cleaned = [];
        for (const item of rawLayout.hiddenCommandSections) {
            if (typeof item !== 'string' || !HIDEABLE_COMMAND_SECTIONS.has(item)) {
                return { error: 'layout.hiddenCommandSections may only include results, live, presets, or file (never run).' };
            }
            if (!seen.has(item)) {
                seen.add(item);
                cleaned.push(item);
            }
        }
        hiddenCommandSections = cleaned;
    }

    let workspaceSwap = false;
    if (rawLayout.workspaceSwap !== undefined) {
        if (typeof rawLayout.workspaceSwap !== 'boolean') {
            return { error: 'layout.workspaceSwap must be a boolean.' };
        }
        workspaceSwap = rawLayout.workspaceSwap;
    }

    return {
        value: {
            commandBarPosition,
            commandSectionsOrder,
            hiddenCommandSections,
            workspaceSwap
        }
    };
}

export function sanitizeThemeBackground(rawBg) {
    if (rawBg === undefined || rawBg === null) return { value: null };
    if (typeof rawBg !== 'object' || Array.isArray(rawBg)) {
        return { error: 'theme_json.background must be a JSON object.' };
    }

    let image = '';
    if (rawBg.image !== undefined && rawBg.image !== null && rawBg.image !== '') {
        if (typeof rawBg.image !== 'string') {
            return { error: 'background.image must be a string.' };
        }
        const trimmed = rawBg.image.trim();
        if (trimmed) {
            if (trimmed.startsWith('data:')) {
                if (trimmed.length > MAX_BG_DATA_URL_CHARS) {
                    return { error: 'Uploaded background image is too large (max ~190KB).' };
                }
                if (!SAFE_DATA_IMAGE_PATTERN.test(trimmed)) {
                    return { error: 'Only base64-encoded PNG, JPEG, or WebP data images are allowed (SVG is forbidden).' };
                }
                image = trimmed;
            } else if (trimmed.startsWith('https://')) {
                if (UNSAFE_BG_URL_CHARS.test(trimmed)) {
                    return { error: 'background.image contains disallowed characters.' };
                }
                if (trimmed.length > MAX_BG_HTTPS_URL_CHARS) {
                    return { error: 'background.image URL is too long (max 2048 characters).' };
                }
                let parsed;
                try {
                    parsed = new URL(trimmed);
                } catch {
                    return { error: 'background.image must be a valid https:// URL.' };
                }
                if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
                    return { error: 'background.image must use https:// without credentials.' };
                }
                image = trimmed;
            } else {
                return { error: 'background.image must be an https:// URL or a PNG/JPEG/WebP data image.' };
            }
        }
    }

    let fit = 'cover';
    if (rawBg.fit !== undefined) {
        if (typeof rawBg.fit !== 'string' || !ALLOWED_BG_FITS.has(rawBg.fit)) {
            return { error: 'Invalid background.fit. Allowed values: cover, contain, repeat.' };
        }
        fit = rawBg.fit;
    }

    let overlay = 0.55;
    if (rawBg.overlay !== undefined) {
        const n = Number(rawBg.overlay);
        if (!Number.isFinite(n)) {
            return { error: 'background.overlay must be a number between 0 and 0.92.' };
        }
        overlay = Math.round(Math.min(0.92, Math.max(0, n)) * 100) / 100;
    }

    let blur = 0;
    if (rawBg.blur !== undefined) {
        const n = Number(rawBg.blur);
        if (!Number.isFinite(n)) {
            return { error: 'background.blur must be a number between 0 and 24.' };
        }
        blur = Math.round(Math.min(24, Math.max(0, n)) * 10) / 10;
    }

    return { value: { image, fit, overlay, blur } };
}

export function sanitizeThemeJson(raw) {
    const parsedCheck = parseAndValidateJsonPayload(raw, MAX_THEME_BYTES, 'theme_json');
    if (parsedCheck.error) {
        return { error: parsedCheck.error };
    }
    const input = parsedCheck.parsed;
    if (Array.isArray(input)) {
        return { error: 'theme_json must be a JSON object.' };
    }
    if (hasForbiddenKeysDeep(input)) {
        return { error: 'Raw CSS, HTML, or script keys are not permitted in theme_json.' };
    }

    const baseMode = input.baseMode === 'light' || input.mode === 'light' ? 'light' : 'dark';
    const bgStyle = typeof input.bgStyle === 'string' && ALLOWED_BG_STYLES.has(input.bgStyle)
        ? input.bgStyle
        : 'solid';
    const accentGlow = Boolean(input.accentGlow);

    // Accept tokens nested under `input.tokens` (or `input.colors`), OR flat `--token` keys on input
    const rawTokens = (input.tokens && typeof input.tokens === 'object' && !Array.isArray(input.tokens))
        ? input.tokens
        : (input.colors && typeof input.colors === 'object' && !Array.isArray(input.colors))
            ? input.colors
            : input;

    const cleanTokens = Object.create(null);
    let tokenCount = 0;

    for (const [rawKey, rawVal] of Object.entries(rawTokens)) {
        const lowerKey = rawKey.toLowerCase();
        if (FORBIDDEN_THEME_KEYS.has(lowerKey)) {
            return { error: `Forbidden key "${rawKey}" in theme_json.` };
        }
        if (typeof rawVal !== 'string') continue;

        const key = rawKey.startsWith('--') ? rawKey.toLowerCase() : `--${rawKey.toLowerCase()}`;
        const val = rawVal.trim();

        if (DANGEROUS_CSS_PATTERN.test(val)) {
            return { error: `Invalid or unsafe CSS value for token "${key}".` };
        }

        if (ALLOWED_COLOR_TOKENS.has(key)) {
            if (!isValidCssColor(val)) {
                return { error: `Invalid color value for token "${key}". Use hex, rgb(), rgba(), hsl(), or hsla().` };
            }
            cleanTokens[key] = val;
            tokenCount++;
        } else if (ALLOWED_RADIUS_TOKENS.has(key)) {
            if (!isValidRadiusPx(val)) {
                return { error: `Invalid radius value for token "${key}". Use 0px to 32px.` };
            }
            cleanTokens[key] = val;
            tokenCount++;
        } else if (ALLOWED_FONT_TOKENS.has(key)) {
            if (!SAFE_FONT_STACKS.has(val)) {
                return { error: `Unsupported font stack for token "${key}".` };
            }
            cleanTokens[key] = val;
            tokenCount++;
        }
        // Any unknown key is stripped silently
    }

    if (tokenCount === 0) {
        return { error: 'theme_json must include at least one valid whitelisted theme token.' };
    }

    const previewColors = [];
    if (Array.isArray(input.previewColors)) {
        for (const c of input.previewColors.slice(0, 5)) {
            if (isValidCssColor(c)) previewColors.push(c.trim());
        }
    }
    if (previewColors.length === 0) {
        const fallbackKeys = ['--bg-canvas', '--bg-surface', '--accent', '--gold', '--text-primary'];
        for (const k of fallbackKeys) {
            if (cleanTokens[k]) previewColors.push(cleanTokens[k]);
        }
    }

    const uiCheck = sanitizeThemeUi(input.ui);
    if (uiCheck.error) return { error: uiCheck.error };

    const layoutCheck = sanitizeThemeLayout(input.layout);
    if (layoutCheck.error) return { error: layoutCheck.error };

    const bgCheck = sanitizeThemeBackground(input.background);
    if (bgCheck.error) return { error: bgCheck.error };

    const sanitized = {
        version: 1,
        baseMode,
        bgStyle,
        accentGlow,
        tokens: { ...cleanTokens },
        previewColors
    };
    if (uiCheck.value) {
        sanitized.ui = uiCheck.value;
    }
    if (layoutCheck.value) {
        sanitized.layout = layoutCheck.value;
    }
    if (bgCheck.value) {
        sanitized.background = bgCheck.value;
    }

    const serialized = JSON.stringify(sanitized);
    if (byteLength(serialized) > MAX_THEME_BYTES) {
        return { error: `theme_json exceeds the ${Math.round(MAX_THEME_BYTES / 1024)}KB size limit.` };
    }

    return { sanitized, serialized };
}
