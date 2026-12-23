export const API_BASE_URL = 'https://eurovision-leaderboard.tvgunwo69.workers.dev';

export const state = {
    currentContestants: [],
    oldContestants: [],
    restEuropeContestants: [],
    northAmericaContestants: [],
    southAmericaContestants: [],
    africaContestants: [],
    asiaContestants: [],
    oceaniaContestants: [],
    customContestants: [],
    customFlagMap: {},
    customcountryCodeMap: {},
    genres: [],
    scenographies: [],
    genreLikeability: {},
    scenographyLikeability: {},
    contestantLists: {},
    countryCodeMapData: {},
    semiFinal1Results: null,
    semiFinal2Results: null,
    finalResults: null,
    currentSemiFinal: 1,
    selectedVotingSystem: 'current',
    activeExportTarget: null,
    autoQualifiers: new Set(),
    includeROTW: false,
    simulateRunningOrder: false,
    playerVote: {
        enabled: false,
        voteAs: '__GUEST__',
        mode: 'both',
        jury: Array(10).fill(''),
        tele: Array(10).fill('')
    }
};

const customCssRules = new Map();
let dynamicStyle = document.getElementById('dynamic-styles');
if (!dynamicStyle) {
    dynamicStyle = document.createElement('style');
    dynamicStyle.id = 'dynamic-styles';
    document.head.appendChild(dynamicStyle);
}

export const utils = {
    delay: (ms) => new Promise(resolve => setTimeout(resolve, ms)),

    escapeHtml(str) {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    },

    sanitizeCssIdent(str) {
        return String(str || '').replace(/[^a-zA-Z0-9_-]/g, '');
    },

    sanitizeImageUrl(url) {
        const trimmed = String(url || '').trim();
        if (!trimmed) return '';
        if (/[\r\n"'()\\]/.test(trimmed)) return '';
        if (/^(https?:\/\/|data:image\/)/i.test(trimmed)) {
            return trimmed;
        }
        return '';
    },

    getCountryCode(countryName) {
        if (countryName === 'Rest of the World') return 'un';
        if (countryName === 'Your Vote') return 'eu';
        const raw = state.countryCodeMapData[countryName] || state.customcountryCodeMap[countryName] || 'unknown';
        return utils.sanitizeCssIdent(raw) || 'unknown';
    },

    addCustomFlagCSS(code, flagUrl) {
        const safeCode = utils.sanitizeCssIdent(code);
        const safeUrl = utils.sanitizeImageUrl(flagUrl);
        if (!safeCode || !safeUrl) return;
        customCssRules.set(safeCode, `.flag-icon-${safeCode} { background-image: url("${safeUrl}"); }`);
        dynamicStyle.textContent = Array.from(customCssRules.values()).join('\n');
    },

    clearCustomFlagCSS() {
        customCssRules.clear();
        dynamicStyle.textContent = '';
    },

    shuffleArray(arr) {
        const a = [...arr];
        for (let i = a.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [a[i], a[j]] = [a[j], a[i]];
        }
        return a;
    },

    findRowByCountry(scope, country) {
        const root = scope || document;
        const allRows = root.querySelectorAll('.eurovision-table tr[data-country]');
        for (const row of allRows) {
            if (row.dataset.country === country) return row;
        }
        return null;
    },

    makeFlagSpan(countryName, extraClass = '') {
        const span = document.createElement('span');
        span.className = `flag-icon flag-icon-${utils.getCountryCode(countryName)}${extraClass ? ' ' + extraClass : ''}`;
        return span;
    }
};

let stateInitialized = false;

export function initState() {
    if (stateInitialized) return;
    stateInitialized = true;

    // Persistent session ID
    if (!localStorage.getItem('esc_session_id')) {
        localStorage.setItem('esc_session_id', 'sess_' + Math.random().toString(36).slice(2, 11));
    }

    // Dark mode toggle (Warm Native Dark Mode default unless user explicitly chose light)
    const toggleButton = document.getElementById('toggleDarkMode');
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    function updateToggleButton() {
        const isDark = document.body.classList.contains('dark-mode');
        if (themeMeta) {
            themeMeta.setAttribute('content', isDark ? '#131311' : '#F7F6F2');
        }
        document.documentElement.style.colorScheme = isDark ? 'dark' : 'light';
        if (!toggleButton) return;
        if (isDark) {
            toggleButton.innerHTML = '<i class="bi bi-sun-fill" aria-hidden="true"></i>Light mode';
        } else {
            toggleButton.innerHTML = '<i class="bi bi-moon-stars-fill" aria-hidden="true"></i>Dark mode';
        }
    }

    const savedDarkMode = localStorage.getItem('darkMode');
    if (savedDarkMode === 'disabled') {
        document.body.classList.remove('dark-mode');
    } else {
        document.body.classList.add('dark-mode');
    }
    updateToggleButton();

    if (toggleButton) {
        toggleButton.addEventListener('click', () => {
            document.body.classList.toggle('dark-mode');
            updateToggleButton();
            localStorage.setItem('darkMode', document.body.classList.contains('dark-mode') ? 'enabled' : 'disabled');
        });
    }

    // Welcome modal (first visit only)
    const showWelcomeIfNeeded = () => {
        const welcomeEl = document.getElementById('welcomeModal');
        if (!welcomeEl || typeof window.bootstrap === 'undefined') return;
        if (!localStorage.getItem('welcomeModalShown')) {
            const welcomeModal = new window.bootstrap.Modal(welcomeEl);
            welcomeModal.show();
            welcomeEl.addEventListener('hidden.bs.modal', () => {
                localStorage.setItem('welcomeModalShown', 'true');
            }, { once: true });
        }
    };

    if (document.readyState === 'complete') {
        showWelcomeIfNeeded();
    } else {
        window.addEventListener('load', showWelcomeIfNeeded, { once: true });
    }
}

// Data bootstrap promise shared with scenario URL loader
let resolveReady;
export const ready = new Promise(resolve => {
    resolveReady = resolve;
});

export async function loadData(onDataPopulated) {
    try {
        const response = await fetch('./data.json');
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }
        const data = await response.json();

        state.currentContestants = data.currentContestants || [];
        state.oldContestants = data.oldContestants || [];
        state.restEuropeContestants = data.restEuropeContestants || [];
        state.northAmericaContestants = data.northAmericaContestants || [];
        state.southAmericaContestants = data.southAmericaContestants || [];
        state.africaContestants = data.africaContestants || [];
        state.asiaContestants = data.asiaContestants || [];
        state.oceaniaContestants = data.oceaniaContestants || [];
        state.genres = data.genres || [];
        state.scenographies = data.scenographies || [];
        state.countryCodeMapData = data.countryCodeMap || {};

        state.genres.forEach(genre => { state.genreLikeability[genre] = 3; });
        state.scenographies.forEach(sceno => { state.scenographyLikeability[sceno] = 3; });

        state.baseCountrySet = new Set([
            ...state.currentContestants,
            ...state.oldContestants,
            ...state.restEuropeContestants,
            ...state.northAmericaContestants,
            ...state.southAmericaContestants,
            ...state.africaContestants,
            ...state.asiaContestants,
            ...state.oceaniaContestants
        ]);

        state.contestantLists = {
            currentContestants: state.currentContestants,
            oldContestants: state.oldContestants,
            restEuropeContestants: state.restEuropeContestants,
            northAmericaContestants: state.northAmericaContestants,
            southAmericaContestants: state.southAmericaContestants,
            africaContestants: state.africaContestants,
            asiaContestants: state.asiaContestants,
            oceaniaContestants: state.oceaniaContestants,
            customContestants: state.customContestants
        };

        if (typeof onDataPopulated === 'function') {
            onDataPopulated();
        }

        resolveReady(true);
        return true;
    } catch (error) {
        console.error('Error loading ./data.json:', error);
        const hint = location.protocol === 'file:'
            ? '\n\nNote: Opening index.html directly via file:// blocks fetch("./data.json"). Serve the folder over HTTP (e.g. "python -m http.server").'
            : '';
        const msg = 'Failed to load country data. Please refresh the page.' + hint;
        if (window.ESC?.dialogs?.showToast) {
            window.ESC.dialogs.showToast(msg, 'error');
        } else {
            import('./ui-dialogs.js').then(({ showToast }) => showToast(msg, 'error')).catch(() => {});
        }
        resolveReady(false);
        return false;
    }
}

window.ESC = Object.assign(window.ESC || {}, {
    API_BASE_URL,
    state,
    utils,
    ready,
    loadData
});
