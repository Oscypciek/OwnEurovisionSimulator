import { state, utils, ready } from './state.js';
import { showToast, showConfirm, showPrompt } from './ui-dialogs.js';
import {
    authReady,
    getCurrentUser,
    isAuthenticated,
    apiFetch,
    fetchAuthProviders,
    getOAuthStartUrl,
    consumePendingAuthToast,
    registerAccount,
    loginAccount,
    logoutAccount,
    saveProfileUpdates,
    getAutoSaveHistoryPref,
    setAutoSaveHistoryPref
} from './auth.js';
import { tiebreaker } from './voting.js';

const AUTOSAVE_KEY = 'esc_autosave_v1';
const CUSTOM_COUNTRIES_LOCAL_KEY = 'esc_custom_countries_v1';
const PENDING_CLOUD_SCENARIO_KEY = 'esc_pending_cloud_scenario_v1';
const MIGRATION_DISMISSED_PREFIX = 'esc_cloud_migration_dismissed_v1_';

let uiConfig = {
    page: 'simulator',
    onCollectScenario: null,
    onApplyScenario: null,
    onCustomCountriesUpdated: null,
    onOpenFanContest: null,
    onShowSimulator: null
};

let uiInitialized = false;
let cloudScenariosCache = [];
let cloudCustomCountriesCache = [];
let historyCache = [];
let historyStatsCache = { total_sims: 0, top_winners: [], most_last_places: [] };
let fanContestsCache = [];
let cloudLoadedForUserId = null;
let customSyncTimer = null;
let saveHistoryPromise = null;
let isSavingScenario = false;
let isMigrating = false;
let isLoggingIn = false;
let isRegistering = false;
let isSavingProfile = false;
let isLoggingOut = false;
let scenariosLoadError = '';
let historyLoadError = '';
let fanContestsLoadError = '';

// ---- Bootstrap Modal Helper (safe fallback if Bootstrap JS is unavailable) ----
function bindFallbackModalDismiss(el) {
    if (!el || el.dataset.fallbackModalBound === '1') return;
    el.dataset.fallbackModalBound = '1';
    el.addEventListener('click', (e) => {
        if (e.target === el || e.target.closest('[data-bs-dismiss="modal"]')) {
            hideModalById(el.id);
        }
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && el.classList.contains('show') && typeof window.bootstrap === 'undefined') {
            hideModalById(el.id);
        }
    });
}

function showModalById(id) {
    const el = document.getElementById(id);
    if (!el) return;
    if (typeof window.bootstrap !== 'undefined' && window.bootstrap.Modal) {
        window.bootstrap.Modal.getOrCreateInstance(el).show();
        return;
    }
    bindFallbackModalDismiss(el);
    el.classList.add('show');
    el.style.display = 'block';
    el.removeAttribute('aria-hidden');
}

function hideModalById(id) {
    const el = document.getElementById(id);
    if (!el) return;
    if (typeof window.bootstrap !== 'undefined' && window.bootstrap.Modal) {
        window.bootstrap.Modal.getOrCreateInstance(el).hide();
        return;
    }
    el.classList.remove('show');
    el.style.display = 'none';
    el.setAttribute('aria-hidden', 'true');
}

// ---- Flag Options Helper ----
function getFlagChoices() {
    const map = new Map();
    map.set('eu', 'Europe (EU)');
    map.set('un', 'World (UN)');
    const rawMap = state.countryCodeMapData || {};
    const entries = Object.entries(rawMap).sort((a, b) => a[0].localeCompare(b[0]));
    for (const [country, rawCode] of entries) {
        const code = utils.sanitizeCssIdent(String(rawCode || '').toLowerCase());
        if (!code || map.has(code)) continue;
        map.set(code, country);
    }
    return Array.from(map.entries()).map(([code, label]) => ({ code, label }));
}

function renderFlagPickerGrid(container, searchQuery, selectedCode, onSelect) {
    if (!container) return;
    const q = String(searchQuery || '').trim().toLowerCase();
    const choices = getFlagChoices().filter(c => !q || c.label.toLowerCase().includes(q) || c.code.includes(q));
    container.innerHTML = '';

    if (choices.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'text-muted small py-2 text-center w-100';
        empty.textContent = 'No matching flags.';
        container.appendChild(empty);
        return;
    }

    const frag = document.createDocumentFragment();
    choices.forEach(({ code, label }) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `flag-picker-item${code === selectedCode ? ' is-selected' : ''}`;
        btn.title = `${label} (${code})`;
        btn.dataset.code = code;

        const flag = document.createElement('span');
        flag.className = `flag-icon flag-icon-${code}`;
        flag.setAttribute('aria-hidden', 'true');

        const name = document.createElement('span');
        name.className = 'flag-picker-label';
        name.textContent = label;

        btn.append(flag, name);
        btn.addEventListener('click', () => onSelect(code, label));
        frag.appendChild(btn);
    });
    container.appendChild(frag);
}

function formatDateShort(ts) {
    if (!ts) return '';
    try {
        return new Date(Number(ts)).toLocaleDateString('en-US', {
            year: 'numeric',
            month: 'short',
            day: 'numeric'
        });
    } catch {
        return '';
    }
}

// =============================================================================
// Custom Contestants Local Fallback & Cloud Auto-Sync
// =============================================================================

export function serializeCustomContestants() {
    return (state.customContestants || []).map(name => ({
        name,
        code: state.customcountryCodeMap[name] || 'unknown',
        flag: state.customFlagMap[name] || ''
    }));
}

function saveCustomContestantsLocally() {
    try {
        const list = serializeCustomContestants();
        if (list.length === 0) {
            localStorage.removeItem(CUSTOM_COUNTRIES_LOCAL_KEY);
        } else {
            localStorage.setItem(CUSTOM_COUNTRIES_LOCAL_KEY, JSON.stringify(list));
        }
    } catch {
        // Ignore storage errors
    }
}

function readLocalCustomContestants() {
    try {
        const raw = localStorage.getItem(CUSTOM_COUNTRIES_LOCAL_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function mergeCustomCountriesIntoState(list, replace = false) {
    if (!Array.isArray(list)) return false;
    let changed = false;

    if (replace) {
        utils.clearCustomFlagCSS();
        state.customContestants = [];
        state.customcountryCodeMap = {};
        state.customFlagMap = {};
        changed = true;
    }

    for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const name = String(item.name || '').trim().slice(0, 50);
        if (!name || state.customContestants.includes(name)) continue;
        const code = utils.sanitizeCssIdent(String(item.code || '').toLowerCase()) || 'unknown';
        const flag = utils.sanitizeImageUrl(item.flag || '');
        state.customContestants.push(name);
        state.customcountryCodeMap[name] = code;
        if (flag) {
            state.customFlagMap[name] = flag;
            utils.addCustomFlagCSS(code, flag);
        }
        changed = true;
    }

    if (changed) {
        state.contestantLists.customContestants = state.customContestants;
        saveCustomContestantsLocally();
        uiConfig.onCustomCountriesUpdated?.();
    }
    return changed;
}

export function hydrateLocalCustomContestants() {
    if (uiConfig.page !== 'simulator') return;
    const localList = readLocalCustomContestants();
    if (localList.length > 0 && state.customContestants.length === 0) {
        mergeCustomCountriesIntoState(localList, false);
    }
}

export function notifyCustomContestantsChanged() {
    saveCustomContestantsLocally();
    if (!isAuthenticated()) return;
    clearTimeout(customSyncTimer);
    customSyncTimer = setTimeout(async () => {
        try {
            const countries = serializeCustomContestants();
            await apiFetch('/api/cloud/custom-countries', {
                method: 'PUT',
                body: { countries }
            });
            cloudCustomCountriesCache = countries;
        } catch (err) {
            console.warn('Cloud custom countries sync failed:', err.message);
        }
    }, 450);
}

async function pullCloudCustomContestants() {
    if (!isAuthenticated()) return [];
    try {
        const data = await apiFetch('/api/cloud/custom-countries');
        const countries = Array.isArray(data?.countries) ? data.countries : [];
        cloudCustomCountriesCache = countries;
        if (uiConfig.page === 'simulator' && countries.length > 0) {
            mergeCustomCountriesIntoState(countries, false);
        }
        return countries;
    } catch {
        return [];
    }
}

// =============================================================================
// Simulation History Payloads & Saving
// =============================================================================

export function buildHistoryPayload(finalResults, customTitle = '') {
    if (!finalResults || !finalResults.results) return null;
    const { results } = finalResults;
    const competing = Object.keys(results)
        .filter(c => results[c]?.isCompeting)
        .sort((a, b) => tiebreaker(results[a], results[b]));
    if (competing.length === 0) return null;

    const winner = competing[0];
    const runnerUp = competing[1] || null;
    const thirdPlace = competing[2] || null;
    const lastPlace = competing[competing.length - 1] || null;
    const dateStr = new Date().toISOString().slice(0, 10);
    const hasSemiFinals = Boolean(state.semiFinal1Results && state.semiFinal2Results);
    const defaultTitle = hasSemiFinals
        ? `ESC Grand Final (${competing.length} Finalists) · ${dateStr}`
        : `Grand Final (${competing.length} Countries) · ${dateStr}`;

    const standings = competing.map((country, idx) => {
        const r = results[country];
        return {
            rank: idx + 1,
            country,
            flag: utils.getCountryCode(country),
            songTitle: r.songTitle || '',
            artistName: r.artistName || '',
            language: r.language || '',
            genre: r.genre || '',
            scenography: r.scenography || 'Minimal',
            juryTotal: Number(r.juryTotal || 0),
            teleTotal: Number(r.teleTotal || 0),
            total: Number(r.juryTotal || 0) + Number(r.teleTotal || 0),
            juryPlacement: r.juryPlacement ?? null,
            telePlacement: r.telePlacement ?? null,
            isAQ: Boolean(r.isAQ),
            runningOrder: r.runningOrder ?? null
        };
    });

    return {
        title: (customTitle || defaultTitle).trim().slice(0, 120),
        winner_country: winner,
        winner_flag: utils.getCountryCode(winner),
        runner_up: runnerUp,
        third_place: thirdPlace,
        last_place: lastPlace,
        country_count: competing.length,
        results_json: {
            version: 1,
            votingSystem: state.selectedVotingSystem || 'current',
            hasSemiFinals,
            standings
        },
        is_public: false
    };
}

function updateAllSaveHistoryButtons() {
    const authed = isAuthenticated();
    const savedId = state.currentSimSavedHistoryId || null;
    const saving = Boolean(saveHistoryPromise);
    document.querySelectorAll('.js-save-history-btn').forEach(btn => {
        btn.style.display = authed ? '' : 'none';
        if (savedId) {
            btn.disabled = true;
            btn.classList.remove('btn-outline-primary');
            btn.classList.add('btn-outline-success');
            btn.innerHTML = '<i class="bi bi-check2-circle" aria-hidden="true"></i>Saved to History';
        } else if (saving) {
            btn.disabled = true;
            btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1" aria-hidden="true"></span>Saving…';
        } else {
            btn.disabled = false;
            btn.classList.remove('btn-outline-success');
            btn.classList.add('btn-outline-primary');
            btn.innerHTML = '<i class="bi bi-bookmark-plus" aria-hidden="true"></i>Save Result to History';
        }
    });
}

export async function saveCurrentFinalToHistory(finalResults, { title = '', silent = false } = {}) {
    if (!isAuthenticated()) return null;
    if (state.currentSimSavedHistoryId) return state.currentSimSavedHistoryId;
    if (saveHistoryPromise) return saveHistoryPromise;
    const payload = buildHistoryPayload(finalResults, title);
    if (!payload) return null;

    saveHistoryPromise = (async () => {
        updateAllSaveHistoryButtons();
        try {
            const res = await apiFetch('/api/history', {
                method: 'POST',
                body: payload
            });
            state.currentSimSavedHistoryId = res?.entry?.id || 'saved';
            return res?.entry || null;
        } catch (err) {
            if (!silent) {
                showToast(`Could not save simulation to history: ${err.message}`, 'error');
            }
            return null;
        } finally {
            saveHistoryPromise = null;
            updateAllSaveHistoryButtons();
        }
    })();

    return saveHistoryPromise;
}

export function createSaveHistoryButton(finalResults, extraClass = 'btn btn-outline-primary btn-sm') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `${extraClass} js-save-history-btn`;
    if (!isAuthenticated()) {
        btn.style.display = 'none';
    }
    if (state.currentSimSavedHistoryId) {
        btn.disabled = true;
        btn.classList.remove('btn-outline-primary');
        btn.classList.add('btn-outline-success');
        btn.innerHTML = '<i class="bi bi-check2-circle" aria-hidden="true"></i>Saved to History';
    } else if (saveHistoryPromise) {
        btn.disabled = true;
        btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1" aria-hidden="true"></span>Saving…';
    } else {
        btn.innerHTML = '<i class="bi bi-bookmark-plus" aria-hidden="true"></i>Save Result to History';
    }

    btn.addEventListener('click', async () => {
        if (!isAuthenticated()) {
            openAuthModal('login');
            return;
        }
        if (state.currentSimSavedHistoryId || saveHistoryPromise) return;
        const defaultTitle = buildHistoryPayload(finalResults)?.title || 'Grand Final';
        const chosen = await showPrompt({
            title: 'Save Simulation to History',
            message: 'Give this Grand Final simulation a memorable name for your History.',
            placeholder: 'e.g. Eurovision 2026 Grand Final',
            defaultValue: defaultTitle,
            confirmText: 'Save to History'
        });
        if (chosen === null) return;
        if (state.currentSimSavedHistoryId || saveHistoryPromise) return;
        const saved = await saveCurrentFinalToHistory(finalResults, { title: chosen.trim() || defaultTitle, silent: false });
        if (saved) {
            showToast(`Saved "${chosen.trim() || defaultTitle}" to your History!`, 'success');
        }
    });
    return btn;
}

export function maybeAutoSaveSimulation(finalResults) {
    if (!isAuthenticated() || !getAutoSaveHistoryPref()) return;
    if (state.currentSimSavedHistoryId) return;
    saveCurrentFinalToHistory(finalResults, { silent: true });
}

// =============================================================================
// Modal Markup Injection (Shared Across index.html & fan-contest.html)
// =============================================================================

function injectAccountModals() {
    if (document.getElementById('authModal')) return;

    const html = `
    <!-- Auth Modal (OAuth First + Collapsible Password Fallback) -->
    <div class="modal fade" id="authModal" tabindex="-1" aria-labelledby="authModalLabel" aria-hidden="true">
        <div class="modal-dialog modal-dialog-centered">
            <div class="modal-content">
                <div class="modal-header">
                    <h5 class="modal-title" id="authModalLabel">Sign in to Eurovision Simulator</h5>
                    <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
                </div>
                <div class="modal-body">
                    <p class="small text-muted mb-3">
                        Sync scenarios &amp; custom contestants across devices, save simulation history, and link Fan Contests.
                    </p>

                    <div id="authOAuthSection" class="d-flex flex-column gap-2 mb-3">
                        <button type="button" id="authDiscordBtn" class="btn auth-oauth-btn auth-oauth-btn--discord w-100">
                            <i class="bi bi-discord" aria-hidden="true"></i>
                            <span>Continue with Discord</span>
                        </button>
                        <button type="button" id="authGoogleBtn" class="btn auth-oauth-btn auth-oauth-btn--google w-100">
                            <svg class="auth-google-icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                                <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65z"/>
                                <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.29v3.1A12 12 0 0 0 12 24z"/>
                                <path fill="#FBBC05" d="M5.29 14.29A7.2 7.2 0 0 1 4.91 12c0-.79.14-1.56.38-2.29v-3.1H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.39l4-3.1z"/>
                                <path fill="#EA4335" d="M12 4.77c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.94 1.19 15.23 0 12 0A12 12 0 0 0 1.29 6.61l4 3.1c.94-2.84 3.59-4.94 6.71-4.94z"/>
                            </svg>
                            <span>Continue with Google</span>
                        </button>
                        <div id="authOAuthNote" class="small text-muted text-center" style="display: none;"></div>
                    </div>

                    <div class="auth-divider">
                        <button type="button" id="authTogglePasswordBtn" class="auth-divider-btn" aria-expanded="false" aria-controls="authPasswordCollapse">
                            <span>or continue with password</span>
                            <i class="bi bi-chevron-down" aria-hidden="true"></i>
                        </button>
                    </div>

                    <div id="authPasswordCollapse" style="display: none;" class="mt-3">
                        <div class="account-segmented mb-3" role="tablist" aria-label="Authentication mode">
                            <button type="button" id="authTabLoginBtn" class="account-segmented-btn is-active" role="tab" aria-selected="true">Sign In</button>
                            <button type="button" id="authTabRegisterBtn" class="account-segmented-btn" role="tab" aria-selected="false">Create Account</button>
                        </div>

                        <div id="authFormError" class="alert alert-danger py-2 px-3 small mb-3" style="display: none;" role="alert"></div>

                        <!-- Sign In Form -->
                        <form id="authLoginForm" novalidate>
                            <div class="mb-3">
                                <label for="authLoginUsername" class="form-label">Username</label>
                                <input type="text" id="authLoginUsername" class="form-control form-control-sm" autocomplete="username" maxlength="24" required placeholder="Your username">
                            </div>
                            <div class="mb-3">
                                <label for="authLoginPassword" class="form-label">Password</label>
                                <input type="password" id="authLoginPassword" class="form-control form-control-sm" autocomplete="current-password" maxlength="128" required placeholder="Your password">
                            </div>
                            <button type="submit" id="authLoginSubmitBtn" class="btn btn-primary w-100">
                                <i class="bi bi-box-arrow-in-right" aria-hidden="true"></i>Sign In
                            </button>
                        </form>

                        <!-- Create Account Form -->
                        <form id="authRegisterForm" style="display: none;" novalidate>
                            <div class="mb-2">
                                <label for="authRegUsername" class="form-label">Username</label>
                                <input type="text" id="authRegUsername" class="form-control form-control-sm" autocomplete="username" minlength="3" maxlength="24" required placeholder="3–24 chars (letters, numbers, _ or -)">
                            </div>
                            <div class="mb-2">
                                <label for="authRegPassword" class="form-label">Password</label>
                                <input type="password" id="authRegPassword" class="form-control form-control-sm" autocomplete="new-password" minlength="8" maxlength="128" required placeholder="At least 8 characters">
                            </div>
                            <div class="mb-2">
                                <label for="authRegEmail" class="form-label">Email <span class="text-muted fw-normal">(optional)</span></label>
                                <input type="email" id="authRegEmail" class="form-control form-control-sm" autocomplete="email" maxlength="120" placeholder="you@example.com">
                            </div>
                            <div class="mb-3">
                                <div class="d-flex justify-content-between align-items-center mb-1">
                                    <label for="authRegFlagSearch" class="form-label m-0">Avatar Flag</label>
                                    <span id="authRegSelectedFlagPreview" class="small text-muted">
                                        <span class="flag-icon flag-icon-eu me-1" aria-hidden="true"></span>Europe (EU)
                                    </span>
                                </div>
                                <input type="search" id="authRegFlagSearch" class="form-control form-control-sm mb-2" autocomplete="off" placeholder="Search country flag…">
                                <div id="authRegFlagGrid" class="flag-picker-grid" role="listbox" aria-label="Choose avatar flag"></div>
                            </div>
                            <button type="submit" id="authRegisterSubmitBtn" class="btn btn-primary w-100">
                                <i class="bi bi-person-plus-fill" aria-hidden="true"></i>Create Account
                            </button>
                        </form>
                    </div>

                    <p class="text-muted small text-center mt-3 mb-0">
                        Accounts are optional — guests can use the entire simulator and Fan Contest freely.
                    </p>
                </div>
            </div>
        </div>
    </div>

    <!-- Account Drawer / Modal -->
    <div class="modal fade" id="accountModal" tabindex="-1" aria-labelledby="accountModalLabel" aria-hidden="true">
        <div class="modal-dialog modal-lg modal-dialog-scrollable">
            <div class="modal-content">
                <div class="modal-header">
                    <div class="d-flex align-items-center gap-2 min-w-0">
                        <span id="accHeaderFlag" class="flag-icon flag-icon-eu account-modal-flag" aria-hidden="true"></span>
                        <div class="min-w-0">
                            <h5 class="modal-title text-truncate" id="accountModalLabel">Account</h5>
                            <div id="accHeaderMeta" class="small text-muted"></div>
                        </div>
                    </div>
                    <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
                </div>
                <div class="modal-body">
                    <!-- One-Click Local-to-Cloud Migration Banner -->
                    <div id="accMigrationBanner" class="autosave-banner mb-3" style="display: none;" role="status">
                        <span id="accMigrationText">Found local setup &amp; custom contestants — Sync to Cloud now</span>
                        <div class="d-flex gap-2">
                            <button type="button" id="accMigrationSyncBtn" class="btn btn-primary btn-sm">
                                <i class="bi bi-cloud-arrow-up" aria-hidden="true"></i>Sync to Cloud
                            </button>
                            <button type="button" id="accMigrationDismissBtn" class="btn btn-outline-secondary btn-sm">Dismiss</button>
                        </div>
                    </div>

                    <div id="accStatusBanner" class="alert alert-success py-2 px-3 small mb-3" style="display: none;" role="status"></div>

                    <!-- Tabs -->
                    <ul class="nav nav-tabs account-nav-tabs mb-3" id="accountTabs" role="tablist">
                        <li class="nav-item" role="presentation">
                            <button class="nav-link active" type="button" data-acc-tab="profile" role="tab">
                                <i class="bi bi-person-badge" aria-hidden="true"></i>Profile &amp; Stats
                            </button>
                        </li>
                        <li class="nav-item" role="presentation">
                            <button class="nav-link" type="button" data-acc-tab="scenarios" role="tab">
                                <i class="bi bi-cloud" aria-hidden="true"></i>Cloud Scenarios
                            </button>
                        </li>
                        <li class="nav-item" role="presentation">
                            <button class="nav-link" type="button" data-acc-tab="history" role="tab">
                                <i class="bi bi-clock-history" aria-hidden="true"></i>My History
                            </button>
                        </li>
                        <li class="nav-item" role="presentation">
                            <button class="nav-link" type="button" data-acc-tab="fan-contests" role="tab">
                                <i class="bi bi-vinyl-fill" aria-hidden="true"></i>My Fan Contests
                            </button>
                        </li>
                        <li class="nav-item" role="presentation">
                            <button class="nav-link" type="button" data-acc-tab="settings" role="tab">
                                <i class="bi bi-gear" aria-hidden="true"></i>Settings
                            </button>
                        </li>
                    </ul>

                    <!-- Tab 1: Profile & Stats -->
                    <div class="acc-tab-pane" data-acc-pane="profile">
                        <div id="accProfileBioBox" class="account-bio-card mb-3"></div>
                        <div id="accProfileKpis" class="account-kpi-grid mb-3"></div>
                        <div id="accProfileTopWinners"></div>
                    </div>

                    <!-- Tab 2: Cloud Scenarios -->
                    <div class="acc-tab-pane" data-acc-pane="scenarios" style="display: none;">
                        <div id="accScenarioSavePanel" class="account-subpanel mb-3">
                            <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                                <strong class="small"><i class="bi bi-cloud-upload me-1" aria-hidden="true"></i>Save Current Simulator Setup to Cloud</strong>
                                <button type="button" id="accToggleSaveScenarioFormBtn" class="btn btn-primary btn-sm">
                                    <i class="bi bi-plus-lg" aria-hidden="true"></i>Save to Cloud
                                </button>
                            </div>
                            <form id="accSaveScenarioForm" style="display: none;" class="mt-2 pt-2 border-top">
                                <div class="row g-2">
                                    <div class="col-md-6">
                                        <label for="accScenarioTitle" class="form-label">Scenario Title</label>
                                        <input type="text" id="accScenarioTitle" class="form-control form-control-sm" maxlength="100" required placeholder="e.g. Dream 2026 Roster">
                                    </div>
                                    <div class="col-md-6">
                                        <label for="accScenarioDesc" class="form-label">Description <span class="text-muted fw-normal">(optional)</span></label>
                                        <input type="text" id="accScenarioDesc" class="form-control form-control-sm" maxlength="400" placeholder="Short note about odds or theme">
                                    </div>
                                    <div class="col-12 d-flex flex-wrap justify-content-between align-items-center gap-2 mt-2">
                                        <div class="form-check m-0">
                                            <input class="form-check-input" type="checkbox" id="accScenarioPublic">
                                            <label class="form-check-label small" for="accScenarioPublic">
                                                Make public in Community Hub
                                            </label>
                                        </div>
                                        <div class="d-flex gap-2">
                                            <button type="button" id="accCancelSaveScenarioBtn" class="btn btn-outline-secondary btn-sm">Cancel</button>
                                            <button type="submit" id="accSubmitSaveScenarioBtn" class="btn btn-success btn-sm">
                                                <i class="bi bi-cloud-check" aria-hidden="true"></i>Save Scenario
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            </form>
                        </div>
                        <div id="accScenariosList">
                            <div class="text-center text-muted py-3 small">Loading cloud scenarios…</div>
                        </div>
                    </div>

                    <!-- Tab 3: My History -->
                    <div class="acc-tab-pane" data-acc-pane="history" style="display: none;">
                        <div id="accHistoryKpis" class="account-kpi-grid mb-3"></div>
                        <div id="accHistoryList">
                            <div class="text-center text-muted py-3 small">Loading simulation history…</div>
                        </div>
                    </div>

                    <!-- Tab 4: My Fan Contests -->
                    <div class="acc-tab-pane" data-acc-pane="fan-contests" style="display: none;">
                        <div id="accFanContestsList">
                            <div class="text-center text-muted py-3 small">Loading linked Fan Contests…</div>
                        </div>
                    </div>

                    <!-- Tab 5: Settings -->
                    <div class="acc-tab-pane" data-acc-pane="settings" style="display: none;">
                        <div id="accOAuthBadgesWrap" class="account-subpanel mb-3" style="display: none;">
                            <div class="small fw-semibold mb-2">Connected Login Provider</div>
                            <div id="accOAuthBadges" class="d-flex flex-wrap gap-2"></div>
                        </div>

                        <form id="accProfileSettingsForm" class="mb-4" novalidate>
                            <div id="accSettingsFeedback" class="alert py-2 px-3 small mb-3" style="display: none;" role="alert"></div>

                            <div id="accSetUsernameWrap" class="mb-3" style="display: none;">
                                <label for="accSetUsername" class="form-label">
                                    Username <span class="badge bg-info text-dark ms-1">1-time change</span>
                                </label>
                                <div class="input-group input-group-sm">
                                    <span class="input-group-text">@</span>
                                    <input type="text" id="accSetUsername" class="form-control" minlength="3" maxlength="24" autocomplete="off" placeholder="Choose your handle (3–24 chars)">
                                </div>
                                <div class="form-text small">You can customize your auto-generated handle once (letters, numbers, _ or -).</div>
                            </div>

                            <div class="mb-3">
                                <div class="d-flex justify-content-between align-items-center mb-1">
                                    <label for="accSetFlagSearch" class="form-label m-0">Avatar Flag</label>
                                    <span id="accSetSelectedFlagPreview" class="small text-muted"></span>
                                </div>
                                <input type="search" id="accSetFlagSearch" class="form-control form-control-sm mb-2" autocomplete="off" placeholder="Search country flag…">
                                <div id="accSetFlagGrid" class="flag-picker-grid" role="listbox" aria-label="Choose profile avatar flag"></div>
                            </div>

                            <div class="mb-3">
                                <div class="d-flex justify-content-between align-items-center mb-1">
                                    <label for="accSetBio" class="form-label m-0">Short Bio</label>
                                    <span id="accSetBioCount" class="small text-muted tabular-nums">0/160</span>
                                </div>
                                <textarea id="accSetBio" class="form-control form-control-sm" rows="2" maxlength="160" placeholder="Tell the community your favorite ESC era or country…"></textarea>
                            </div>

                            <div class="mb-3">
                                <label for="accSetEmail" class="form-label">Email <span class="text-muted fw-normal">(optional, private)</span></label>
                                <input type="email" id="accSetEmail" class="form-control form-control-sm" maxlength="120" placeholder="you@example.com">
                            </div>

                            <button type="submit" id="accSaveProfileBtn" class="btn btn-primary btn-sm">
                                <i class="bi bi-check2" aria-hidden="true"></i>Save Profile
                            </button>
                        </form>

                        <div class="account-subpanel mb-3">
                            <div class="form-check form-switch m-0">
                                <input class="form-check-input" type="checkbox" id="accAutoSaveHistoryToggle">
                                <label class="form-check-label small" for="accAutoSaveHistoryToggle">
                                    <strong>Auto-save results to my history</strong> — automatically record every Grand Final you generate
                                </label>
                            </div>
                        </div>

                        <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 pt-3 border-top">
                            <span class="small text-muted">Session controls</span>
                            <div class="d-flex flex-wrap gap-2">
                                <button type="button" id="accLogoutBtn" class="btn btn-outline-secondary btn-sm">
                                    <i class="bi bi-box-arrow-right" aria-hidden="true"></i>Log Out
                                </button>
                                <button type="button" id="accLogoutAllBtn" class="btn btn-outline-danger btn-sm">
                                    <i class="bi bi-shield-x" aria-hidden="true"></i>Log Out All Devices
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    </div>

    <!-- History Full Table Detail Modal -->
    <div class="modal fade" id="historyDetailModal" tabindex="-1" aria-labelledby="historyDetailModalLabel" aria-hidden="true">
        <div class="modal-dialog modal-xl modal-dialog-scrollable">
            <div class="modal-content">
                <div class="modal-header">
                    <div>
                        <h5 class="modal-title" id="historyDetailModalLabel">Simulation Results</h5>
                        <div id="historyDetailSubtitle" class="small text-muted"></div>
                    </div>
                    <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
                </div>
                <div class="modal-body" id="historyDetailBody"></div>
                <div class="modal-footer">
                    <button type="button" class="btn btn-secondary btn-sm" data-bs-dismiss="modal">Close</button>
                </div>
            </div>
        </div>
    </div>
    `;

    document.body.insertAdjacentHTML('beforeend', html);
}

// =============================================================================
// Header Button & Modal State Rendering
// =============================================================================

function updateHeaderButton() {
    const btn = document.getElementById('accountHeaderBtn');
    if (!btn) return;
    const user = getCurrentUser();
    if (user && isAuthenticated()) {
        const safeFlag = utils.sanitizeCssIdent(user.avatar_flag || 'eu') || 'eu';
        btn.className = 'btn btn-sm btn-outline-primary account-header-btn account-header-btn--authed';
        btn.title = `Signed in as ${user.username} — Open account`;
        btn.innerHTML = `<span class="flag-icon flag-icon-${safeFlag} account-btn-flag" aria-hidden="true"></span><span class="account-btn-username">${utils.escapeHtml(user.username)}</span>`;
    } else {
        btn.className = 'btn btn-sm btn-outline-secondary account-header-btn';
        btn.title = 'Sign in or create an optional account for Cloud Sync & History';
        btn.innerHTML = '<i class="bi bi-person-circle" aria-hidden="true"></i>Sign In';
    }
}

export function showGlobalToast(msg, variant = 'success') {
    if (!msg) return;
    const mapped = variant === 'danger' ? 'error' : variant;
    showToast(msg, mapped);
}

function showStatusToast(msg, variant = 'success') {
    const banner = document.getElementById('accStatusBanner');
    if (!banner) return;
    banner.className = `alert alert-${variant} py-2 px-3 small mb-3`;
    banner.textContent = msg;
    banner.style.display = 'block';
    clearTimeout(banner._hideTimer);
    banner._hideTimer = setTimeout(() => {
        banner.style.display = 'none';
    }, 4500);
}

function setActiveAccountTab(tabName) {
    document.querySelectorAll('#accountTabs [data-acc-tab]').forEach(btn => {
        const active = btn.dataset.accTab === tabName;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    document.querySelectorAll('#accountModal .acc-tab-pane').forEach(pane => {
        pane.style.display = pane.dataset.accPane === tabName ? '' : 'none';
    });
}

function renderKpiCards(container, stats) {
    if (!container) return;
    const total = Number(stats?.total_sims || 0);
    const topWinner = stats?.top_winners?.[0] || null;
    const topLast = stats?.most_last_places?.[0] || null;

    container.innerHTML = '';

    const makeCard = (label, valueNode, subText) => {
        const card = document.createElement('div');
        card.className = 'account-kpi-card';
        const lbl = document.createElement('div');
        lbl.className = 'account-kpi-label';
        lbl.textContent = label;
        const val = document.createElement('div');
        val.className = 'account-kpi-value';
        val.appendChild(valueNode);
        const sub = document.createElement('div');
        sub.className = 'account-kpi-sub';
        sub.textContent = subText;
        card.append(lbl, val, sub);
        return card;
    };

    const totalVal = document.createElement('span');
    totalVal.className = 'tabular-nums';
    totalVal.textContent = String(total);
    container.appendChild(makeCard('Total Simulations', totalVal, total === 1 ? '1 saved Grand Final' : `${total} saved Grand Finals`));

    const winVal = document.createElement('span');
    if (topWinner) {
        winVal.appendChild(utils.makeFlagSpan(topWinner.country, 'me-2'));
        winVal.appendChild(document.createTextNode(topWinner.country));
    } else {
        winVal.textContent = '—';
    }
    container.appendChild(makeCard(
        'Most Frequent Winner',
        winVal,
        topWinner ? `${topWinner.count} ${topWinner.count === 1 ? 'win' : 'wins'}` : 'Save a result to start tracking'
    ));

    const lastVal = document.createElement('span');
    if (topLast) {
        lastVal.appendChild(utils.makeFlagSpan(topLast.country, 'me-2'));
        lastVal.appendChild(document.createTextNode(topLast.country));
    } else {
        lastVal.textContent = '—';
    }
    container.appendChild(makeCard(
        'Most Frequent Last Place',
        lastVal,
        topLast ? `${topLast.count} ${topLast.count === 1 ? 'time' : 'times'}` : 'No last-place records yet'
    ));
}

function renderProfileTab() {
    const user = getCurrentUser();
    if (!user) return;

    const safeFlag = utils.sanitizeCssIdent(user.avatar_flag || 'eu') || 'eu';
    const headerFlag = document.getElementById('accHeaderFlag');
    const headerTitle = document.getElementById('accountModalLabel');
    const headerMeta = document.getElementById('accHeaderMeta');
    if (headerFlag) headerFlag.className = `flag-icon flag-icon-${safeFlag} account-modal-flag`;
    if (headerTitle) headerTitle.textContent = `@${user.username}`;
    if (headerMeta) {
        const joined = formatDateShort(user.created_at);
        const followers = Number(user.followers_count || 0);
        const following = Number(user.following_count || 0);
        headerMeta.textContent = `${followers} Followers · ${following} Following${joined ? ` · Joined ${joined}` : ''}`;
    }

    const bioBox = document.getElementById('accProfileBioBox');
    if (bioBox) {
        bioBox.innerHTML = '';
        const bioText = document.createElement('div');
        bioText.className = user.bio ? 'small' : 'small text-muted fst-italic';
        bioText.textContent = user.bio || 'No bio set yet — add one in the Settings tab.';
        bioBox.appendChild(bioText);
    }

    renderKpiCards(document.getElementById('accProfileKpis'), historyStatsCache);

    const winnersWrap = document.getElementById('accProfileTopWinners');
    if (winnersWrap) {
        winnersWrap.innerHTML = '';
        const top = (historyStatsCache.top_winners || []).slice(0, 5);
        if (top.length > 0) {
            const heading = document.createElement('div');
            heading.className = 'small fw-bold mb-2';
            heading.textContent = 'Personal Hall of Fame — Top Winners';
            winnersWrap.appendChild(heading);

            const list = document.createElement('div');
            list.className = 'account-mini-list';
            top.forEach((item, idx) => {
                const row = document.createElement('div');
                row.className = 'account-mini-row';
                const left = document.createElement('span');
                left.className = 'd-inline-flex align-items-center gap-2';
                const rank = document.createElement('span');
                rank.className = 'badge bg-secondary tabular-nums';
                rank.textContent = `#${idx + 1}`;
                left.append(rank, utils.makeFlagSpan(item.country), document.createTextNode(item.country));

                const right = document.createElement('span');
                right.className = 'small fw-semibold tabular-nums';
                right.textContent = `${item.count} ${item.count === 1 ? 'win' : 'wins'}`;
                row.append(left, right);
                list.appendChild(row);
            });
            winnersWrap.appendChild(list);
        }
    }
}

function renderCloudScenariosTab() {
    const savePanel = document.getElementById('accScenarioSavePanel');
    if (savePanel) {
        savePanel.style.display = uiConfig.page === 'simulator' ? '' : 'none';
    }

    const container = document.getElementById('accScenariosList');
    if (!container) return;
    container.innerHTML = '';

    if (scenariosLoadError && cloudScenariosCache.length === 0) {
        const errWrap = document.createElement('div');
        errWrap.className = 'text-center py-4 small';
        const msg = document.createElement('div');
        msg.className = 'text-danger mb-2';
        msg.textContent = `Could not load cloud scenarios (${scenariosLoadError}).`;
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'btn btn-outline-secondary btn-sm';
        retry.textContent = 'Retry';
        retry.addEventListener('click', () => loadAccountData(true));
        errWrap.append(msg, retry);
        container.appendChild(errWrap);
        return;
    }

    if (cloudScenariosCache.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'text-center text-muted py-4 small';
        empty.textContent = uiConfig.page === 'simulator'
            ? 'No cloud scenarios saved yet. Click "Save to Cloud" above to store your current contest setup.'
            : 'No cloud scenarios saved yet. Save setups from Classic Simulator to access them anywhere.';
        container.appendChild(empty);
        return;
    }

    const list = document.createElement('div');
    list.className = 'd-flex flex-column gap-2';

    cloudScenariosCache.forEach(item => {
        const card = document.createElement('div');
        card.className = 'account-item-card';

        const top = document.createElement('div');
        top.className = 'd-flex flex-wrap justify-content-between align-items-start gap-2';

        const info = document.createElement('div');
        info.className = 'min-w-0';

        const titleRow = document.createElement('div');
        titleRow.className = 'd-flex flex-wrap align-items-center gap-2';
        const titleEl = document.createElement('strong');
        titleEl.textContent = item.title;

        const countBadge = document.createElement('span');
        countBadge.className = 'badge bg-secondary tabular-nums';
        countBadge.textContent = `${item.country_count} countries`;

        const visBadge = document.createElement('span');
        visBadge.className = item.is_public ? 'badge bg-success' : 'badge bg-secondary';
        visBadge.textContent = item.is_public ? 'Public' : 'Private';

        titleRow.append(titleEl, countBadge, visBadge);
        info.appendChild(titleRow);

        if (item.description) {
            const desc = document.createElement('div');
            desc.className = 'small text-muted mt-1';
            desc.textContent = item.description;
            info.appendChild(desc);
        }

        const meta = document.createElement('div');
        meta.className = 'small text-muted mt-1';
        meta.textContent = `Updated ${formatDateShort(item.updated_at)} · ${item.likes_count || 0} likes · ${item.clones_count || 0} clones`;
        info.appendChild(meta);

        const actions = document.createElement('div');
        actions.className = 'd-flex flex-wrap gap-1';

        const loadBtn = document.createElement('button');
        loadBtn.type = 'button';
        loadBtn.className = 'btn btn-primary btn-sm';
        loadBtn.innerHTML = uiConfig.page === 'simulator'
            ? '<i class="bi bi-cloud-arrow-down" aria-hidden="true"></i>Load'
            : '<i class="bi bi-box-arrow-up-right" aria-hidden="true"></i>Open in Simulator';
        loadBtn.addEventListener('click', () => {
            if (uiConfig.page === 'simulator' && typeof uiConfig.onApplyScenario === 'function') {
                uiConfig.onShowSimulator?.();
                uiConfig.onApplyScenario(item.scenario_json);
                hideModalById('accountModal');
            } else {
                try {
                    sessionStorage.setItem(PENDING_CLOUD_SCENARIO_KEY, JSON.stringify(item.scenario_json));
                } catch {
                    // Ignore storage error
                }
                location.href = 'index.html?mode=simulator';
            }
        });

        const visBtn = document.createElement('button');
        visBtn.type = 'button';
        visBtn.className = 'btn btn-outline-secondary btn-sm';
        visBtn.textContent = item.is_public ? 'Make Private' : 'Make Public';
        visBtn.addEventListener('click', async () => {
            visBtn.disabled = true;
            try {
                const res = await apiFetch(`/api/cloud/scenarios/${encodeURIComponent(item.id)}`, {
                    method: 'PUT',
                    body: { is_public: !item.is_public }
                });
                const idx = cloudScenariosCache.findIndex(s => s.id === item.id);
                if (idx >= 0 && res.scenario) cloudScenariosCache[idx] = res.scenario;
                renderCloudScenariosTab();
            } catch (err) {
                showToast(`Could not update visibility: ${err.message}`, 'error');
                visBtn.disabled = false;
            }
        });

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-outline-danger btn-sm';
        delBtn.title = 'Delete cloud scenario';
        delBtn.innerHTML = '<i class="bi bi-trash" aria-hidden="true"></i>';
        delBtn.addEventListener('click', async () => {
            const ok = await showConfirm({
                title: 'Delete Cloud Scenario',
                message: `Permanently delete cloud scenario "${item.title}"?`,
                confirmText: 'Delete',
                danger: true
            });
            if (!ok) return;
            delBtn.disabled = true;
            try {
                await apiFetch(`/api/cloud/scenarios/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
                cloudScenariosCache = cloudScenariosCache.filter(s => s.id !== item.id);
                renderCloudScenariosTab();
                showToast(`Deleted "${item.title}".`, 'info');
            } catch (err) {
                showToast(`Could not delete scenario: ${err.message}`, 'error');
                delBtn.disabled = false;
            }
        });

        actions.append(loadBtn, visBtn, delBtn);
        top.append(info, actions);
        card.appendChild(top);
        list.appendChild(card);
    });

    container.appendChild(list);
}

export function openHistoryDetailModal(entry) {
    const titleEl = document.getElementById('historyDetailModalLabel');
    const subEl = document.getElementById('historyDetailSubtitle');
    const bodyEl = document.getElementById('historyDetailBody');
    if (!bodyEl) return;

    if (titleEl) titleEl.textContent = entry.title || 'Simulation Results';
    if (subEl) {
        subEl.textContent = `${entry.country_count} countries · Saved ${formatDateShort(entry.created_at)}`;
    }

    bodyEl.innerHTML = '';

    const standings = Array.isArray(entry.results_json?.standings) ? entry.results_json.standings : [];
    if (standings.length === 0) {
        const msg = document.createElement('div');
        msg.className = 'text-muted small py-3 text-center';
        msg.textContent = 'Detailed standings table is not available for this saved run.';
        bodyEl.appendChild(msg);
        showModalById('historyDetailModal');
        return;
    }

    // Podium summary strip
    const podium = document.createElement('div');
    podium.className = 'account-kpi-grid mb-3';
    const labels = ['1st · Winner', '2nd · Runner-Up', '3rd · Third Place'];
    standings.slice(0, 3).forEach((row, idx) => {
        const card = document.createElement('div');
        card.className = 'account-kpi-card';
        const lbl = document.createElement('div');
        lbl.className = 'account-kpi-label';
        lbl.textContent = labels[idx];
        const val = document.createElement('div');
        val.className = 'account-kpi-value';
        const safeFlag = utils.sanitizeCssIdent(row.flag || utils.getCountryCode(row.country)) || 'unknown';
        const flagSpan = document.createElement('span');
        flagSpan.className = `flag-icon flag-icon-${safeFlag} me-2`;
        val.append(flagSpan, document.createTextNode(`${row.country} (${row.total} pts)`));
        const sub = document.createElement('div');
        sub.className = 'account-kpi-sub';
        sub.textContent = `Jury: ${row.juryTotal} · Tele: ${row.teleTotal}${row.songTitle ? ` · "${row.songTitle}"` : ''}`;
        card.append(lbl, val, sub);
        podium.appendChild(card);
    });
    bodyEl.appendChild(podium);

    // Full standings table
    const wrap = document.createElement('div');
    wrap.className = 'table-responsive';
    const table = document.createElement('table');
    table.className = 'table table-striped eurovision-table mb-0';
    table.innerHTML = '<thead><tr><th class="text-center">Rank</th><th>Country</th><th>Song</th><th>Artist</th><th>Genre</th><th class="points">Jury</th><th class="points">Tele</th><th class="points">Total</th></tr></thead><tbody></tbody>';
    const tbody = table.tBodies[0];

    standings.forEach((row, idx) => {
        const tr = document.createElement('tr');
        if (row.isAQ) tr.classList.add('auto-qualifier');

        const tdRank = document.createElement('td');
        tdRank.className = 'text-center tabular-nums fw-bold';
        tdRank.textContent = String(row.rank || idx + 1);

        const tdCountry = document.createElement('td');
        const safeFlag = utils.sanitizeCssIdent(row.flag || utils.getCountryCode(row.country)) || 'unknown';
        const flagSpan = document.createElement('span');
        flagSpan.className = `flag-icon flag-icon-${safeFlag} me-2`;
        tdCountry.append(flagSpan, document.createTextNode(row.country));

        const tdSong = document.createElement('td');
        tdSong.textContent = row.songTitle || '-';

        const tdArtist = document.createElement('td');
        tdArtist.textContent = row.artistName || '-';

        const tdGenre = document.createElement('td');
        tdGenre.textContent = row.genre || '-';

        const tdJury = document.createElement('td');
        tdJury.className = 'points tabular-nums';
        tdJury.textContent = String(row.juryTotal ?? 0);

        const tdTele = document.createElement('td');
        tdTele.className = 'points tabular-nums';
        tdTele.textContent = String(row.teleTotal ?? 0);

        const tdTotal = document.createElement('td');
        tdTotal.className = 'points tabular-nums fw-bold';
        tdTotal.textContent = String(row.total ?? (Number(row.juryTotal || 0) + Number(row.teleTotal || 0)));

        tr.append(tdRank, tdCountry, tdSong, tdArtist, tdGenre, tdJury, tdTele, tdTotal);
        tbody.appendChild(tr);
    });

    wrap.appendChild(table);
    bodyEl.appendChild(wrap);
    showModalById('historyDetailModal');
}

function renderHistoryTab() {
    renderKpiCards(document.getElementById('accHistoryKpis'), historyStatsCache);

    const container = document.getElementById('accHistoryList');
    if (!container) return;
    container.innerHTML = '';

    if (historyLoadError && historyCache.length === 0) {
        const errWrap = document.createElement('div');
        errWrap.className = 'text-center py-4 small';
        const msg = document.createElement('div');
        msg.className = 'text-danger mb-2';
        msg.textContent = `Could not load simulation history (${historyLoadError}).`;
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'btn btn-outline-secondary btn-sm';
        retry.textContent = 'Retry';
        retry.addEventListener('click', () => loadAccountData(true));
        errWrap.append(msg, retry);
        container.appendChild(errWrap);
        return;
    }

    if (historyCache.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'text-center text-muted py-4 small';
        empty.textContent = 'No simulation history saved yet. Generate a Grand Final and click "Save Result to History" (or enable auto-save in Settings).';
        container.appendChild(empty);
        return;
    }

    const list = document.createElement('div');
    list.className = 'd-flex flex-column gap-2';

    historyCache.forEach(entry => {
        const card = document.createElement('div');
        card.className = 'account-item-card';

        const top = document.createElement('div');
        top.className = 'd-flex flex-wrap justify-content-between align-items-start gap-2';

        const info = document.createElement('div');
        info.className = 'min-w-0';

        const titleRow = document.createElement('div');
        titleRow.className = 'd-flex flex-wrap align-items-center gap-2';
        const titleEl = document.createElement('strong');
        titleEl.textContent = entry.title;

        const cntBadge = document.createElement('span');
        cntBadge.className = 'badge bg-secondary tabular-nums';
        cntBadge.textContent = `${entry.country_count} countries`;

        const visBadge = document.createElement('span');
        visBadge.className = entry.is_public ? 'badge bg-success' : 'badge bg-secondary';
        visBadge.textContent = entry.is_public ? 'Public' : 'Private';

        titleRow.append(titleEl, cntBadge, visBadge);
        info.appendChild(titleRow);

        const podium = document.createElement('div');
        podium.className = 'd-flex flex-wrap align-items-center gap-2 small mt-2';

        const winFlagCode = utils.sanitizeCssIdent(entry.winner_flag || utils.getCountryCode(entry.winner_country)) || 'unknown';
        const firstPill = document.createElement('span');
        firstPill.className = 'account-podium-pill account-podium-pill--gold';
        firstPill.innerHTML = `1st <span class="flag-icon flag-icon-${winFlagCode}" aria-hidden="true"></span> ${utils.escapeHtml(entry.winner_country)}`;
        podium.appendChild(firstPill);

        if (entry.runner_up) {
            const p2 = document.createElement('span');
            p2.className = 'account-podium-pill';
            p2.append(document.createTextNode('2nd '), utils.makeFlagSpan(entry.runner_up), document.createTextNode(' ' + entry.runner_up));
            podium.appendChild(p2);
        }
        if (entry.third_place) {
            const p3 = document.createElement('span');
            p3.className = 'account-podium-pill';
            p3.append(document.createTextNode('3rd '), utils.makeFlagSpan(entry.third_place), document.createTextNode(' ' + entry.third_place));
            podium.appendChild(p3);
        }
        info.appendChild(podium);

        const meta = document.createElement('div');
        meta.className = 'small text-muted mt-1';
        meta.textContent = `${formatDateShort(entry.created_at)}${entry.last_place ? ` · Last: ${entry.last_place}` : ''} · ${entry.likes_count || 0} likes`;
        info.appendChild(meta);

        const actions = document.createElement('div');
        actions.className = 'd-flex flex-wrap gap-1';

        const viewBtn = document.createElement('button');
        viewBtn.type = 'button';
        viewBtn.className = 'btn btn-primary btn-sm';
        viewBtn.innerHTML = '<i class="bi bi-table" aria-hidden="true"></i>View Full Table';
        viewBtn.addEventListener('click', () => openHistoryDetailModal(entry));

        const visBtn = document.createElement('button');
        visBtn.type = 'button';
        visBtn.className = 'btn btn-outline-secondary btn-sm';
        visBtn.textContent = entry.is_public ? 'Make Private' : 'Make Public';
        visBtn.addEventListener('click', async () => {
            visBtn.disabled = true;
            try {
                const res = await apiFetch(`/api/history/${encodeURIComponent(entry.id)}`, {
                    method: 'PATCH',
                    body: { is_public: !entry.is_public }
                });
                const idx = historyCache.findIndex(h => h.id === entry.id);
                if (idx >= 0 && res.entry) historyCache[idx] = res.entry;
                renderHistoryTab();
            } catch (err) {
                showToast(`Could not update history visibility: ${err.message}`, 'error');
                visBtn.disabled = false;
            }
        });

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-outline-danger btn-sm';
        delBtn.title = 'Delete simulation';
        delBtn.innerHTML = '<i class="bi bi-trash" aria-hidden="true"></i>';
        delBtn.addEventListener('click', async () => {
            const ok = await showConfirm({
                title: 'Delete Simulation History',
                message: `Delete "${entry.title}" from your simulation history?`,
                confirmText: 'Delete',
                danger: true
            });
            if (!ok) return;
            delBtn.disabled = true;
            try {
                await apiFetch(`/api/history/${encodeURIComponent(entry.id)}`, { method: 'DELETE' });
                await loadAccountData(true);
                showToast(`Deleted "${entry.title}" from history.`, 'info');
            } catch (err) {
                showToast(`Could not delete history entry: ${err.message}`, 'error');
                delBtn.disabled = false;
            }
        });

        actions.append(viewBtn, visBtn, delBtn);
        top.append(info, actions);
        card.appendChild(top);
        list.appendChild(card);
    });

    container.appendChild(list);
}

function renderFanContestsTab() {
    const container = document.getElementById('accFanContestsList');
    if (!container) return;
    container.innerHTML = '';

    if (fanContestsLoadError && fanContestsCache.length === 0) {
        const errWrap = document.createElement('div');
        errWrap.className = 'text-center py-4 small';
        const msg = document.createElement('div');
        msg.className = 'text-danger mb-2';
        msg.textContent = `Could not load linked Fan Contests (${fanContestsLoadError}).`;
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'btn btn-outline-secondary btn-sm';
        retry.textContent = 'Retry';
        retry.addEventListener('click', () => loadAccountData(true));
        errWrap.append(msg, retry);
        container.appendChild(errWrap);
        return;
    }

    if (fanContestsCache.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'text-center text-muted py-4 small';
        empty.innerHTML = 'No linked Fan Contests yet. When you host, submit, or vote in a <a href="fan-contest.html">Fan Contest</a> while signed in, it appears here automatically.';
        container.appendChild(empty);
        return;
    }

    const list = document.createElement('div');
    list.className = 'd-flex flex-column gap-2';

    fanContestsCache.forEach(item => {
        const card = document.createElement('div');
        card.className = 'account-item-card';

        const top = document.createElement('div');
        top.className = 'd-flex flex-wrap justify-content-between align-items-center gap-2';

        const info = document.createElement('div');
        const titleRow = document.createElement('div');
        titleRow.className = 'd-flex flex-wrap align-items-center gap-2';

        const titleEl = document.createElement('strong');
        titleEl.textContent = item.contest_name || `Edition ${item.contest_code}`;

        const roleBadge = document.createElement('span');
        const isHost = item.role === 'host';
        roleBadge.className = isHost ? 'badge bg-warning text-dark' : 'badge bg-primary';
        roleBadge.textContent = isHost ? 'Host' : (item.role ? item.role[0].toUpperCase() + item.role.slice(1) : 'Participant');

        const codeBadge = document.createElement('span');
        codeBadge.className = 'badge bg-dark tabular-nums';
        codeBadge.textContent = item.contest_code;

        titleRow.append(titleEl, roleBadge, codeBadge);

        if (item.status) {
            const st = document.createElement('span');
            st.className = item.is_active ? 'badge bg-success' : 'badge bg-secondary';
            st.textContent = item.is_active ? item.status : 'Expired';
            titleRow.appendChild(st);
        }

        const meta = document.createElement('div');
        meta.className = 'small text-muted mt-1';
        meta.textContent = `Linked ${formatDateShort(item.linked_at)}`;
        info.append(titleRow, meta);

        const actions = document.createElement('div');
        actions.className = 'd-flex flex-wrap gap-1';

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'btn btn-outline-secondary btn-sm';
        copyBtn.innerHTML = '<i class="bi bi-clipboard" aria-hidden="true"></i>Copy Code';
        copyBtn.addEventListener('click', async () => {
            try {
                await navigator.clipboard.writeText(item.contest_code);
                copyBtn.innerHTML = '<i class="bi bi-check2" aria-hidden="true"></i>Copied';
                setTimeout(() => {
                    copyBtn.innerHTML = '<i class="bi bi-clipboard" aria-hidden="true"></i>Copy Code';
                }, 1500);
            } catch {
                await showPrompt({
                    title: 'Contest Invite Code',
                    message: 'Share this invite code so friends can join the Fan Contest.',
                    defaultValue: item.contest_code,
                    readOnly: true,
                    confirmText: 'Done'
                });
            }
        });

        const openBtn = document.createElement('a');
        openBtn.href = `fan-contest.html#contest=${encodeURIComponent(item.contest_code)}`;
        openBtn.className = 'btn btn-primary btn-sm';
        openBtn.innerHTML = '<i class="bi bi-box-arrow-up-right" aria-hidden="true"></i>Open';
        if (uiConfig.page === 'fan-contest' && typeof uiConfig.onOpenFanContest === 'function') {
            openBtn.addEventListener('click', (e) => {
                e.preventDefault();
                hideModalById('accountModal');
                uiConfig.onOpenFanContest(item.contest_code);
            });
        }

        actions.append(copyBtn, openBtn);
        top.append(info, actions);
        card.appendChild(top);
        list.appendChild(card);
    });

    container.appendChild(list);
}

// ---- Settings Tab State ----
let settingsSelectedFlag = 'eu';
let regSelectedFlag = 'eu';

function updateFlagPreview(previewEl, code) {
    if (!previewEl) return;
    const safeCode = utils.sanitizeCssIdent(code || 'eu') || 'eu';
    const match = getFlagChoices().find(c => c.code === safeCode);
    const label = match ? match.label : safeCode.toUpperCase();
    previewEl.innerHTML = `<span class="flag-icon flag-icon-${safeCode} me-1" aria-hidden="true"></span>${utils.escapeHtml(label)}`;
}

function populateSettingsTab() {
    const user = getCurrentUser();
    if (!user) return;

    // Linked OAuth provider badges
    const badgesWrap = document.getElementById('accOAuthBadgesWrap');
    const badgesEl = document.getElementById('accOAuthBadges');
    const providers = Array.isArray(user.oauth_providers) ? user.oauth_providers : [];
    if (badgesWrap && badgesEl) {
        badgesEl.innerHTML = '';
        if (providers.length > 0) {
            providers.forEach(p => {
                const pill = document.createElement('span');
                if (p === 'discord') {
                    pill.className = 'oauth-linked-badge oauth-linked-badge--discord';
                    pill.innerHTML = '<i class="bi bi-discord" aria-hidden="true"></i>Connected with Discord';
                } else if (p === 'google') {
                    pill.className = 'oauth-linked-badge oauth-linked-badge--google';
                    pill.innerHTML = '<i class="bi bi-google" aria-hidden="true"></i>Connected with Google';
                } else {
                    pill.className = 'oauth-linked-badge';
                    pill.textContent = `Connected with ${p}`;
                }
                badgesEl.appendChild(pill);
            });
            badgesWrap.style.display = '';
        } else {
            badgesWrap.style.display = 'none';
        }
    }

    // One-time username customization for OAuth accounts
    const usernameWrap = document.getElementById('accSetUsernameWrap');
    const usernameInput = document.getElementById('accSetUsername');
    if (usernameWrap && usernameInput) {
        if (user.can_change_username) {
            usernameWrap.style.display = '';
            usernameInput.value = user.username || '';
        } else {
            usernameWrap.style.display = 'none';
            usernameInput.value = '';
        }
    }

    settingsSelectedFlag = utils.sanitizeCssIdent(user.avatar_flag || 'eu') || 'eu';
    updateFlagPreview(document.getElementById('accSetSelectedFlagPreview'), settingsSelectedFlag);
    const flagSearch = document.getElementById('accSetFlagSearch');
    if (flagSearch) flagSearch.value = '';
    renderFlagPickerGrid(
        document.getElementById('accSetFlagGrid'),
        '',
        settingsSelectedFlag,
        (code) => {
            settingsSelectedFlag = code;
            updateFlagPreview(document.getElementById('accSetSelectedFlagPreview'), code);
            renderFlagPickerGrid(document.getElementById('accSetFlagGrid'), flagSearch?.value || '', code, (c) => {
                settingsSelectedFlag = c;
                updateFlagPreview(document.getElementById('accSetSelectedFlagPreview'), c);
                populateSettingsFlagSelectionOnly();
            });
        }
    );

    const bioEl = document.getElementById('accSetBio');
    const bioCount = document.getElementById('accSetBioCount');
    if (bioEl) {
        bioEl.value = (user.bio || '').slice(0, 160);
        if (bioCount) bioCount.textContent = `${bioEl.value.length}/160`;
    }

    const emailEl = document.getElementById('accSetEmail');
    if (emailEl) emailEl.value = user.email || '';

    const autoSaveEl = document.getElementById('accAutoSaveHistoryToggle');
    if (autoSaveEl) autoSaveEl.checked = getAutoSaveHistoryPref();

    const fb = document.getElementById('accSettingsFeedback');
    if (fb) fb.style.display = 'none';
}

function populateSettingsFlagSelectionOnly() {
    document.querySelectorAll('#accSetFlagGrid .flag-picker-item').forEach(btn => {
        btn.classList.toggle('is-selected', btn.dataset.code === settingsSelectedFlag);
    });
}

// =============================================================================
// One-Click Local-to-Cloud Migration Check
// =============================================================================

function readLocalMigrationCandidates() {
    let localAutosave = null;
    try {
        const raw = localStorage.getItem(AUTOSAVE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object' && Array.isArray(parsed.selectedCountriesData) && parsed.selectedCountriesData.length > 0) {
                localAutosave = parsed;
            }
        }
    } catch {
        localAutosave = null;
    }

    let localCustom = serializeCustomContestants();
    if (localCustom.length === 0) {
        localCustom = readLocalCustomContestants();
    }
    if (localCustom.length === 0 && Array.isArray(localAutosave?.customContestants) && localAutosave.customContestants.length > 0) {
        const codeMap = localAutosave.customcountryCodeMap || {};
        const flagMap = localAutosave.customFlagMap || {};
        localCustom = localAutosave.customContestants.map(name => ({
            name,
            code: codeMap[name] || 'unknown',
            flag: flagMap[name] || ''
        }));
    }

    return { localAutosave, localCustom };
}

function updateMigrationBanner() {
    const banner = document.getElementById('accMigrationBanner');
    if (!banner) return;
    const user = getCurrentUser();
    if (!user || !isAuthenticated()) {
        banner.style.display = 'none';
        return;
    }

    const dismissedKey = `${MIGRATION_DISMISSED_PREFIX}${user.id}`;
    if (localStorage.getItem(dismissedKey) === '1') {
        banner.style.display = 'none';
        return;
    }

    const cloudEmpty = cloudScenariosCache.length === 0 && cloudCustomCountriesCache.length === 0;
    const { localAutosave, localCustom } = readLocalMigrationCandidates();
    if (!cloudEmpty || (!localAutosave && localCustom.length === 0)) {
        banner.style.display = 'none';
        return;
    }

    banner.style.display = 'flex';
}

// =============================================================================
// Data Loading for Account Modal
// =============================================================================

async function loadAccountData(force = false) {
    const user = getCurrentUser();
    if (!user || !isAuthenticated()) return;
    if (!force && cloudLoadedForUserId === user.id) {
        renderProfileTab();
        renderCloudScenariosTab();
        renderHistoryTab();
        renderFanContestsTab();
        updateMigrationBanner();
        return;
    }

    const [scenRes, customRes, histRes, fcRes] = await Promise.allSettled([
        apiFetch('/api/cloud/scenarios'),
        apiFetch('/api/cloud/custom-countries'),
        apiFetch('/api/history'),
        apiFetch('/api/fan-contests/mine')
    ]);

    // If session expired (401) or user switched mid-request, abort stale render
    if (!isAuthenticated() || getCurrentUser()?.id !== user.id) {
        return;
    }

    scenariosLoadError = '';
    historyLoadError = '';
    fanContestsLoadError = '';
    let allSucceeded = true;

    if (scenRes.status === 'fulfilled') {
        cloudScenariosCache = Array.isArray(scenRes.value?.scenarios) ? scenRes.value.scenarios : [];
    } else {
        allSucceeded = false;
        scenariosLoadError = scenRes.reason?.message || 'Network error';
    }
    if (customRes.status === 'fulfilled') {
        cloudCustomCountriesCache = Array.isArray(customRes.value?.countries) ? customRes.value.countries : [];
        if (uiConfig.page === 'simulator' && cloudCustomCountriesCache.length > 0) {
            mergeCustomCountriesIntoState(cloudCustomCountriesCache, false);
        }
    } else {
        allSucceeded = false;
    }
    if (histRes.status === 'fulfilled') {
        historyCache = Array.isArray(histRes.value?.history) ? histRes.value.history : [];
        historyStatsCache = histRes.value?.stats || { total_sims: 0, top_winners: [], most_last_places: [] };
    } else {
        allSucceeded = false;
        historyLoadError = histRes.reason?.message || 'Network error';
    }
    if (fcRes.status === 'fulfilled') {
        fanContestsCache = Array.isArray(fcRes.value?.contests) ? fcRes.value.contests : [];
    } else {
        allSucceeded = false;
        fanContestsLoadError = fcRes.reason?.message || 'Network error';
    }

    cloudLoadedForUserId = allSucceeded ? user.id : null;
    renderProfileTab();
    renderCloudScenariosTab();
    renderHistoryTab();
    renderFanContestsTab();
    updateMigrationBanner();
}

// =============================================================================
// Public Modal Openers
// =============================================================================

function setPasswordSectionExpanded(expanded) {
    const collapse = document.getElementById('authPasswordCollapse');
    const toggleBtn = document.getElementById('authTogglePasswordBtn');
    if (collapse) collapse.style.display = expanded ? '' : 'none';
    if (toggleBtn) {
        toggleBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
        toggleBtn.classList.toggle('is-open', expanded);
    }
}

async function syncAuthModalProviders() {
    const discordBtn = document.getElementById('authDiscordBtn');
    const googleBtn = document.getElementById('authGoogleBtn');
    const noteEl = document.getElementById('authOAuthNote');
    const providers = await fetchAuthProviders();

    if (discordBtn) {
        const disabled = providers.loaded && !providers.discord;
        discordBtn.disabled = disabled;
        discordBtn.title = disabled ? 'Discord login is not configured on the server yet.' : 'Continue with Discord';
    }
    if (googleBtn) {
        const disabled = providers.loaded && !providers.google;
        googleBtn.disabled = disabled;
        googleBtn.title = disabled ? 'Google login is not configured on the server yet.' : 'Continue with Google';
    }
    if (noteEl) {
        if (providers.loaded && !providers.discord && !providers.google) {
            noteEl.textContent = 'Social login is not enabled on the server yet — use password sign-in below.';
            noteEl.style.display = '';
            setPasswordSectionExpanded(true);
        } else {
            noteEl.style.display = 'none';
        }
    }
}

export function openAuthModal(mode = 'login') {
    const errBox = document.getElementById('authFormError');
    if (errBox) errBox.style.display = 'none';
    switchAuthTab(mode);
    setPasswordSectionExpanded(mode === 'register');
    if (mode === 'register') {
        refreshRegisterFlagPicker();
    }
    showModalById('authModal');
    syncAuthModalProviders();
}

export function openAccountModal(initialTab = 'profile') {
    if (!isAuthenticated()) {
        openAuthModal('login');
        return;
    }
    setActiveAccountTab(initialTab);
    renderProfileTab();
    populateSettingsTab();
    showModalById('accountModal');
    loadAccountData(true);
}

function switchAuthTab(mode) {
    const isRegister = mode === 'register';
    document.getElementById('authTabLoginBtn')?.classList.toggle('is-active', !isRegister);
    document.getElementById('authTabRegisterBtn')?.classList.toggle('is-active', isRegister);
    document.getElementById('authTabLoginBtn')?.setAttribute('aria-selected', !isRegister ? 'true' : 'false');
    document.getElementById('authTabRegisterBtn')?.setAttribute('aria-selected', isRegister ? 'true' : 'false');
    const loginForm = document.getElementById('authLoginForm');
    const regForm = document.getElementById('authRegisterForm');
    if (loginForm) loginForm.style.display = isRegister ? 'none' : '';
    if (regForm) regForm.style.display = isRegister ? '' : 'none';
    const errBox = document.getElementById('authFormError');
    if (errBox) errBox.style.display = 'none';
}

function showAuthError(msg) {
    const errBox = document.getElementById('authFormError');
    if (!errBox) return;
    errBox.textContent = msg;
    errBox.style.display = 'block';
}

function refreshRegisterFlagPicker() {
    const searchVal = document.getElementById('authRegFlagSearch')?.value || '';
    updateFlagPreview(document.getElementById('authRegSelectedFlagPreview'), regSelectedFlag);
    renderFlagPickerGrid(
        document.getElementById('authRegFlagGrid'),
        searchVal,
        regSelectedFlag,
        (code) => {
            regSelectedFlag = code;
            updateFlagPreview(document.getElementById('authRegSelectedFlagPreview'), code);
            document.querySelectorAll('#authRegFlagGrid .flag-picker-item').forEach(btn => {
                btn.classList.toggle('is-selected', btn.dataset.code === code);
            });
        }
    );
}

// =============================================================================
// Event Binding & Initialization
// =============================================================================

function bindModalEvents() {
    document.getElementById('accountHeaderBtn')?.addEventListener('click', () => {
        if (isAuthenticated()) {
            openAccountModal('profile');
        } else {
            openAuthModal('login');
        }
    });

    document.getElementById('cloudScenarioButton')?.addEventListener('click', () => {
        if (isAuthenticated()) {
            openAccountModal('scenarios');
        } else {
            openAuthModal('login');
        }
    });

    const startOAuth = (provider) => {
        const dBtn = document.getElementById('authDiscordBtn');
        const gBtn = document.getElementById('authGoogleBtn');
        if (dBtn?.dataset.navigating === '1' || gBtn?.dataset.navigating === '1') return;
        if (dBtn) { dBtn.disabled = true; dBtn.dataset.navigating = '1'; }
        if (gBtn) { gBtn.disabled = true; gBtn.dataset.navigating = '1'; }
        window.location.href = getOAuthStartUrl(provider);
    };

    document.getElementById('authDiscordBtn')?.addEventListener('click', () => startOAuth('discord'));
    document.getElementById('authGoogleBtn')?.addEventListener('click', () => startOAuth('google'));

    document.getElementById('authTogglePasswordBtn')?.addEventListener('click', () => {
        const collapse = document.getElementById('authPasswordCollapse');
        const isCurrentlyHidden = !collapse || collapse.style.display === 'none';
        setPasswordSectionExpanded(isCurrentlyHidden);
    });

    document.getElementById('authTabLoginBtn')?.addEventListener('click', () => switchAuthTab('login'));
    document.getElementById('authTabRegisterBtn')?.addEventListener('click', () => {
        switchAuthTab('register');
        refreshRegisterFlagPicker();
    });

    document.getElementById('authRegFlagSearch')?.addEventListener('input', refreshRegisterFlagPicker);

    document.getElementById('accSetFlagSearch')?.addEventListener('input', (e) => {
        renderFlagPickerGrid(
            document.getElementById('accSetFlagGrid'),
            e.target.value,
            settingsSelectedFlag,
            (code) => {
                settingsSelectedFlag = code;
                updateFlagPreview(document.getElementById('accSetSelectedFlagPreview'), code);
                populateSettingsFlagSelectionOnly();
            }
        );
    });

    document.getElementById('accSetBio')?.addEventListener('input', (e) => {
        const cnt = document.getElementById('accSetBioCount');
        if (cnt) cnt.textContent = `${e.target.value.length}/160`;
    });

    // Sign In submit
    document.getElementById('authLoginForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (isLoggingIn) return;
        const username = document.getElementById('authLoginUsername')?.value.trim() || '';
        const password = document.getElementById('authLoginPassword')?.value || '';
        if (!username || !password) {
            showAuthError('Please enter both username and password.');
            return;
        }
        const btn = document.getElementById('authLoginSubmitBtn');
        isLoggingIn = true;
        if (btn) btn.disabled = true;
        try {
            await loginAccount({ username, password });
            document.getElementById('authLoginPassword').value = '';
            hideModalById('authModal');
        } catch (err) {
            showAuthError(err.message || 'Sign in failed.');
        } finally {
            isLoggingIn = false;
            if (btn) btn.disabled = false;
        }
    });

    // Register submit
    document.getElementById('authRegisterForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (isRegistering) return;
        const username = document.getElementById('authRegUsername')?.value.trim() || '';
        const password = document.getElementById('authRegPassword')?.value || '';
        const email = document.getElementById('authRegEmail')?.value.trim() || '';

        if (!/^[a-zA-Z0-9_-]{3,24}$/.test(username)) {
            showAuthError('Username must be 3–24 characters using only letters, numbers, underscores, or hyphens.');
            return;
        }
        if (password.length < 8) {
            showAuthError('Password must be at least 8 characters long.');
            return;
        }
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
            showAuthError('Please enter a valid email address or leave it empty.');
            return;
        }

        const btn = document.getElementById('authRegisterSubmitBtn');
        isRegistering = true;
        if (btn) btn.disabled = true;
        try {
            await registerAccount({ username, password, email: email || undefined, avatar_flag: regSelectedFlag });
            document.getElementById('authRegPassword').value = '';
            hideModalById('authModal');
        } catch (err) {
            showAuthError(err.message || 'Could not create account.');
        } finally {
            isRegistering = false;
            if (btn) btn.disabled = false;
        }
    });

    // Account modal tab navigation
    document.querySelectorAll('#accountTabs [data-acc-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
            setActiveAccountTab(btn.dataset.accTab);
            if (btn.dataset.accTab === 'settings') {
                populateSettingsTab();
            }
        });
    });

    // Save current setup to cloud
    const toggleSaveBtn = document.getElementById('accToggleSaveScenarioFormBtn');
    const saveForm = document.getElementById('accSaveScenarioForm');
    toggleSaveBtn?.addEventListener('click', () => {
        if (!saveForm) return;
        const show = saveForm.style.display === 'none';
        saveForm.style.display = show ? '' : 'none';
        if (show) {
            const titleIn = document.getElementById('accScenarioTitle');
            if (titleIn && !titleIn.value) {
                titleIn.value = `ESC Setup · ${new Date().toISOString().slice(0, 10)}`;
            }
            titleIn?.focus();
        }
    });

    document.getElementById('accCancelSaveScenarioBtn')?.addEventListener('click', () => {
        if (saveForm) saveForm.style.display = 'none';
    });

    saveForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (isSavingScenario) return;
        if (typeof uiConfig.onCollectScenario !== 'function') return;
        const scenarioData = uiConfig.onCollectScenario();
        if (!scenarioData || (scenarioData.selectedCountriesData.length === 0 && scenarioData.customContestants.length === 0)) {
            showToast('Select at least one country before saving a cloud scenario.', 'warning');
            return;
        }
        const title = document.getElementById('accScenarioTitle')?.value.trim() || '';
        const description = document.getElementById('accScenarioDesc')?.value.trim() || '';
        const isPublic = Boolean(document.getElementById('accScenarioPublic')?.checked);
        if (!title) {
            showToast('Please enter a scenario title.', 'warning');
            return;
        }

        const submitBtn = document.getElementById('accSubmitSaveScenarioBtn');
        isSavingScenario = true;
        if (submitBtn) submitBtn.disabled = true;
        try {
            const res = await apiFetch('/api/cloud/scenarios', {
                method: 'POST',
                body: {
                    title,
                    description,
                    scenario_json: scenarioData,
                    country_count: scenarioData.selectedCountriesData.length,
                    is_public: isPublic
                }
            });
            if (res?.scenario) {
                cloudScenariosCache.unshift(res.scenario);
            }
            document.getElementById('accScenarioTitle').value = '';
            document.getElementById('accScenarioDesc').value = '';
            document.getElementById('accScenarioPublic').checked = false;
            saveForm.style.display = 'none';
            renderCloudScenariosTab();
            updateMigrationBanner();
            showStatusToast(`Saved "${title}" to your Cloud Scenarios.`);
        } catch (err) {
            showToast(`Could not save cloud scenario: ${err.message}`, 'error');
        } finally {
            isSavingScenario = false;
            if (submitBtn) submitBtn.disabled = false;
        }
    });

    // One-click local-to-cloud migration
    document.getElementById('accMigrationSyncBtn')?.addEventListener('click', async () => {
        if (isMigrating) return;
        const btn = document.getElementById('accMigrationSyncBtn');
        const user = getCurrentUser();
        if (!user) return;
        const { localAutosave, localCustom } = readLocalMigrationCandidates();
        isMigrating = true;
        if (btn) btn.disabled = true;
        try {
            const tasks = [];
            if (localCustom.length > 0) {
                tasks.push(
                    apiFetch('/api/cloud/custom-countries', {
                        method: 'PUT',
                        body: { countries: localCustom }
                    })
                );
            }
            if (localAutosave) {
                tasks.push(
                    apiFetch('/api/cloud/scenarios', {
                        method: 'POST',
                        body: {
                            title: `Imported Local Setup (${new Date().toISOString().slice(0, 10)})`,
                            description: 'Migrated from browser local storage',
                            scenario_json: localAutosave,
                            country_count: localAutosave.selectedCountriesData.length,
                            is_public: false
                        }
                    })
                );
            }
            await Promise.all(tasks);
            localStorage.setItem(`${MIGRATION_DISMISSED_PREFIX}${user.id}`, '1');
            await loadAccountData(true);
            showStatusToast('Local setup and custom contestants synced to Cloud!');
        } catch (err) {
            showToast(`Sync failed: ${err.message}`, 'error');
        } finally {
            isMigrating = false;
            if (btn) btn.disabled = false;
        }
    });

    document.getElementById('accMigrationDismissBtn')?.addEventListener('click', () => {
        const user = getCurrentUser();
        if (user) {
            localStorage.setItem(`${MIGRATION_DISMISSED_PREFIX}${user.id}`, '1');
        }
        const banner = document.getElementById('accMigrationBanner');
        if (banner) banner.style.display = 'none';
    });

    // Profile settings submit
    document.getElementById('accProfileSettingsForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (isSavingProfile) return;
        const fb = document.getElementById('accSettingsFeedback');
        const user = getCurrentUser();
        const bio = (document.getElementById('accSetBio')?.value || '').trim().slice(0, 160);
        const email = (document.getElementById('accSetEmail')?.value || '').trim();
        const usernameWrap = document.getElementById('accSetUsernameWrap');
        const rawUsername = usernameWrap && usernameWrap.style.display !== 'none'
            ? (document.getElementById('accSetUsername')?.value || '').trim()
            : '';

        let nextUsername;
        if (user?.can_change_username && rawUsername && rawUsername !== user.username) {
            if (!/^[a-zA-Z0-9_-]{3,24}$/.test(rawUsername)) {
                if (fb) {
                    fb.className = 'alert alert-danger py-2 px-3 small mb-3';
                    fb.textContent = 'Username must be 3–24 characters using only letters, numbers, underscores, or hyphens.';
                    fb.style.display = 'block';
                }
                return;
            }
            nextUsername = rawUsername;
        }

        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
            if (fb) {
                fb.className = 'alert alert-danger py-2 px-3 small mb-3';
                fb.textContent = 'Please enter a valid email address or leave empty.';
                fb.style.display = 'block';
            }
            return;
        }

        const btn = document.getElementById('accSaveProfileBtn');
        isSavingProfile = true;
        if (btn) btn.disabled = true;
        try {
            await saveProfileUpdates({
                username: nextUsername,
                avatar_flag: settingsSelectedFlag,
                bio,
                email: email || null
            });
            renderProfileTab();
            populateSettingsTab();
            if (fb) {
                fb.className = 'alert alert-success py-2 px-3 small mb-3';
                fb.textContent = nextUsername ? `Profile updated! Your handle is now @${nextUsername}.` : 'Profile updated.';
                fb.style.display = 'block';
            }
        } catch (err) {
            if (fb) {
                fb.className = 'alert alert-danger py-2 px-3 small mb-3';
                fb.textContent = err.message || 'Could not update profile.';
                fb.style.display = 'block';
            }
        } finally {
            isSavingProfile = false;
            if (btn) btn.disabled = false;
        }
    });

    document.getElementById('accAutoSaveHistoryToggle')?.addEventListener('change', (e) => {
        setAutoSaveHistoryPref(e.target.checked);
    });

    const handleLogout = async (allDevices) => {
        if (isLoggingOut) return;
        if (allDevices) {
            const ok = await showConfirm({
                title: 'Log Out All Devices',
                message: 'Sign out from all active devices and browsers? You will need to sign in again everywhere.',
                confirmText: 'Log Out All',
                danger: true
            });
            if (!ok) return;
        }
        const b1 = document.getElementById('accLogoutBtn');
        const b2 = document.getElementById('accLogoutAllBtn');
        isLoggingOut = true;
        if (b1) b1.disabled = true;
        if (b2) b2.disabled = true;
        try {
            await logoutAccount(allDevices);
            hideModalById('accountModal');
        } finally {
            isLoggingOut = false;
            if (b1) b1.disabled = false;
            if (b2) b2.disabled = false;
        }
    };

    document.getElementById('accLogoutBtn')?.addEventListener('click', () => handleLogout(false));
    document.getElementById('accLogoutAllBtn')?.addEventListener('click', () => handleLogout(true));
}

export function initAccountUI(options = {}) {
    uiConfig = { ...uiConfig, ...options };
    if (uiInitialized) return;
    uiInitialized = true;

    injectAccountModals();
    bindModalEvents();
    updateHeaderButton();
    updateAllSaveHistoryButtons();

    // Surface any OAuth welcome/error toast fired during boot or later
    const initialToast = consumePendingAuthToast();
    if (initialToast) {
        showGlobalToast(initialToast.message, initialToast.variant);
    }
    window.addEventListener('auth:toast', (e) => {
        const { message, variant } = e.detail || {};
        if (message) showGlobalToast(message, variant || 'success');
    });

    window.addEventListener('auth:changed', async (e) => {
        const { user, reason } = e.detail || {};
        updateHeaderButton();
        updateAllSaveHistoryButtons();

        if (!user) {
            cloudLoadedForUserId = null;
            cloudScenariosCache = [];
            cloudCustomCountriesCache = [];
            historyCache = [];
            historyStatsCache = { total_sims: 0, top_winners: [], most_last_places: [] };
            fanContestsCache = [];
            scenariosLoadError = '';
            historyLoadError = '';
            fanContestsLoadError = '';
            const accModal = document.getElementById('accountModal');
            if (accModal && (accModal.classList.contains('show') || accModal.style.display === 'block')) {
                hideModalById('accountModal');
            }
            if (reason === 'expired') {
                showGlobalToast('Your session expired. Please sign in again.', 'danger');
            }
            return;
        }

        if (reason === 'login' || reason === 'register' || reason === 'refresh' || reason === 'storage-sync') {
            await ready;
            await pullCloudCustomContestants();
            if (reason === 'login' || reason === 'register') {
                await loadAccountData(true);
            }
        }
    });

    // Apply pending scenario passed from fan-contest.html Account modal
    if (uiConfig.page === 'simulator') {
        ready.then(async (ok) => {
            if (!ok) return;
            hydrateLocalCustomContestants();

            try {
                const pendingRaw = sessionStorage.getItem(PENDING_CLOUD_SCENARIO_KEY);
                if (pendingRaw) {
                    sessionStorage.removeItem(PENDING_CLOUD_SCENARIO_KEY);
                    const pendingScenario = JSON.parse(pendingRaw);
                    if (pendingScenario && typeof uiConfig.onApplyScenario === 'function') {
                        uiConfig.onShowSimulator?.();
                        uiConfig.onApplyScenario(pendingScenario);
                    }
                }
            } catch {
                // Ignore invalid pending scenario
            }

            await authReady;
            if (isAuthenticated()) {
                await pullCloudCustomContestants();
            }
        });
    }

    window.ESC = Object.assign(window.ESC || {}, {
        accountUI: {
            openAuthModal,
            openAccountModal,
            saveCurrentFinalToHistory,
            notifyCustomContestantsChanged
        }
    });
}
