import { utils } from './state.js';
import { apiFetch, isAuthenticated, authReady } from './auth.js';
import { openAuthModal, showGlobalToast } from './account-ui.js';
import { showConfirm, showPrompt } from './ui-dialogs.js';

export const ACTIVE_THEME_STORAGE_KEY = 'esc_active_theme_v1';

// Curated safe Google Fonts whitelist (aligned 1:1 with backend SAFE_FONT_STACKS)
export const FONT_WHITELIST = [
    { name: 'Bricolage Grotesque', stack: "'Bricolage Grotesque', system-ui, -apple-system, sans-serif", gf: 'Bricolage+Grotesque:wght@600;700;800', builtin: true },
    { name: 'DM Sans', stack: "'DM Sans', system-ui, -apple-system, sans-serif", gf: 'DM+Sans:wght@400;500;600;700', builtin: true },
    { name: 'Space Grotesk', stack: "'Space Grotesk', system-ui, -apple-system, sans-serif", gf: 'Space+Grotesk:wght@400;500;600;700' },
    { name: 'Outfit', stack: "'Outfit', system-ui, -apple-system, sans-serif", gf: 'Outfit:wght@400;500;600;700' },
    { name: 'Syne', stack: "'Syne', system-ui, -apple-system, sans-serif", gf: 'Syne:wght@600;700;800' },
    { name: 'Plus Jakarta Sans', stack: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif", gf: 'Plus+Jakarta+Sans:wght@400;500;600;700' },
    { name: 'Inter', stack: "'Inter', system-ui, -apple-system, sans-serif", gf: 'Inter:wght@400;500;600;700' },
    { name: 'Playfair Display', stack: "'Playfair Display', Georgia, serif", gf: 'Playfair+Display:wght@600;700;800' },
    { name: 'Lora', stack: "'Lora', Georgia, serif", gf: 'Lora:wght@400;500;600;700' },
    { name: 'JetBrains Mono', stack: "'JetBrains Mono', ui-monospace, monospace", gf: 'JetBrains+Mono:wght@400;600;700' }
];

const FONT_BY_NAME = new Map(FONT_WHITELIST.map(f => [f.name, f]));
const FONT_BY_STACK = new Map(FONT_WHITELIST.map(f => [f.stack, f]));

const RADIUS_PRESETS = {
    sharp: { sm: '2px', md: '4px', lg: '6px' },
    default: { sm: '6px', md: '10px', lg: '14px' },
    rounded: { sm: '10px', md: '16px', lg: '22px' },
    pill: { sm: '14px', md: '20px', lg: '28px' }
};

export const COMMAND_SECTIONS_META = [
    { id: 'run', label: 'Run (Generate / Reset)', lockVisible: true },
    { id: 'results', label: 'Results (Final / Semis)', lockVisible: false },
    { id: 'live', label: 'Live Broadcast', lockVisible: false },
    { id: 'presets', label: 'Presets', lockVisible: false },
    { id: 'file', label: 'File & Export', lockVisible: false }
];

const DEFAULT_SECTION_ORDER = ['run', 'results', 'live', 'presets', 'file'];
const HIDEABLE_SECTIONS = new Set(['results', 'live', 'presets', 'file']);
const ALLOWED_BG_FITS = new Set(['cover', 'contain', 'repeat']);
const SAFE_DATA_IMAGE_PATTERN = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const UNSAFE_BG_URL_CHARS = /[\s"'()<>\\;\x00-\x1F\x7F]/;
const MAX_BG_DATA_URL_CHARS = 260000;
const MAX_BG_UPLOAD_RAW_BYTES = 180 * 1024; // Strictly under 180 KB decoded
const MAX_BG_HTTPS_URL_CHARS = 2048;

const DEFAULT_BACKGROUND = {
    image: '',
    fit: 'cover',
    overlay: 0.55,
    blur: 0
};

export const THEME_PRESETS = [
    {
        id: 'broadcast-default',
        name: 'Broadcast Default',
        isNativeDefault: true,
        theme: {
            schema: 'THEME_SCHEMA_V1',
            baseMode: 'dark',
            colors: {
                bg: '#131311',
                surface: '#1C1C19',
                surfaceAlt: '#242420',
                text: '#F2F1EC',
                textMuted: '#A1A097',
                accent: '#5B7FFF',
                accentHover: '#7494FF',
                gold: '#F2BC3D',
                border: '#2E2E29'
            },
            fonts: {
                headingFont: 'Bricolage Grotesque',
                bodyFont: 'DM Sans'
            },
            style: {
                radius: 'default',
                cardStyle: 'flat',
                tableDensity: 'comfortable'
            },
            layout: {
                commandBarPosition: 'top',
                commandSectionsOrder: [...DEFAULT_SECTION_ORDER],
                hiddenCommandSections: [],
                workspaceSwap: false
            },
            background: { ...DEFAULT_BACKGROUND }
        }
    },
    {
        id: 'midnight-arena',
        name: 'Midnight Arena',
        theme: {
            schema: 'THEME_SCHEMA_V1',
            baseMode: 'dark',
            colors: {
                bg: '#090D1A',
                surface: '#11182D',
                surfaceAlt: '#192340',
                text: '#F1F5FF',
                textMuted: '#9AA8CC',
                accent: '#4F7CFF',
                accentHover: '#6E95FF',
                gold: '#F5B82E',
                border: '#243259'
            },
            fonts: {
                headingFont: 'Space Grotesk',
                bodyFont: 'DM Sans'
            },
            style: {
                radius: 'rounded',
                cardStyle: 'neon',
                tableDensity: 'comfortable'
            },
            layout: {
                commandBarPosition: 'top',
                commandSectionsOrder: [...DEFAULT_SECTION_ORDER],
                hiddenCommandSections: [],
                workspaceSwap: false
            }
        }
    },
    {
        id: 'stockholm-frost',
        name: 'Stockholm Frost',
        theme: {
            schema: 'THEME_SCHEMA_V1',
            baseMode: 'light',
            colors: {
                bg: '#EEF4FA',
                surface: '#FFFFFF',
                surfaceAlt: '#E2ECF5',
                text: '#0F172A',
                textMuted: '#475569',
                accent: '#0284C7',
                accentHover: '#0369A1',
                gold: '#D97706',
                border: '#CBD5E1'
            },
            fonts: {
                headingFont: 'Outfit',
                bodyFont: 'Inter'
            },
            style: {
                radius: 'rounded',
                cardStyle: 'frosted',
                tableDensity: 'comfortable'
            },
            layout: {
                commandBarPosition: 'top',
                commandSectionsOrder: [...DEFAULT_SECTION_ORDER],
                hiddenCommandSections: [],
                workspaceSwap: false
            }
        }
    },
    {
        id: 'retro-1998',
        name: 'Retro 1998',
        theme: {
            schema: 'THEME_SCHEMA_V1',
            baseMode: 'dark',
            colors: {
                bg: '#111428',
                surface: '#1A1F3C',
                surfaceAlt: '#242A4F',
                text: '#F7F3E8',
                textMuted: '#B3B0C9',
                accent: '#8B5CF6',
                accentHover: '#A78BFA',
                gold: '#F2C14E',
                border: '#333A68'
            },
            fonts: {
                headingFont: 'Playfair Display',
                bodyFont: 'Lora'
            },
            style: {
                radius: 'sharp',
                cardStyle: 'flat',
                tableDensity: 'compact'
            },
            layout: {
                commandBarPosition: 'top',
                commandSectionsOrder: [...DEFAULT_SECTION_ORDER],
                hiddenCommandSections: [],
                workspaceSwap: false
            }
        }
    }
];

const MANAGED_CSS_VARS = [
    '--bg-canvas',
    '--bg-surface',
    '--bg-surface-alt',
    '--bg-surface-hover',
    '--bg-surface-sunken',
    '--text-primary',
    '--text-secondary',
    '--text-on-accent',
    '--accent',
    '--accent-hover',
    '--accent-tint',
    '--accent-border',
    '--gold',
    '--gold-hover',
    '--gold-tint',
    '--gold-border',
    '--border-subtle',
    '--border-strong',
    '--radius-sm',
    '--radius-md',
    '--radius-lg',
    '--font-display',
    '--font-body',
    '--font-sans',
    '--bs-font-sans-serif',
    '--bs-body-font-family'
];

let studioInitialized = false;
let activeTheme = null; // null means native Broadcast Default (no custom overrides)
let draftTheme = cloneTheme(THEME_PRESETS[0].theme);
let previewBackup = null;
let myThemesCache = [];
let isSavingTheme = false;
let loadedGoogleFonts = new Set(['Bricolage Grotesque', 'DM Sans']);

function cloneTheme(t) {
    return JSON.parse(JSON.stringify(t));
}

function isSafeHex(val) {
    return typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val.trim());
}

function normalizeHex(val, fallback) {
    if (typeof val !== 'string') return fallback;
    const s = val.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s;
    if (/^#[0-9a-fA-F]{3}$/.test(s)) {
        return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
    }
    return fallback;
}

function hexToRgb(hex) {
    const clean = normalizeHex(hex, '#2F54FF').slice(1);
    return {
        r: parseInt(clean.slice(0, 2), 16),
        g: parseInt(clean.slice(2, 4), 16),
        b: parseInt(clean.slice(4, 6), 16)
    };
}

function hexToRgba(hex, alpha) {
    const { r, g, b } = hexToRgb(hex);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function mixHex(hexA, hexB, weightB = 0.5) {
    const a = hexToRgb(hexA);
    const b = hexToRgb(hexB);
    const wA = 1 - weightB;
    const r = Math.round(a.r * wA + b.r * weightB);
    const g = Math.round(a.g * wA + b.g * weightB);
    const bl = Math.round(a.b * wA + b.b * weightB);
    return `#${[r, g, bl].map(n => Math.min(255, Math.max(0, n)).toString(16).padStart(2, '0')).join('')}`;
}

function getContrastTextColor(hex) {
    const { r, g, b } = hexToRgb(hex);
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return lum > 0.64 ? '#12131A' : '#FFFFFF';
}

function inferRadiusPreset(radiusMd) {
    if (radiusMd === '4px' || radiusMd === '2px') return 'sharp';
    if (radiusMd === '16px' || radiusMd === '14px') return 'rounded';
    if (radiusMd === '20px' || radiusMd === '24px') return 'pill';
    return 'default';
}

export function sanitizeBackgroundImage(raw) {
    if (typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed) return '';

    if (trimmed.startsWith('data:')) {
        if (trimmed.length > MAX_BG_DATA_URL_CHARS) return '';
        return SAFE_DATA_IMAGE_PATTERN.test(trimmed) ? trimmed : '';
    }

    if (trimmed.startsWith('https://')) {
        if (UNSAFE_BG_URL_CHARS.test(trimmed)) return '';
        if (trimmed.length > MAX_BG_HTTPS_URL_CHARS) return '';
        try {
            const u = new URL(trimmed);
            if (u.protocol !== 'https:' || u.username || u.password) return '';
            return trimmed;
        } catch {
            return '';
        }
    }

    return '';
}

function normalizeBackground(rawBg) {
    if (!rawBg || typeof rawBg !== 'object' || Array.isArray(rawBg)) {
        return { ...DEFAULT_BACKGROUND };
    }
    const image = sanitizeBackgroundImage(rawBg.image || '');
    const fit = ALLOWED_BG_FITS.has(rawBg.fit) ? rawBg.fit : 'cover';
    const rawOverlay = Number(rawBg.overlay);
    const overlay = Number.isFinite(rawOverlay) ? Math.round(Math.min(0.9, Math.max(0, rawOverlay)) * 100) / 100 : 0.55;
    const rawBlur = Number(rawBg.blur);
    const blur = Number.isFinite(rawBlur) ? Math.round(Math.min(20, Math.max(0, rawBlur)) * 10) / 10 : 0;
    return { image, fit, overlay, blur };
}

function estimateDataUrlBytes(dataUrl) {
    const idx = dataUrl.indexOf(',');
    if (idx < 0) return 0;
    const b64 = dataUrl.slice(idx + 1);
    return Math.floor((b64.length * 3) / 4);
}

async function compressUploadedImageFile(file) {
    if (!file) throw new Error('No file selected.');
    const allowedMimes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
    if (!allowedMimes.has(file.type)) {
        throw new Error('Unsupported format. Please upload a PNG, JPEG, WebP, or GIF image (SVG is not allowed).');
    }

    const objectUrl = URL.createObjectURL(file);
    try {
        const img = await new Promise((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error('Could not decode image file.'));
            el.src = objectUrl;
        });

        const srcW = img.naturalWidth || img.width;
        const srcH = img.naturalHeight || img.height;
        if (!srcW || !srcH) throw new Error('Image has invalid dimensions.');

        let maxEdge = 1280;
        const qualities = [0.84, 0.72, 0.6, 0.48, 0.36];
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas compression is unavailable in this browser.');

        for (let pass = 0; pass < 4; pass++) {
            const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
            const w = Math.max(1, Math.round(srcW * scale));
            const h = Math.max(1, Math.round(srcH * scale));
            canvas.width = w;
            canvas.height = h;
            ctx.clearRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);

            // Detect WebP encoding support cleanly
            const probeWebp = canvas.toDataURL('image/webp', 0.8);
            const mime = probeWebp.startsWith('data:image/webp;base64,') ? 'image/webp' : 'image/jpeg';
            const formatLabel = mime === 'image/webp' ? 'WebP' : 'JPEG';

            for (const q of qualities) {
                const dataUrl = canvas.toDataURL(mime, q);
                const rawBytes = estimateDataUrlBytes(dataUrl);
                if (rawBytes <= MAX_BG_UPLOAD_RAW_BYTES && dataUrl.length <= MAX_BG_DATA_URL_CHARS && SAFE_DATA_IMAGE_PATTERN.test(dataUrl)) {
                    return {
                        dataUrl,
                        width: w,
                        height: h,
                        bytes: rawBytes,
                        format: formatLabel
                    };
                }
            }
            maxEdge = Math.round(maxEdge * 0.78);
        }

        throw new Error('Image could not be compressed under 180 KB. Please try a simpler or smaller image.');
    } finally {
        URL.revokeObjectURL(objectUrl);
    }
}

// =============================================================================
// Strict Sanitizer & Bidirectional Schema Converters
// =============================================================================

export function normalizeStudioTheme(raw) {
    const def = cloneTheme(THEME_PRESETS[0].theme);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return def;

    const baseMode = raw.baseMode === 'light' ? 'light' : 'dark';
    const tokens = raw.tokens && typeof raw.tokens === 'object' ? raw.tokens : {};
    const cIn = raw.colors && typeof raw.colors === 'object' ? raw.colors : {};

    const colors = {
        bg: normalizeHex(cIn.bg || tokens['--bg-canvas'], baseMode === 'light' ? '#F7F6F2' : def.colors.bg),
        surface: normalizeHex(cIn.surface || tokens['--bg-surface'], baseMode === 'light' ? '#FFFFFF' : def.colors.surface),
        surfaceAlt: normalizeHex(cIn.surfaceAlt || tokens['--bg-surface-alt'], baseMode === 'light' ? '#EFEEE9' : def.colors.surfaceAlt),
        text: normalizeHex(cIn.text || tokens['--text-primary'], baseMode === 'light' ? '#12131A' : def.colors.text),
        textMuted: normalizeHex(cIn.textMuted || tokens['--text-secondary'], baseMode === 'light' ? '#5F6472' : def.colors.textMuted),
        accent: normalizeHex(cIn.accent || tokens['--accent'], baseMode === 'light' ? '#2F54FF' : def.colors.accent),
        accentHover: normalizeHex(cIn.accentHover || tokens['--accent-hover'], baseMode === 'light' ? '#2140D9' : def.colors.accentHover),
        gold: normalizeHex(cIn.gold || tokens['--gold'], baseMode === 'light' ? '#E5A924' : def.colors.gold),
        border: normalizeHex(cIn.border || tokens['--border-subtle'], baseMode === 'light' ? '#E5E4DE' : def.colors.border)
    };

    const rawHeading = raw.fonts?.headingFont || FONT_BY_STACK.get(tokens['--font-display'])?.name || def.fonts.headingFont;
    const rawBody = raw.fonts?.bodyFont || FONT_BY_STACK.get(tokens['--font-body'] || tokens['--font-sans'])?.name || def.fonts.bodyFont;
    const fonts = {
        headingFont: FONT_BY_NAME.has(rawHeading) ? rawHeading : def.fonts.headingFont,
        bodyFont: FONT_BY_NAME.has(rawBody) ? rawBody : def.fonts.bodyFont
    };

    const styleIn = (raw.style && typeof raw.style === 'object') ? raw.style : (raw.ui && typeof raw.ui === 'object' ? raw.ui : {});
    const rawRadius = styleIn.radius || (tokens['--radius-md'] ? inferRadiusPreset(tokens['--radius-md']) : 'default');
    const radius = RADIUS_PRESETS[rawRadius] ? rawRadius : 'default';
    const cardStyle = ['flat', 'frosted', 'neon'].includes(styleIn.cardStyle) ? styleIn.cardStyle : 'flat';
    const tableDensity = ['compact', 'comfortable'].includes(styleIn.tableDensity) ? styleIn.tableDensity : 'comfortable';

    const layIn = (raw.layout && typeof raw.layout === 'object') ? raw.layout : {};
    const commandBarPosition = ['top', 'left', 'bottom'].includes(layIn.commandBarPosition) ? layIn.commandBarPosition : 'top';

    let commandSectionsOrder = [...DEFAULT_SECTION_ORDER];
    if (Array.isArray(layIn.commandSectionsOrder) && layIn.commandSectionsOrder.length === DEFAULT_SECTION_ORDER.length) {
        const seen = new Set();
        const valid = layIn.commandSectionsOrder.every(id => DEFAULT_SECTION_ORDER.includes(id) && !seen.has(id) && seen.add(id));
        if (valid) commandSectionsOrder = [...layIn.commandSectionsOrder];
    }

    const hiddenSet = new Set();
    if (Array.isArray(layIn.hiddenCommandSections)) {
        for (const id of layIn.hiddenCommandSections) {
            if (HIDEABLE_SECTIONS.has(id)) hiddenSet.add(id);
        }
    }

    return {
        schema: 'THEME_SCHEMA_V1',
        baseMode,
        colors,
        fonts,
        style: { radius, cardStyle, tableDensity },
        layout: {
            commandBarPosition,
            commandSectionsOrder,
            hiddenCommandSections: Array.from(hiddenSet),
            workspaceSwap: Boolean(layIn.workspaceSwap)
        },
        background: normalizeBackground(raw.background)
    };
}

// Converts THEME_SCHEMA_V1 into the strict backend `sanitizeThemeJson` payload (no forbidden `style` key!)
export function toBackendThemeJson(studioTheme) {
    const t = normalizeStudioTheme(studioTheme);
    const rad = RADIUS_PRESETS[t.style.radius] || RADIUS_PRESETS.default;
    const hFont = FONT_BY_NAME.get(t.fonts.headingFont)?.stack || FONT_WHITELIST[0].stack;
    const bFont = FONT_BY_NAME.get(t.fonts.bodyFont)?.stack || FONT_WHITELIST[1].stack;

    const payload = {
        version: 1,
        baseMode: t.baseMode,
        bgStyle: t.style.cardStyle === 'neon' ? 'stage-lights' : 'solid',
        accentGlow: t.style.cardStyle === 'neon',
        tokens: {
            '--bg-canvas': t.colors.bg,
            '--bg-surface': t.colors.surface,
            '--bg-surface-alt': t.colors.surfaceAlt,
            '--text-primary': t.colors.text,
            '--text-secondary': t.colors.textMuted,
            '--text-on-accent': getContrastTextColor(t.colors.accent),
            '--accent': t.colors.accent,
            '--accent-hover': t.colors.accentHover,
            '--accent-tint': hexToRgba(t.colors.accent, 0.14),
            '--accent-border': hexToRgba(t.colors.accent, 0.36),
            '--gold': t.colors.gold,
            '--gold-hover': mixHex(t.colors.gold, '#000000', 0.12),
            '--gold-tint': hexToRgba(t.colors.gold, 0.16),
            '--gold-border': hexToRgba(t.colors.gold, 0.42),
            '--border-subtle': t.colors.border,
            '--border-strong': mixHex(t.colors.border, t.colors.text, 0.18),
            '--radius-sm': rad.sm,
            '--radius-md': rad.md,
            '--radius-lg': rad.lg,
            '--font-display': hFont,
            '--font-body': bFont,
            '--font-sans': bFont
        },
        ui: {
            cardStyle: t.style.cardStyle,
            tableDensity: t.style.tableDensity
        },
        layout: {
            commandBarPosition: t.layout.commandBarPosition,
            commandSectionsOrder: [...t.layout.commandSectionsOrder],
            hiddenCommandSections: [...t.layout.hiddenCommandSections],
            workspaceSwap: Boolean(t.layout.workspaceSwap)
        },
        previewColors: [t.colors.bg, t.colors.surface, t.colors.accent, t.colors.gold, t.colors.text]
    };

    if (t.background && t.background.image) {
        payload.background = {
            image: t.background.image,
            fit: t.background.fit,
            overlay: t.background.overlay,
            blur: t.background.blur
        };
    }

    return payload;
}

// =============================================================================
// Dynamic Google Fonts Loader (Whitelist Only)
// =============================================================================

function ensureFontsLoaded(...fontNames) {
    for (const name of fontNames) {
        if (!name || !FONT_BY_NAME.has(name) || loadedGoogleFonts.has(name)) continue;
        const entry = FONT_BY_NAME.get(name);
        loadedGoogleFonts.add(name);
        if (!entry || entry.builtin || !entry.gf) continue;

        const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        const linkId = `esc-gfont-${slug}`;
        if (document.getElementById(linkId)) continue;

        const link = document.createElement('link');
        link.id = linkId;
        link.rel = 'stylesheet';
        link.href = `https://fonts.googleapis.com/css2?family=${entry.gf}&display=swap`;
        document.head.appendChild(link);
    }
}

function preloadPresetFonts() {
    const names = [];
    for (const preset of THEME_PRESETS) {
        if (preset.theme?.fonts?.headingFont) names.push(preset.theme.fonts.headingFont);
        if (preset.theme?.fonts?.bodyFont) names.push(preset.theme.fonts.bodyFont);
    }
    ensureFontsLoaded(...names);
}

// =============================================================================
// Live Theme & Layout Application Engine
// =============================================================================

function syncDarkModeToggleLabel() {
    const toggleBtn = document.getElementById('toggleDarkMode');
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    const isDark = document.body.classList.contains('dark-mode');
    if (themeMeta) {
        themeMeta.setAttribute('content', activeTheme?.colors?.bg || (isDark ? '#131311' : '#F7F6F2'));
    }
    document.documentElement.style.colorScheme = isDark ? 'dark' : 'light';
    if (!toggleBtn) return;
    toggleBtn.innerHTML = isDark
        ? '<i class="bi bi-sun-fill" aria-hidden="true"></i>Light mode'
        : '<i class="bi bi-moon-stars-fill" aria-hidden="true"></i>Dark mode';
}

function applyCommandSectionOrderAndVisibility(layout) {
    const sections = document.querySelectorAll('#menuCardRow .menu-section[data-command-section]');
    if (!sections.length) return;
    if (!layout) {
        sections.forEach(sec => {
            sec.style.removeProperty('order');
            if (sec.getAttribute('style') === '') {
                sec.removeAttribute('style');
            }
            sec.classList.remove('is-command-hidden');
        });
        return;
    }
    const order = layout.commandSectionsOrder || DEFAULT_SECTION_ORDER;
    const hidden = new Set(layout.hiddenCommandSections || []);

    sections.forEach(sec => {
        const id = sec.dataset.commandSection;
        const idx = order.indexOf(id);
        sec.style.order = idx >= 0 ? String(idx) : '';
        const shouldHide = id !== 'run' && hidden.has(id);
        sec.classList.toggle('is-command-hidden', shouldHide);
    });
}

function ensureCustomBgLayer() {
    let layer = document.getElementById('tsCustomBgLayer');
    if (layer) return layer;
    layer = document.createElement('div');
    layer.id = 'tsCustomBgLayer';
    layer.className = 'ts-custom-bg-layer';
    layer.setAttribute('aria-hidden', 'true');
    layer.style.display = 'none';

    const imgDiv = document.createElement('div');
    imgDiv.className = 'ts-custom-bg-image';
    const overlayDiv = document.createElement('div');
    overlayDiv.className = 'ts-custom-bg-overlay';

    layer.append(imgDiv, overlayDiv);
    document.body.insertBefore(layer, document.body.firstChild);
    return layer;
}

function applyCustomBackgroundLayer(background) {
    const bg = normalizeBackground(background);
    const layer = document.getElementById('tsCustomBgLayer');
    if (!bg.image) {
        delete document.body.dataset.hasCustomBg;
        if (layer) {
            layer.style.display = 'none';
            const imgDiv = layer.querySelector('.ts-custom-bg-image');
            const ovDiv = layer.querySelector('.ts-custom-bg-overlay');
            if (imgDiv) {
                imgDiv.style.backgroundImage = '';
                imgDiv.style.backgroundSize = '';
                imgDiv.style.backgroundRepeat = '';
                imgDiv.style.filter = '';
            }
            if (ovDiv) {
                ovDiv.style.opacity = '';
            }
        }
        return;
    }

    const activeLayer = ensureCustomBgLayer();
    const imgDiv = activeLayer.querySelector('.ts-custom-bg-image');
    const ovDiv = activeLayer.querySelector('.ts-custom-bg-overlay');
    if (imgDiv) {
        // bg.image is strictly validated (https:// or base64 jpeg/png/webp, no quotes/parens/newlines)
        imgDiv.style.backgroundImage = `url("${bg.image}")`;
        if (bg.fit === 'contain') {
            imgDiv.style.backgroundSize = 'contain';
            imgDiv.style.backgroundRepeat = 'no-repeat';
        } else if (bg.fit === 'repeat') {
            imgDiv.style.backgroundSize = 'auto';
            imgDiv.style.backgroundRepeat = 'repeat';
        } else {
            imgDiv.style.backgroundSize = 'cover';
            imgDiv.style.backgroundRepeat = 'no-repeat';
        }
        imgDiv.style.filter = bg.blur > 0 ? `blur(${bg.blur}px)` : 'none';
    }
    if (ovDiv) {
        ovDiv.style.opacity = String(bg.overlay);
    }
    activeLayer.style.display = 'block';
    document.body.dataset.hasCustomBg = '1';
}

export function resetThemeToDefault({ persist = true } = {}) {
    activeTheme = null;
    previewBackup = null;
    hidePreviewBanner();

    for (const v of MANAGED_CSS_VARS) {
        document.documentElement.style.removeProperty(v);
        document.body.style.removeProperty(v);
    }

    delete document.body.dataset.customTheme;
    delete document.body.dataset.cardStyle;
    delete document.body.dataset.tableDensity;
    delete document.body.dataset.cmdPos;
    delete document.body.dataset.workspaceSwap;
    applyCustomBackgroundLayer(null);

    applyCommandSectionOrderAndVisibility(null);

    const savedDark = localStorage.getItem('darkMode');
    if (savedDark === 'disabled') {
        document.body.classList.remove('dark-mode');
    } else {
        document.body.classList.add('dark-mode');
    }
    syncDarkModeToggleLabel();

    if (persist) {
        try {
            localStorage.removeItem(ACTIVE_THEME_STORAGE_KEY);
        } catch {
            // Ignore storage errors
        }
    }

    draftTheme = cloneTheme(THEME_PRESETS[0].theme);
    const errEl = document.getElementById('tsBgErrorText');
    if (errEl) errEl.style.display = 'none';
    syncDrawerInputs();
}

export function applyStudioTheme(rawTheme, { persist = true, isPreview = false } = {}) {
    const t = normalizeStudioTheme(rawTheme);
    activeTheme = t;
    draftTheme = cloneTheme(t);

    ensureFontsLoaded(t.fonts.headingFont, t.fonts.bodyFont);

    if (t.baseMode === 'light') {
        document.body.classList.remove('dark-mode');
    } else {
        document.body.classList.add('dark-mode');
    }

    const rad = RADIUS_PRESETS[t.style.radius] || RADIUS_PRESETS.default;
    const hStack = FONT_BY_NAME.get(t.fonts.headingFont)?.stack || FONT_WHITELIST[0].stack;
    const bStack = FONT_BY_NAME.get(t.fonts.bodyFont)?.stack || FONT_WHITELIST[1].stack;

    const varMap = {
        '--bg-canvas': t.colors.bg,
        '--bg-surface': t.colors.surface,
        '--bg-surface-alt': t.colors.surfaceAlt,
        '--bg-surface-hover': mixHex(t.colors.surfaceAlt, t.colors.text, 0.06),
        '--bg-surface-sunken': mixHex(t.colors.bg, t.colors.surface, 0.45),
        '--text-primary': t.colors.text,
        '--text-secondary': t.colors.textMuted,
        '--text-on-accent': getContrastTextColor(t.colors.accent),
        '--accent': t.colors.accent,
        '--accent-hover': t.colors.accentHover,
        '--accent-tint': hexToRgba(t.colors.accent, 0.14),
        '--accent-border': hexToRgba(t.colors.accent, 0.36),
        '--gold': t.colors.gold,
        '--gold-hover': mixHex(t.colors.gold, '#000000', 0.12),
        '--gold-tint': hexToRgba(t.colors.gold, 0.16),
        '--gold-border': hexToRgba(t.colors.gold, 0.42),
        '--border-subtle': t.colors.border,
        '--border-strong': mixHex(t.colors.border, t.colors.text, 0.18),
        '--radius-sm': rad.sm,
        '--radius-md': rad.md,
        '--radius-lg': rad.lg,
        '--font-display': hStack,
        '--font-body': bStack,
        '--font-sans': bStack,
        '--bs-font-sans-serif': bStack,
        '--bs-body-font-family': bStack
    };

    // Apply on both <html> and <body> so body.dark-mode tokens never shadow active custom themes
    for (const [k, v] of Object.entries(varMap)) {
        document.documentElement.style.setProperty(k, v);
        document.body.style.setProperty(k, v);
    }

    document.body.dataset.customTheme = '1';
    document.body.dataset.cardStyle = t.style.cardStyle;
    document.body.dataset.tableDensity = t.style.tableDensity;
    document.body.dataset.cmdPos = t.layout.commandBarPosition;
    document.body.dataset.workspaceSwap = t.layout.workspaceSwap ? 'true' : 'false';

    applyCustomBackgroundLayer(t.background);
    applyCommandSectionOrderAndVisibility(t.layout);
    syncDarkModeToggleLabel();

    if (persist && !isPreview) {
        try {
            localStorage.setItem(ACTIVE_THEME_STORAGE_KEY, JSON.stringify(t));
        } catch {
            // Ignore storage errors
        }
    }

    syncDrawerInputs();
}

export function previewCommunityTheme(themeData, authorUsername) {
    if (!themeData?.theme_json) return;
    if (!previewBackup) {
        previewBackup = activeTheme ? cloneTheme(activeTheme) : 'NATIVE_DEFAULT';
    }
    applyStudioTheme(themeData.theme_json, { persist: false, isPreview: true });
    showPreviewBanner(themeData, authorUsername);
}

function hidePreviewBanner() {
    const bar = document.getElementById('themePreviewBanner');
    if (bar) bar.style.display = 'none';
}

function showPreviewBanner(themeData, authorUsername) {
    let bar = document.getElementById('themePreviewBanner');
    if (!bar) {
        bar = document.createElement('div');
        bar.id = 'themePreviewBanner';
        bar.className = 'theme-preview-banner';
        bar.setAttribute('role', 'status');
        document.body.appendChild(bar);
    }
    bar.innerHTML = '';

    const text = document.createElement('span');
    text.textContent = `Previewing "${themeData.name || 'Community Theme'}"${authorUsername ? ` by @${authorUsername}` : ''}`;

    const actions = document.createElement('div');
    actions.className = 'd-flex gap-2';

    const applyBtn = document.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'btn btn-primary btn-sm';
    applyBtn.textContent = 'Apply & Save';
    applyBtn.addEventListener('click', () => {
        previewBackup = null;
        hidePreviewBanner();
        applyStudioTheme(themeData.theme_json, { persist: true });
        showGlobalToast(`Applied "${themeData.name || 'Community Theme'}"`, 'success');
    });

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-outline-secondary btn-sm';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', () => {
        const restore = previewBackup;
        previewBackup = null;
        hidePreviewBanner();
        if (restore === 'NATIVE_DEFAULT' || !restore) {
            resetThemeToDefault({ persist: false });
        } else {
            applyStudioTheme(restore, { persist: false });
        }
    });

    actions.append(applyBtn, cancelBtn);
    bar.append(text, actions);
    bar.style.display = 'flex';
}

// =============================================================================
// Live Floating Side Drawer UI
// =============================================================================

function injectThemeStudioDrawer() {
    if (document.getElementById('themeStudioDrawer')) return;

    const fontOptionsHtml = FONT_WHITELIST
        .map(f => `<option value="${utils.escapeHtml(f.name)}">${utils.escapeHtml(f.name)}</option>`)
        .join('');

    const presetsHtml = THEME_PRESETS
        .map(p => {
            const c = p.theme.colors;
            return `
                <button type="button" class="ts-preset-btn" data-ts-preset="${p.id}">
                    <span class="ts-preset-swatches" aria-hidden="true">
                        <span style="background:${c.bg}"></span>
                        <span style="background:${c.surface}"></span>
                        <span style="background:${c.accent}"></span>
                        <span style="background:${c.gold}"></span>
                    </span>
                    <span class="ts-preset-name">${utils.escapeHtml(p.name)}</span>
                </button>
            `;
        })
        .join('');

    const colorFields = [
        ['bg', 'Canvas BG'],
        ['surface', 'Surface'],
        ['surfaceAlt', 'Surface Alt'],
        ['text', 'Primary Text'],
        ['textMuted', 'Muted Text'],
        ['accent', 'Accent'],
        ['accentHover', 'Accent Hover'],
        ['gold', '12pt Gold'],
        ['border', 'Border']
    ];
    const colorPickersHtml = colorFields
        .map(([key, label]) => `
            <label class="ts-color-field">
                <input type="color" data-ts-color="${key}" value="#131311">
                <span>${label}</span>
            </label>
        `)
        .join('');

    const html = `
    <aside id="themeStudioDrawer" class="theme-studio-drawer" aria-label="Theme and Layout Studio" aria-hidden="true">
        <div class="ts-header">
            <div>
                <h2 class="h6 fw-bold m-0"><i class="bi bi-palette-fill me-2" style="color: var(--accent);" aria-hidden="true"></i>Theme &amp; Layout Studio</h2>
                <div class="small text-muted">Live preview · zero raw CSS</div>
            </div>
            <button type="button" id="tsCloseBtn" class="btn-close" aria-label="Close Theme Studio"></button>
        </div>

        <div class="ts-body">
            <!-- Starter Presets -->
            <section class="ts-section">
                <div class="ts-section-title">Starter Presets</div>
                <div class="ts-preset-grid">${presetsHtml}</div>
            </section>

            <!-- Base Mode & Colors -->
            <section class="ts-section">
                <div class="d-flex justify-content-between align-items-center mb-2">
                    <div class="ts-section-title m-0">Colors</div>
                    <div class="btn-group btn-group-sm" role="group" aria-label="Base mode">
                        <button type="button" class="btn btn-outline-secondary" data-ts-basemode="dark">Dark</button>
                        <button type="button" class="btn btn-outline-secondary" data-ts-basemode="light">Light</button>
                    </div>
                </div>
                <div class="ts-color-grid">${colorPickersHtml}</div>
            </section>

            <!-- Typography -->
            <section class="ts-section">
                <div class="ts-section-title">Typography</div>
                <div class="row g-2">
                    <div class="col-6">
                        <label for="tsHeadingFont" class="form-label small mb-1">Heading Font</label>
                        <select id="tsHeadingFont" class="form-select form-select-sm">${fontOptionsHtml}</select>
                    </div>
                    <div class="col-6">
                        <label for="tsBodyFont" class="form-label small mb-1">Body Font</label>
                        <select id="tsBodyFont" class="form-select form-select-sm">${fontOptionsHtml}</select>
                    </div>
                </div>
            </section>

            <!-- Surface & Table Style -->
            <section class="ts-section">
                <div class="ts-section-title">Surface &amp; Density</div>
                <div class="mb-2">
                    <div class="small text-muted mb-1">Corner Radius</div>
                    <div class="ts-pill-row" role="group" aria-label="Corner radius">
                        <button type="button" class="ts-chip-btn" data-ts-radius="sharp">Sharp</button>
                        <button type="button" class="ts-chip-btn" data-ts-radius="default">Default</button>
                        <button type="button" class="ts-chip-btn" data-ts-radius="rounded">Rounded</button>
                        <button type="button" class="ts-chip-btn" data-ts-radius="pill">Pill</button>
                    </div>
                </div>
                <div class="mb-2">
                    <div class="small text-muted mb-1">Card Style</div>
                    <div class="ts-pill-row" role="group" aria-label="Card style">
                        <button type="button" class="ts-chip-btn" data-ts-card="flat">Flat</button>
                        <button type="button" class="ts-chip-btn" data-ts-card="frosted">Frosted</button>
                        <button type="button" class="ts-chip-btn" data-ts-card="neon">Neon</button>
                    </div>
                </div>
                <div>
                    <div class="small text-muted mb-1">Table Density</div>
                    <div class="ts-pill-row" role="group" aria-label="Table density">
                        <button type="button" class="ts-chip-btn" data-ts-density="comfortable">Comfortable</button>
                        <button type="button" class="ts-chip-btn" data-ts-density="compact">Compact</button>
                    </div>
                </div>
            </section>

            <!-- Custom Background -->
            <section class="ts-section">
                <div class="d-flex justify-content-between align-items-center mb-2">
                    <div class="ts-section-title m-0">Custom Background</div>
                    <button type="button" id="tsBgRemoveBtn" class="btn btn-link btn-sm text-danger p-0" style="display: none; text-decoration: none;">
                        <i class="bi bi-x-circle me-1" aria-hidden="true"></i>Remove
                    </button>
                </div>

                <div class="input-group input-group-sm mb-2">
                    <input type="url" id="tsBgUrlInput" class="form-control" maxlength="2048" placeholder="https://… image URL" aria-label="Background image URL">
                    <button type="button" id="tsBgUrlApplyBtn" class="btn btn-outline-primary">Apply</button>
                </div>

                <div class="d-flex align-items-center gap-2 mb-2">
                    <button type="button" id="tsBgUploadBtn" class="btn btn-outline-secondary btn-sm flex-grow-1">
                        <i class="bi bi-upload me-1" aria-hidden="true"></i>Upload Image (auto-optimized)
                    </button>
                    <input type="file" id="tsBgFileInput" accept="image/png,image/jpeg,image/webp,image/gif" style="display: none;" aria-label="Upload custom background image">
                </div>

                <div id="tsBgErrorText" class="small text-danger mb-2" style="display: none;" role="alert"></div>

                <div id="tsBgPreviewWrap" class="ts-bg-preview-box mb-2" style="display: none;">
                    <img id="tsBgPreviewImg" class="ts-bg-preview-thumb" alt="Custom background preview">
                    <div id="tsBgMetaText" class="small text-muted text-truncate"></div>
                </div>

                <div class="mb-2">
                    <div class="small text-muted mb-1">Background Fit</div>
                    <div class="ts-pill-row" role="group" aria-label="Background fit">
                        <button type="button" class="ts-chip-btn" data-ts-bgfit="cover">Cover</button>
                        <button type="button" class="ts-chip-btn" data-ts-bgfit="contain">Contain</button>
                        <button type="button" class="ts-chip-btn" data-ts-bgfit="repeat">Tile (Repeat)</button>
                    </div>
                </div>

                <div class="mb-2">
                    <div class="d-flex justify-content-between align-items-center small text-muted mb-1">
                        <label for="tsBgOverlaySlider" class="m-0">Overlay Tint Opacity</label>
                        <span id="tsBgOverlayVal" class="tabular-nums fw-semibold">55%</span>
                    </div>
                    <input type="range" id="tsBgOverlaySlider" class="form-range" min="0" max="90" step="1" value="55">
                </div>

                <div>
                    <div class="d-flex justify-content-between align-items-center small text-muted mb-1">
                        <label for="tsBgBlurSlider" class="m-0">Background Blur</label>
                        <span id="tsBgBlurVal" class="tabular-nums fw-semibold">0px</span>
                    </div>
                    <input type="range" id="tsBgBlurSlider" class="form-range" min="0" max="20" step="1" value="0">
                </div>
            </section>

            <!-- Layout Controls -->
            <section class="ts-section" id="tsLayoutSection">
                <div class="ts-section-title">Broadcast Layout</div>
                <div class="mb-2">
                    <div class="small text-muted mb-1">Command Bar Position (Desktop)</div>
                    <div class="ts-pill-row" role="group" aria-label="Command bar position">
                        <button type="button" class="ts-chip-btn" data-ts-cmdpos="top">Top</button>
                        <button type="button" class="ts-chip-btn" data-ts-cmdpos="left">Left Sidebar</button>
                        <button type="button" class="ts-chip-btn" data-ts-cmdpos="bottom">Bottom Dock</button>
                    </div>
                </div>

                <div class="mb-2">
                    <div class="small text-muted mb-1">Command Bar Sections Order &amp; Visibility</div>
                    <div id="tsSectionOrderList" class="ts-order-list"></div>
                </div>

                <div class="form-check form-switch mt-2">
                    <input class="form-check-input" type="checkbox" id="tsWorkspaceSwap">
                    <label class="form-check-label small" for="tsWorkspaceSwap">Swap Setup Columns (Inspector Left / Roster Right)</label>
                </div>
            </section>

            <!-- Save / Publish to Cloud -->
            <section class="ts-section">
                <div class="ts-section-title">Save &amp; Share</div>
                <div id="tsSaveCloudWrap" class="mb-2">
                    <input type="text" id="tsThemeNameInput" class="form-control form-control-sm mb-2" maxlength="60" placeholder="Theme name (e.g. Malmö Neon)">
                    <input type="text" id="tsThemeDescInput" class="form-control form-control-sm mb-2" maxlength="240" placeholder="Short description (optional)">
                    <div class="d-grid gap-2">
                        <button type="button" id="tsSaveMineBtn" class="btn btn-primary btn-sm">
                            <i class="bi bi-cloud-arrow-up" aria-hidden="true"></i>Save to My Themes
                        </button>
                        <button type="button" id="tsPublishCommunityBtn" class="btn btn-success btn-sm">
                            <i class="bi bi-globe2" aria-hidden="true"></i>Publish to Community Themes
                        </button>
                    </div>
                </div>

                <div id="tsMyThemesWrap" class="mt-3" style="display: none;">
                    <div class="small fw-semibold mb-1">My Saved Themes</div>
                    <div id="tsMyThemesList" class="d-flex flex-column gap-1"></div>
                </div>
            </section>
        </div>

        <div class="ts-footer">
            <button type="button" id="tsResetBtn" class="btn btn-outline-danger btn-sm">
                <i class="bi bi-arrow-counterclockwise" aria-hidden="true"></i>Reset to Default
            </button>
            <button type="button" id="tsCopyJsonBtn" class="btn btn-outline-secondary btn-sm">
                <i class="bi bi-clipboard" aria-hidden="true"></i>Copy Theme JSON
            </button>
        </div>
    </aside>
    `;

    document.body.insertAdjacentHTML('beforeend', html);
}

function renderSectionOrderList() {
    const container = document.getElementById('tsSectionOrderList');
    if (!container) return;
    const order = draftTheme.layout.commandSectionsOrder || DEFAULT_SECTION_ORDER;
    const hidden = new Set(draftTheme.layout.hiddenCommandSections || []);
    const metaMap = new Map(COMMAND_SECTIONS_META.map(m => [m.id, m]));

    container.innerHTML = '';
    order.forEach((id, idx) => {
        const meta = metaMap.get(id) || { id, label: id, lockVisible: id === 'run' };
        const isHidden = !meta.lockVisible && hidden.has(id);

        const row = document.createElement('div');
        row.className = `ts-order-row${isHidden ? ' is-hidden-item' : ''}`;

        const lbl = document.createElement('span');
        lbl.className = 'ts-order-label';
        lbl.textContent = meta.label;

        const controls = document.createElement('div');
        controls.className = 'd-flex align-items-center gap-1';

        const upBtn = document.createElement('button');
        upBtn.type = 'button';
        upBtn.className = 'btn btn-outline-secondary btn-sm ts-icon-btn';
        upBtn.disabled = idx === 0;
        upBtn.title = 'Move up';
        upBtn.setAttribute('aria-label', `Move ${meta.label} up`);
        upBtn.innerHTML = '<i class="bi bi-arrow-up" aria-hidden="true"></i>';
        upBtn.addEventListener('click', () => {
            if (idx === 0) return;
            const next = [...order];
            [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
            draftTheme.layout.commandSectionsOrder = next;
            applyStudioTheme(draftTheme, { persist: true });
        });

        const downBtn = document.createElement('button');
        downBtn.type = 'button';
        downBtn.className = 'btn btn-outline-secondary btn-sm ts-icon-btn';
        downBtn.disabled = idx === order.length - 1;
        downBtn.title = 'Move down';
        downBtn.setAttribute('aria-label', `Move ${meta.label} down`);
        downBtn.innerHTML = '<i class="bi bi-arrow-down" aria-hidden="true"></i>';
        downBtn.addEventListener('click', () => {
            if (idx >= order.length - 1) return;
            const next = [...order];
            [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
            draftTheme.layout.commandSectionsOrder = next;
            applyStudioTheme(draftTheme, { persist: true });
        });

        controls.append(upBtn, downBtn);

        if (!meta.lockVisible) {
            const visBtn = document.createElement('button');
            visBtn.type = 'button';
            visBtn.className = `btn btn-sm ts-icon-btn ${isHidden ? 'btn-outline-warning' : 'btn-outline-secondary'}`;
            visBtn.title = isHidden ? 'Show section' : 'Hide section';
            visBtn.setAttribute('aria-label', isHidden ? `Show ${meta.label}` : `Hide ${meta.label}`);
            visBtn.innerHTML = `<i class="bi ${isHidden ? 'bi-eye-slash' : 'bi-eye'}" aria-hidden="true"></i>`;
            visBtn.addEventListener('click', () => {
                const nextHidden = new Set(draftTheme.layout.hiddenCommandSections || []);
                if (nextHidden.has(id)) nextHidden.delete(id);
                else nextHidden.add(id);
                draftTheme.layout.hiddenCommandSections = Array.from(nextHidden);
                applyStudioTheme(draftTheme, { persist: true });
            });
            controls.appendChild(visBtn);
        } else {
            const lockSpan = document.createElement('span');
            lockSpan.className = 'ts-lock-icon';
            lockSpan.title = 'Run section cannot be hidden';
            lockSpan.innerHTML = '<i class="bi bi-lock-fill" aria-hidden="true"></i>';
            controls.appendChild(lockSpan);
        }

        row.append(lbl, controls);
        container.appendChild(row);
    });
}

function syncDrawerInputs() {
    const drawer = document.getElementById('themeStudioDrawer');
    if (!drawer) return;

    // Color inputs
    drawer.querySelectorAll('[data-ts-color]').forEach(input => {
        const key = input.dataset.tsColor;
        if (draftTheme.colors[key] && isSafeHex(draftTheme.colors[key])) {
            input.value = draftTheme.colors[key];
        }
    });

    // Base mode
    drawer.querySelectorAll('[data-ts-basemode]').forEach(btn => {
        const isAct = btn.dataset.tsBasemode === draftTheme.baseMode;
        btn.classList.toggle('btn-primary', isAct);
        btn.classList.toggle('btn-outline-secondary', !isAct);
    });

    // Fonts
    const hf = document.getElementById('tsHeadingFont');
    const bf = document.getElementById('tsBodyFont');
    if (hf) hf.value = draftTheme.fonts.headingFont;
    if (bf) bf.value = draftTheme.fonts.bodyFont;

    // Chips
    drawer.querySelectorAll('[data-ts-radius]').forEach(b => b.classList.toggle('is-active', b.dataset.tsRadius === draftTheme.style.radius));
    drawer.querySelectorAll('[data-ts-card]').forEach(b => b.classList.toggle('is-active', b.dataset.tsCard === draftTheme.style.cardStyle));
    drawer.querySelectorAll('[data-ts-density]').forEach(b => b.classList.toggle('is-active', b.dataset.tsDensity === draftTheme.style.tableDensity));
    drawer.querySelectorAll('[data-ts-cmdpos]').forEach(b => b.classList.toggle('is-active', b.dataset.tsCmdpos === draftTheme.layout.commandBarPosition));

    const swapEl = document.getElementById('tsWorkspaceSwap');
    if (swapEl) swapEl.checked = Boolean(draftTheme.layout.workspaceSwap);

    // Custom Background inputs
    const bg = normalizeBackground(draftTheme.background);
    drawer.querySelectorAll('[data-ts-bgfit]').forEach(b => b.classList.toggle('is-active', b.dataset.tsBgfit === bg.fit));

    const overlaySlider = document.getElementById('tsBgOverlaySlider');
    const overlayVal = document.getElementById('tsBgOverlayVal');
    const overlayPct = Math.round(bg.overlay * 100);
    if (overlaySlider) overlaySlider.value = String(overlayPct);
    if (overlayVal) overlayVal.textContent = `${overlayPct}%`;

    const blurSlider = document.getElementById('tsBgBlurSlider');
    const blurVal = document.getElementById('tsBgBlurVal');
    if (blurSlider) blurSlider.value = String(Math.round(bg.blur));
    if (blurVal) blurVal.textContent = `${Math.round(bg.blur)}px`;

    const urlInput = document.getElementById('tsBgUrlInput');
    if (urlInput) {
        urlInput.value = bg.image.startsWith('https://') ? bg.image : '';
    }

    const previewWrap = document.getElementById('tsBgPreviewWrap');
    const previewImg = document.getElementById('tsBgPreviewImg');
    const metaText = document.getElementById('tsBgMetaText');
    const removeBtn = document.getElementById('tsBgRemoveBtn');
    if (bg.image) {
        if (previewImg) previewImg.src = bg.image;
        if (metaText && !metaText.dataset.customMeta) {
            if (bg.image.startsWith('data:')) {
                const kb = (estimateDataUrlBytes(bg.image) / 1024).toFixed(1);
                metaText.textContent = `Uploaded image · ${kb} KB`;
            } else {
                metaText.textContent = bg.image.replace(/^https:\/\//, '').slice(0, 48);
            }
        }
        if (previewWrap) previewWrap.style.display = 'flex';
        if (removeBtn) removeBtn.style.display = '';
    } else {
        if (previewImg) previewImg.removeAttribute('src');
        if (metaText) {
            metaText.textContent = '';
            delete metaText.dataset.customMeta;
        }
        if (previewWrap) previewWrap.style.display = 'none';
        if (removeBtn) removeBtn.style.display = 'none';
    }

    // Hide layout section on fan-contest.html where simulator command bar doesn't exist
    const layoutSec = document.getElementById('tsLayoutSection');
    if (layoutSec) {
        layoutSec.style.display = document.getElementById('menuCardRow') ? '' : 'none';
    }

    renderSectionOrderList();
}

async function loadMyThemesList() {
    const wrap = document.getElementById('tsMyThemesWrap');
    const listEl = document.getElementById('tsMyThemesList');
    if (!wrap || !listEl) return;

    if (!isAuthenticated()) {
        wrap.style.display = 'none';
        myThemesCache = [];
        return;
    }

    try {
        const res = await apiFetch('/api/themes/mine');
        myThemesCache = Array.isArray(res?.themes) ? res.themes : [];
    } catch {
        return;
    }

    if (myThemesCache.length === 0) {
        wrap.style.display = 'none';
        return;
    }

    wrap.style.display = '';
    listEl.innerHTML = '';
    myThemesCache.forEach(item => {
        const row = document.createElement('div');
        row.className = 'ts-saved-theme-row';

        const left = document.createElement('button');
        left.type = 'button';
        left.className = 'ts-saved-theme-apply';
        left.textContent = item.name;
        left.title = 'Apply saved theme';
        left.addEventListener('click', () => {
            applyStudioTheme(item.theme_json, { persist: true });
            showGlobalToast(`Applied "${item.name}"`, 'success');
        });

        const right = document.createElement('div');
        right.className = 'd-flex align-items-center gap-1';

        const vis = document.createElement('span');
        vis.className = item.is_public ? 'badge bg-success' : 'badge bg-secondary';
        vis.textContent = item.is_public ? 'Public' : 'Private';

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-outline-danger btn-sm ts-icon-btn';
        delBtn.title = 'Delete theme';
        delBtn.innerHTML = '<i class="bi bi-trash" aria-hidden="true"></i>';
        delBtn.addEventListener('click', async () => {
            if (delBtn.disabled) return;
            const ok = await showConfirm({
                title: 'Delete Theme',
                message: `Permanently delete custom theme "${item.name}"?`,
                confirmText: 'Delete',
                danger: true
            });
            if (!ok) return;
            delBtn.disabled = true;
            try {
                await apiFetch(`/api/themes/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
                await loadMyThemesList();
                showGlobalToast(`Deleted "${item.name}".`, 'info');
            } catch (err) {
                delBtn.disabled = false;
                showGlobalToast(err.message || 'Could not delete theme.', 'danger');
            }
        });

        right.append(vis, delBtn);
        row.append(left, right);
        listEl.appendChild(row);
    });
}

async function saveThemeToCloud(isPublic) {
    if (isSavingTheme) return;
    if (!isAuthenticated()) {
        openAuthModal('login');
        return;
    }
    const nameInput = document.getElementById('tsThemeNameInput');
    const descInput = document.getElementById('tsThemeDescInput');
    const name = (nameInput?.value || '').trim();
    const description = (descInput?.value || '').trim();

    if (!name) {
        showGlobalToast('Please enter a name for your theme first.', 'danger');
        nameInput?.focus();
        return;
    }

    const saveBtn = document.getElementById('tsSaveMineBtn');
    const pubBtn = document.getElementById('tsPublishCommunityBtn');
    isSavingTheme = true;
    if (saveBtn) saveBtn.disabled = true;
    if (pubBtn) pubBtn.disabled = true;
    try {
        const backendTheme = toBackendThemeJson(draftTheme);
        await apiFetch('/api/themes', {
            method: 'POST',
            body: {
                name,
                description,
                theme_json: backendTheme,
                is_public: Boolean(isPublic)
            }
        });
        if (nameInput) nameInput.value = '';
        if (descInput) descInput.value = '';
        await loadMyThemesList();
        showGlobalToast(
            isPublic ? `Published "${name}" to Community Themes!` : `Saved "${name}" to My Themes!`,
            'success'
        );
    } catch (err) {
        showGlobalToast(err.message || 'Could not save theme.', 'danger');
    } finally {
        isSavingTheme = false;
        if (saveBtn) saveBtn.disabled = false;
        if (pubBtn) pubBtn.disabled = false;
    }
}

export function openThemeStudio() {
    const drawer = document.getElementById('themeStudioDrawer');
    if (!drawer) return;
    preloadPresetFonts();
    drawer.classList.add('is-open');
    drawer.setAttribute('aria-hidden', 'false');
    syncDrawerInputs();
    loadMyThemesList();
}

export function closeThemeStudio() {
    const drawer = document.getElementById('themeStudioDrawer');
    if (!drawer) return;
    drawer.classList.remove('is-open');
    drawer.setAttribute('aria-hidden', 'true');
}

export function toggleThemeStudio() {
    const drawer = document.getElementById('themeStudioDrawer');
    if (!drawer) return;
    if (drawer.classList.contains('is-open')) closeThemeStudio();
    else openThemeStudio();
}

function bindDrawerEvents() {
    document.getElementById('toggleThemeStudioBtn')?.addEventListener('click', toggleThemeStudio);
    document.getElementById('tsCloseBtn')?.addEventListener('click', closeThemeStudio);

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            const drawer = document.getElementById('themeStudioDrawer');
            if (drawer?.classList.contains('is-open')) closeThemeStudio();
        }
    });

    const drawer = document.getElementById('themeStudioDrawer');
    if (!drawer) return;

    drawer.querySelectorAll('[data-ts-preset]').forEach(btn => {
        btn.addEventListener('click', () => {
            const preset = THEME_PRESETS.find(p => p.id === btn.dataset.tsPreset);
            if (!preset) return;
            if (preset.isNativeDefault) {
                resetThemeToDefault({ persist: true });
                showGlobalToast('Restored Broadcast Default theme', 'success');
            } else {
                applyStudioTheme(preset.theme, { persist: true });
                showGlobalToast(`Applied "${preset.name}" preset`, 'success');
            }
        });
    });

    drawer.querySelectorAll('[data-ts-color]').forEach(input => {
        input.addEventListener('input', (e) => {
            const key = e.target.dataset.tsColor;
            if (key && isSafeHex(e.target.value)) {
                draftTheme.colors[key] = e.target.value;
                applyStudioTheme(draftTheme, { persist: true });
            }
        });
    });

    drawer.querySelectorAll('[data-ts-basemode]').forEach(btn => {
        btn.addEventListener('click', () => {
            const nextMode = btn.dataset.tsBasemode === 'light' ? 'light' : 'dark';
            draftTheme.baseMode = nextMode;
            // Ensure canvas/surface/text polarity matches the selected baseMode so text stays readable
            const { r, g, b } = hexToRgb(draftTheme.colors.bg);
            const bgLum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
            const needsPaletteFlip = (nextMode === 'light' && bgLum < 0.5) || (nextMode === 'dark' && bgLum >= 0.5);
            if (needsPaletteFlip) {
                const lightDefaults = THEME_PRESETS.find(p => p.id === 'stockholm-frost')?.theme.colors;
                const darkDefaults = THEME_PRESETS[0].theme.colors;
                draftTheme.colors = {
                    ...(nextMode === 'dark' ? darkDefaults : lightDefaults),
                    accent: draftTheme.colors.accent,
                    accentHover: draftTheme.colors.accentHover,
                    gold: draftTheme.colors.gold
                };
            }
            applyStudioTheme(draftTheme, { persist: true });
        });
    });

    document.getElementById('tsHeadingFont')?.addEventListener('change', (e) => {
        draftTheme.fonts.headingFont = e.target.value;
        applyStudioTheme(draftTheme, { persist: true });
    });

    document.getElementById('tsBodyFont')?.addEventListener('change', (e) => {
        draftTheme.fonts.bodyFont = e.target.value;
        applyStudioTheme(draftTheme, { persist: true });
    });

    drawer.querySelectorAll('[data-ts-radius]').forEach(btn => {
        btn.addEventListener('click', () => {
            draftTheme.style.radius = btn.dataset.tsRadius;
            applyStudioTheme(draftTheme, { persist: true });
        });
    });

    drawer.querySelectorAll('[data-ts-card]').forEach(btn => {
        btn.addEventListener('click', () => {
            draftTheme.style.cardStyle = btn.dataset.tsCard;
            applyStudioTheme(draftTheme, { persist: true });
        });
    });

    drawer.querySelectorAll('[data-ts-density]').forEach(btn => {
        btn.addEventListener('click', () => {
            draftTheme.style.tableDensity = btn.dataset.tsDensity;
            applyStudioTheme(draftTheme, { persist: true });
        });
    });

    drawer.querySelectorAll('[data-ts-cmdpos]').forEach(btn => {
        btn.addEventListener('click', () => {
            draftTheme.layout.commandBarPosition = btn.dataset.tsCmdpos;
            applyStudioTheme(draftTheme, { persist: true });
        });
    });

    document.getElementById('tsWorkspaceSwap')?.addEventListener('change', (e) => {
        draftTheme.layout.workspaceSwap = Boolean(e.target.checked);
        applyStudioTheme(draftTheme, { persist: true });
    });

    // Custom Background Controls
    const setBgError = (msg) => {
        const errEl = document.getElementById('tsBgErrorText');
        if (!errEl) return;
        if (msg) {
            errEl.textContent = msg;
            errEl.style.display = 'block';
        } else {
            errEl.textContent = '';
            errEl.style.display = 'none';
        }
    };

    const applyUrlInput = () => {
        const raw = (document.getElementById('tsBgUrlInput')?.value || '').trim();
        if (!raw) {
            setBgError('');
            draftTheme.background = { ...normalizeBackground(draftTheme.background), image: '' };
            applyStudioTheme(draftTheme, { persist: true });
            return;
        }
        const safe = sanitizeBackgroundImage(raw);
        if (!safe || !safe.startsWith('https://')) {
            setBgError('Please enter a valid https:// image URL (no spaces, quotes, or parentheses).');
            return;
        }
        setBgError('');
        const metaEl = document.getElementById('tsBgMetaText');
        if (metaEl) delete metaEl.dataset.customMeta;
        draftTheme.background = { ...normalizeBackground(draftTheme.background), image: safe };
        applyStudioTheme(draftTheme, { persist: true });
    };

    document.getElementById('tsBgUrlApplyBtn')?.addEventListener('click', applyUrlInput);
    document.getElementById('tsBgUrlInput')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            applyUrlInput();
        }
    });

    document.getElementById('tsBgUploadBtn')?.addEventListener('click', () => {
        document.getElementById('tsBgFileInput')?.click();
    });

    document.getElementById('tsBgFileInput')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        setBgError('');
        const uploadBtn = document.getElementById('tsBgUploadBtn');
        if (uploadBtn) uploadBtn.disabled = true;
        try {
            const compressed = await compressUploadedImageFile(file);
            const metaEl = document.getElementById('tsBgMetaText');
            if (metaEl) {
                metaEl.textContent = `${compressed.width}×${compressed.height} · ${(compressed.bytes / 1024).toFixed(1)} KB ${compressed.format}`;
                metaEl.dataset.customMeta = '1';
            }
            draftTheme.background = { ...normalizeBackground(draftTheme.background), image: compressed.dataUrl };
            applyStudioTheme(draftTheme, { persist: true });
        } catch (err) {
            setBgError(err.message || 'Could not process image file.');
        } finally {
            if (uploadBtn) uploadBtn.disabled = false;
        }
    });

    drawer.querySelectorAll('[data-ts-bgfit]').forEach(btn => {
        btn.addEventListener('click', () => {
            draftTheme.background = { ...normalizeBackground(draftTheme.background), fit: btn.dataset.tsBgfit };
            applyStudioTheme(draftTheme, { persist: true });
        });
    });

    document.getElementById('tsBgOverlaySlider')?.addEventListener('input', (e) => {
        const pct = Math.min(90, Math.max(0, parseInt(e.target.value, 10) || 0));
        draftTheme.background = { ...normalizeBackground(draftTheme.background), overlay: pct / 100 };
        applyStudioTheme(draftTheme, { persist: true });
    });

    document.getElementById('tsBgBlurSlider')?.addEventListener('input', (e) => {
        const px = Math.min(20, Math.max(0, parseInt(e.target.value, 10) || 0));
        draftTheme.background = { ...normalizeBackground(draftTheme.background), blur: px };
        applyStudioTheme(draftTheme, { persist: true });
    });

    document.getElementById('tsBgRemoveBtn')?.addEventListener('click', () => {
        setBgError('');
        const metaEl = document.getElementById('tsBgMetaText');
        if (metaEl) delete metaEl.dataset.customMeta;
        draftTheme.background = { ...normalizeBackground(draftTheme.background), image: '' };
        applyStudioTheme(draftTheme, { persist: true });
    });

    document.getElementById('tsResetBtn')?.addEventListener('click', () => {
        resetThemeToDefault({ persist: true });
        showGlobalToast('Theme & layout reset to Broadcast Default', 'success');
    });

    document.getElementById('tsCopyJsonBtn')?.addEventListener('click', async () => {
        const exportObj = normalizeStudioTheme(draftTheme);
        const text = JSON.stringify(exportObj, null, 2);
        try {
            await navigator.clipboard.writeText(text);
            showGlobalToast('Theme JSON copied to clipboard!', 'success');
        } catch {
            await showPrompt({
                title: 'Copy Theme JSON',
                message: 'Copy your Theme Studio JSON configuration below.',
                defaultValue: text,
                multiline: true,
                readOnly: true,
                confirmText: 'Done'
            });
        }
    });

    document.getElementById('tsSaveMineBtn')?.addEventListener('click', () => saveThemeToCloud(false));
    document.getElementById('tsPublishCommunityBtn')?.addEventListener('click', () => saveThemeToCloud(true));

    // When user manually clicks the standard Dark/Light mode button while a custom theme is active,
    // clear color overrides cleanly or update baseMode so Light/Dark mode toggle always stays responsive
    document.getElementById('toggleDarkMode')?.addEventListener('click', () => {
        if (!activeTheme) return;
        const isDarkNow = document.body.classList.contains('dark-mode');
        const lightDefaults = THEME_PRESETS.find(p => p.id === 'stockholm-frost')?.theme.colors;
        const darkDefaults = THEME_PRESETS[0].theme.colors;
        draftTheme.baseMode = isDarkNow ? 'dark' : 'light';
        draftTheme.colors = { ...(isDarkNow ? darkDefaults : lightDefaults), accent: draftTheme.colors.accent, accentHover: draftTheme.colors.accentHover, gold: draftTheme.colors.gold };
        applyStudioTheme(draftTheme, { persist: true });
    });
}

function hydrateSavedTheme() {
    try {
        const raw = localStorage.getItem(ACTIVE_THEME_STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
            applyStudioTheme(parsed, { persist: false });
        }
    } catch {
        // Recover gracefully from malformed theme JSON
        try {
            localStorage.removeItem(ACTIVE_THEME_STORAGE_KEY);
        } catch {
            // Ignore
        }
    }
}

export function initThemeStudio() {
    if (studioInitialized) return;
    studioInitialized = true;

    injectThemeStudioDrawer();
    bindDrawerEvents();
    hydrateSavedTheme();

    window.addEventListener('auth:changed', () => {
        if (document.getElementById('themeStudioDrawer')?.classList.contains('is-open')) {
            loadMyThemesList();
        }
    });

    authReady.then(() => {
        // Keep myThemes fresh when user opens studio
        if (isAuthenticated() && document.getElementById('themeStudioDrawer')?.classList.contains('is-open')) {
            loadMyThemesList();
        }
    });

    window.ESC = Object.assign(window.ESC || {}, {
        themeStudio: {
            openThemeStudio,
            closeThemeStudio,
            toggleThemeStudio,
            applyStudioTheme,
            previewCommunityTheme,
            resetThemeToDefault,
            normalizeStudioTheme,
            toBackendThemeJson,
            THEME_PRESETS
        }
    });
}
