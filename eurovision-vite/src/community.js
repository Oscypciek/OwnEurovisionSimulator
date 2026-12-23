import { state, utils, ready } from './state.js';
import { apiFetch, isAuthenticated } from './auth.js';
import { fetchAggregatedStats } from './leaderboard.js';
import { showPrompt } from './ui-dialogs.js';
import {
    openAuthModal,
    openAccountModal,
    showGlobalToast,
    openHistoryDetailModal
} from './account-ui.js';

const PAGE_SIZE = 24;

let communityConfig = {
    onApplyScenario: null,
    onEnterSimulator: null,
    onShowModeChooser: null
};

let customThemeApplier = null;
let customThemePreviewer = null;
let communityInitialized = false;
let currentTab = 'trending'; // 'trending' | 'following' | 'newest' | 'leaderboard'
let currentFilter = 'all';   // 'all' | 'scenario' | 'history' | 'themes'
let currentHofView = 'countries'; // 'countries' | 'creators'
let currentCountryMetric = 'wins'; // 'wins' | 'most12s' | 'highestTeleScore' | 'highestJuryScore' | 'lastPlace'
let currentCreatorSort = 'composite'; // 'composite' | 'likes' | 'followers' | 'clones'
let currentOffset = 0;
let currentHasMore = false;
let currentItems = [];
let isLoadingMore = false;
let feedRequestSeq = 0;
let feedAbortController = null;
let hofRequestSeq = 0;
let hofAbortController = null;
let cachedCountryStats = null;
let profileRequestSeq = 0;
let feedLoadedOnce = false;
let activeProfileData = null;

export function registerThemeApplier(fn) {
    customThemeApplier = typeof fn === 'function' ? fn : null;
}

export function registerThemePreviewer(fn) {
    customThemePreviewer = typeof fn === 'function' ? fn : null;
}

function defaultApplyTheme(themeJson) {
    if (!themeJson || typeof themeJson !== 'object') return;
    const root = document.documentElement;
    if (themeJson.baseMode === 'light') {
        document.body.classList.remove('dark-mode');
        localStorage.setItem('darkMode', 'disabled');
    } else if (themeJson.baseMode === 'dark') {
        document.body.classList.add('dark-mode');
        localStorage.setItem('darkMode', 'enabled');
    }
    const tokens = themeJson.tokens || {};
    for (const [k, v] of Object.entries(tokens)) {
        if (k.startsWith('--') && typeof v === 'string') {
            root.style.setProperty(k, v);
        }
    }
}

function applyInstalledTheme(themeData, authorUsername) {
    const themeJson = themeData?.theme_json;
    if (!themeJson) return;
    if (customThemeApplier) {
        customThemeApplier(themeJson, themeData);
    } else {
        defaultApplyTheme(themeJson);
    }
    window.dispatchEvent(new CustomEvent('community:apply-theme', {
        detail: { theme: themeData, themeJson }
    }));
    const byLine = authorUsername ? ` by @${authorUsername}` : '';
    showGlobalToast(`Applied theme "${themeData.name || 'Custom Theme'}"${byLine}`, 'success');
}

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

function formatRelativeTime(ts) {
    if (!ts) return '';
    const diffMs = Date.now() - Number(ts);
    const diffMin = Math.max(0, Math.floor(diffMs / 60000));
    if (diffMin < 1) return 'just now';
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDays = Math.floor(diffHr / 24);
    if (diffDays < 30) return `${diffDays}d ago`;
    try {
        return new Date(Number(ts)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    } catch {
        return '';
    }
}

function formatJoinDate(ts) {
    if (!ts) return '';
    try {
        return new Date(Number(ts)).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
    } catch {
        return '';
    }
}

async function copyShareUrl(url, label) {
    try {
        await navigator.clipboard.writeText(url);
        showGlobalToast(`${label} copied to clipboard!`, 'success');
    } catch {
        await showPrompt({
            title: `Copy ${label}`,
            message: 'Copy the shareable URL below.',
            defaultValue: url,
            readOnly: true,
            confirmText: 'Done'
        });
    }
}

function buildShareUrl(paramKey, value) {
    const u = new URL(window.location.href);
    u.hash = '';
    u.search = '';
    u.searchParams.set(paramKey, value);
    return u.toString();
}

// =============================================================================
// View Switching (Preserves Classic Simulator DOM & State 100%)
// =============================================================================

export function isCommunityViewOpen() {
    return document.body.classList.contains('community-view');
}

function syncCommunityHeaderState() {
    const btn = document.getElementById('toggleCommunityBtn');
    if (!btn) return;
    const active = isCommunityViewOpen();
    btn.classList.toggle('btn-primary', active);
    btn.classList.toggle('btn-outline-secondary', !active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
}

export function openCommunityView({ tab, filter, hofView, forceRefresh = false } = {}) {
    if (tab && ['trending', 'following', 'newest', 'leaderboard'].includes(tab)) {
        currentTab = tab;
    }
    if (filter && ['all', 'scenario', 'history', 'themes'].includes(filter)) {
        currentFilter = filter;
    }
    if (hofView && ['countries', 'creators'].includes(hofView)) {
        currentHofView = hofView;
    }

    document.body.classList.remove('mode-choosing');
    const chooser = document.getElementById('modeChooser');
    if (chooser) chooser.style.display = 'none';

    document.body.classList.add('community-view');
    const hub = document.getElementById('communityHubView');
    if (hub) hub.style.display = 'block';

    syncCommunityHeaderState();
    syncCommunityControlsUI();

    if (currentTab === 'leaderboard') {
        loadHallOfFame({ forceRefresh });
    } else if (!feedLoadedOnce || forceRefresh || tab || filter) {
        loadCommunityFeed({ reset: true });
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

export function closeCommunityView() {
    document.body.classList.remove('community-view');
    const hub = document.getElementById('communityHubView');
    if (hub) hub.style.display = 'none';
    syncCommunityHeaderState();
}

// =============================================================================
// Shared Card Builders (Community Hub + Public Profile Modal)
// =============================================================================

function createCreatorButton(author) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'comm-creator-btn';
    const flagCode = utils.sanitizeCssIdent(author?.avatar_flag || 'eu') || 'eu';
    const username = author?.username || 'Unknown';
    btn.innerHTML = `<span class="flag-icon flag-icon-${flagCode}" aria-hidden="true"></span><span>@${utils.escapeHtml(username)}</span>`;
    btn.title = `View @${username}'s public profile`;
    btn.addEventListener('click', () => openPublicProfile(username));
    return btn;
}

function createLikeButton({ targetType, targetId, likesCount, likedByMe, onUpdated }) {
    let liked = Boolean(likedByMe);
    let count = Number(likesCount || 0);
    let inFlight = false;

    const btn = document.createElement('button');
    btn.type = 'button';

    const renderBtn = () => {
        btn.className = `btn btn-sm comm-like-btn${liked ? ' is-liked' : ''}`;
        btn.setAttribute('aria-pressed', liked ? 'true' : 'false');
        btn.innerHTML = `<i class="bi ${liked ? 'bi-heart-fill' : 'bi-heart'}" aria-hidden="true"></i><span class="tabular-nums">${count}</span>`;
    };
    renderBtn();

    btn.addEventListener('click', async () => {
        if (inFlight || btn.disabled) return;
        if (!isAuthenticated()) {
            openAuthModal('login');
            return;
        }
        inFlight = true;
        btn.disabled = true;
        const prevLiked = liked;
        const prevCount = count;
        // Optimistic update
        liked = !liked;
        count = Math.max(0, count + (liked ? 1 : -1));
        renderBtn();

        try {
            const res = await apiFetch('/api/community/like', {
                method: 'POST',
                body: { target_type: targetType, target_id: targetId }
            });
            liked = Boolean(res.liked);
            count = Number(res.likes_count ?? count);
            renderBtn();
            onUpdated?.({ liked, likes_count: count });
        } catch (err) {
            liked = prevLiked;
            count = prevCount;
            renderBtn();
            showGlobalToast(err.message || 'Could not update like.', 'danger');
        } finally {
            inFlight = false;
            btn.disabled = false;
        }
    });

    return btn;
}

async function handleCloneAndPlayScenario(scenarioId, authorUsername, onCloned) {
    try {
        const data = await apiFetch(`/api/community/scenarios/${encodeURIComponent(scenarioId)}/clone`, {
            method: 'POST'
        });
        if (!data?.scenario_json) {
            throw new Error('Scenario payload is empty.');
        }
        onCloned?.(Number(data.clones_count || 0));
        hideModalById('publicProfileModal');
        closeCommunityView();
        communityConfig.onEnterSimulator?.();
        communityConfig.onApplyScenario?.(data.scenario_json);
        const byText = authorUsername ? ` by @${authorUsername}` : '';
        showGlobalToast(`Loaded scenario${byText}`, 'success');
    } catch (err) {
        showGlobalToast(err.message || 'Could not clone scenario.', 'danger');
    }
}

async function handleInspectPublicHistory(historyId) {
    try {
        const data = await apiFetch(`/api/community/history/${encodeURIComponent(historyId)}`);
        if (!data?.entry) {
            throw new Error('Could not load simulation results.');
        }
        openHistoryDetailModal(data.entry);
    } catch (err) {
        showGlobalToast(err.message || 'Could not load simulation results.', 'danger');
    }
}

async function handleInstallCommunityTheme(themeId, authorUsername, onInstalled) {
    try {
        const data = await apiFetch(`/api/themes/${encodeURIComponent(themeId)}/install`, {
            method: 'POST'
        });
        onInstalled?.(Number(data.installs_count || 0));
        applyInstalledTheme(data, authorUsername);
    } catch (err) {
        showGlobalToast(err.message || 'Could not apply theme.', 'danger');
    }
}

function buildThemeSwatchStrip(themeJson) {
    const strip = document.createElement('div');
    strip.className = 'comm-theme-swatches';
    let colors = Array.isArray(themeJson?.previewColors) ? themeJson.previewColors : [];
    if (colors.length === 0 && themeJson?.tokens) {
        const keys = ['--bg-canvas', '--bg-surface', '--accent', '--gold', '--text-primary'];
        colors = keys.map(k => themeJson.tokens[k]).filter(Boolean);
    }
    colors.slice(0, 5).forEach(color => {
        const dot = document.createElement('span');
        dot.className = 'comm-theme-swatch';
        dot.style.backgroundColor = color;
        dot.title = color;
        strip.appendChild(dot);
    });
    return strip;
}

function buildScenarioCard(item, { showCreator = true } = {}) {
    const card = document.createElement('article');
    card.className = 'comm-card';

    const header = document.createElement('div');
    header.className = 'comm-card-header';
    if (showCreator && item.author) {
        header.appendChild(createCreatorButton(item.author));
    } else {
        const badge = document.createElement('span');
        badge.className = 'badge bg-primary';
        badge.textContent = 'Scenario';
        header.appendChild(badge);
    }
    const timeEl = document.createElement('span');
    timeEl.className = 'comm-card-time';
    timeEl.textContent = formatRelativeTime(item.created_at);
    header.appendChild(timeEl);

    const body = document.createElement('div');
    body.className = 'comm-card-body';

    const titleRow = document.createElement('div');
    titleRow.className = 'd-flex align-items-start justify-content-between gap-2 mb-1';
    const title = document.createElement('h3');
    title.className = 'comm-card-title';
    title.textContent = item.title;
    const typePill = document.createElement('span');
    typePill.className = 'comm-type-pill comm-type-pill--scenario';
    typePill.textContent = 'Scenario';
    titleRow.append(title, typePill);
    body.appendChild(titleRow);

    if (item.description) {
        const desc = document.createElement('p');
        desc.className = 'comm-card-desc';
        desc.textContent = item.description;
        body.appendChild(desc);
    }

    const metaRow = document.createElement('div');
    metaRow.className = 'd-flex flex-wrap align-items-center gap-2 mt-2';
    const cntBadge = document.createElement('span');
    cntBadge.className = 'badge bg-secondary tabular-nums';
    cntBadge.textContent = `${item.country_count || 0} countries`;

    const clonesBadge = document.createElement('span');
    clonesBadge.className = 'small text-muted tabular-nums';
    clonesBadge.textContent = `${item.clones_count || 0} clones`;

    metaRow.append(cntBadge, clonesBadge);
    body.appendChild(metaRow);

    const footer = document.createElement('div');
    footer.className = 'comm-card-footer';

    const leftActions = document.createElement('div');
    leftActions.className = 'd-flex align-items-center gap-1';

    leftActions.appendChild(createLikeButton({
        targetType: 'scenario',
        targetId: item.id,
        likesCount: item.likes_count,
        likedByMe: item.liked_by_me,
        onUpdated: ({ liked, likes_count }) => {
            item.liked_by_me = liked;
            item.likes_count = likes_count;
        }
    }));

    const shareBtn = document.createElement('button');
    shareBtn.type = 'button';
    shareBtn.className = 'btn btn-sm btn-outline-secondary';
    shareBtn.title = 'Copy shareable scenario link';
    shareBtn.setAttribute('aria-label', 'Copy shareable scenario link');
    shareBtn.innerHTML = '<i class="bi bi-link-45deg" aria-hidden="true"></i>';
    shareBtn.addEventListener('click', () => copyShareUrl(buildShareUrl('scenario', item.id), 'Scenario link'));
    leftActions.appendChild(shareBtn);

    const cloneBtn = document.createElement('button');
    cloneBtn.type = 'button';
    cloneBtn.className = 'btn btn-sm btn-primary';
    cloneBtn.innerHTML = '<i class="bi bi-play-fill" aria-hidden="true"></i>Clone &amp; Play';
    cloneBtn.addEventListener('click', async () => {
        cloneBtn.disabled = true;
        await handleCloneAndPlayScenario(item.id, item.author?.username || activeProfileData?.user?.username, (nextClones) => {
            item.clones_count = nextClones;
            clonesBadge.textContent = `${nextClones} clones`;
        });
        cloneBtn.disabled = false;
    });

    footer.append(leftActions, cloneBtn);
    card.append(header, body, footer);
    return card;
}

function buildHistoryCard(item, { showCreator = true } = {}) {
    const card = document.createElement('article');
    card.className = 'comm-card';

    const header = document.createElement('div');
    header.className = 'comm-card-header';
    if (showCreator && item.author) {
        header.appendChild(createCreatorButton(item.author));
    } else {
        const badge = document.createElement('span');
        badge.className = 'badge bg-warning text-dark';
        badge.textContent = 'Results';
        header.appendChild(badge);
    }
    const timeEl = document.createElement('span');
    timeEl.className = 'comm-card-time';
    timeEl.textContent = formatRelativeTime(item.created_at);
    header.appendChild(timeEl);

    const body = document.createElement('div');
    body.className = 'comm-card-body';

    const titleRow = document.createElement('div');
    titleRow.className = 'd-flex align-items-start justify-content-between gap-2 mb-2';
    const title = document.createElement('h3');
    title.className = 'comm-card-title';
    title.textContent = item.title;
    const typePill = document.createElement('span');
    typePill.className = 'comm-type-pill comm-type-pill--history';
    typePill.textContent = 'Results';
    titleRow.append(title, typePill);
    body.appendChild(titleRow);

    const podium = document.createElement('div');
    podium.className = 'd-flex flex-wrap gap-1 mb-2';

    const winFlag = utils.sanitizeCssIdent(item.winner_flag || utils.getCountryCode(item.winner_country)) || 'unknown';
    const p1 = document.createElement('span');
    p1.className = 'account-podium-pill account-podium-pill--gold';
    p1.innerHTML = `1st <span class="flag-icon flag-icon-${winFlag}" aria-hidden="true"></span> ${utils.escapeHtml(item.winner_country)}`;
    podium.appendChild(p1);

    if (item.runner_up) {
        const p2 = document.createElement('span');
        p2.className = 'account-podium-pill';
        p2.append(document.createTextNode('2nd '), utils.makeFlagSpan(item.runner_up), document.createTextNode(' ' + item.runner_up));
        podium.appendChild(p2);
    }
    if (item.third_place) {
        const p3 = document.createElement('span');
        p3.className = 'account-podium-pill';
        p3.append(document.createTextNode('3rd '), utils.makeFlagSpan(item.third_place), document.createTextNode(' ' + item.third_place));
        podium.appendChild(p3);
    }
    body.appendChild(podium);

    const metaRow = document.createElement('div');
    metaRow.className = 'd-flex flex-wrap align-items-center gap-2';
    const cntBadge = document.createElement('span');
    cntBadge.className = 'badge bg-secondary tabular-nums';
    cntBadge.textContent = `${item.country_count || 0} countries`;
    metaRow.appendChild(cntBadge);
    if (item.last_place) {
        const lastEl = document.createElement('span');
        lastEl.className = 'small text-muted';
        lastEl.textContent = `Last: ${item.last_place}`;
        metaRow.appendChild(lastEl);
    }
    body.appendChild(metaRow);

    const footer = document.createElement('div');
    footer.className = 'comm-card-footer';

    footer.appendChild(createLikeButton({
        targetType: 'history',
        targetId: item.id,
        likesCount: item.likes_count,
        likedByMe: item.liked_by_me,
        onUpdated: ({ liked, likes_count }) => {
            item.liked_by_me = liked;
            item.likes_count = likes_count;
        }
    }));

    const inspectBtn = document.createElement('button');
    inspectBtn.type = 'button';
    inspectBtn.className = 'btn btn-sm btn-outline-primary';
    inspectBtn.innerHTML = '<i class="bi bi-table" aria-hidden="true"></i>Inspect Results';
    inspectBtn.addEventListener('click', async () => {
        inspectBtn.disabled = true;
        await handleInspectPublicHistory(item.id);
        inspectBtn.disabled = false;
    });
    footer.appendChild(inspectBtn);

    card.append(header, body, footer);
    return card;
}

function buildThemeCard(item, { showCreator = true } = {}) {
    const card = document.createElement('article');
    card.className = 'comm-card';

    const header = document.createElement('div');
    header.className = 'comm-card-header';
    if (showCreator && item.author) {
        header.appendChild(createCreatorButton(item.author));
    } else {
        const badge = document.createElement('span');
        badge.className = 'badge bg-info text-dark';
        badge.textContent = 'Theme';
        header.appendChild(badge);
    }
    const timeEl = document.createElement('span');
    timeEl.className = 'comm-card-time';
    timeEl.textContent = formatRelativeTime(item.created_at);
    header.appendChild(timeEl);

    const body = document.createElement('div');
    body.className = 'comm-card-body';

    const titleRow = document.createElement('div');
    titleRow.className = 'd-flex align-items-start justify-content-between gap-2 mb-1';
    const title = document.createElement('h3');
    title.className = 'comm-card-title';
    title.textContent = item.name || 'Custom Theme';
    const typePill = document.createElement('span');
    typePill.className = 'comm-type-pill comm-type-pill--theme';
    typePill.textContent = 'Theme';
    titleRow.append(title, typePill);
    body.appendChild(titleRow);

    if (item.description) {
        const desc = document.createElement('p');
        desc.className = 'comm-card-desc';
        desc.textContent = item.description;
        body.appendChild(desc);
    }

    body.appendChild(buildThemeSwatchStrip(item.theme_json));

    const metaRow = document.createElement('div');
    metaRow.className = 'd-flex flex-wrap align-items-center gap-2 mt-2';
    const modeBadge = document.createElement('span');
    modeBadge.className = 'badge bg-secondary';
    modeBadge.textContent = item.theme_json?.baseMode === 'light' ? 'Light Base' : 'Dark Base';

    metaRow.appendChild(modeBadge);

    if (item.theme_json?.background?.image) {
        const bgBadge = document.createElement('span');
        bgBadge.className = 'badge bg-info text-dark';
        bgBadge.innerHTML = '<i class="bi bi-image me-1" aria-hidden="true"></i>Custom BG';
        metaRow.appendChild(bgBadge);
    }

    const installsBadge = document.createElement('span');
    installsBadge.className = 'small text-muted tabular-nums';
    installsBadge.textContent = `${item.installs_count || 0} installs`;

    metaRow.appendChild(installsBadge);
    body.appendChild(metaRow);

    const footer = document.createElement('div');
    footer.className = 'comm-card-footer';

    const leftActions = document.createElement('div');
    leftActions.className = 'd-flex align-items-center gap-1';

    leftActions.appendChild(createLikeButton({
        targetType: 'theme',
        targetId: item.id,
        likesCount: item.likes_count,
        likedByMe: item.liked_by_me,
        onUpdated: ({ liked, likes_count }) => {
            item.liked_by_me = liked;
            item.likes_count = likes_count;
        }
    }));

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-sm btn-outline-secondary';
    copyBtn.title = 'Copy Theme JSON';
    copyBtn.setAttribute('aria-label', 'Copy Theme JSON');
    copyBtn.innerHTML = '<i class="bi bi-clipboard" aria-hidden="true"></i>';
    copyBtn.addEventListener('click', async () => {
        const jsonText = JSON.stringify(item.theme_json || {}, null, 2);
        try {
            await navigator.clipboard.writeText(jsonText);
            showGlobalToast('Theme JSON copied to clipboard!', 'success');
        } catch {
            await showPrompt({
                title: 'Copy Theme JSON',
                message: 'Copy this theme JSON payload.',
                defaultValue: jsonText,
                multiline: true,
                readOnly: true,
                confirmText: 'Done'
            });
        }
    });
    leftActions.appendChild(copyBtn);

    const rightActions = document.createElement('div');
    rightActions.className = 'd-flex align-items-center gap-1';

    const previewBtn = document.createElement('button');
    previewBtn.type = 'button';
    previewBtn.className = 'btn btn-sm btn-outline-secondary';
    previewBtn.innerHTML = '<i class="bi bi-eye" aria-hidden="true"></i>Preview';
    previewBtn.addEventListener('click', () => {
        const authorName = item.author?.username || activeProfileData?.user?.username || '';
        if (customThemePreviewer) {
            customThemePreviewer(item, authorName);
        } else {
            defaultApplyTheme(item.theme_json);
        }
    });

    const applyBtn = document.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'btn btn-sm btn-primary';
    applyBtn.innerHTML = '<i class="bi bi-palette" aria-hidden="true"></i>Apply';
    applyBtn.addEventListener('click', async () => {
        applyBtn.disabled = true;
        await handleInstallCommunityTheme(item.id, item.author?.username || activeProfileData?.user?.username, (nextInstalls) => {
            item.installs_count = nextInstalls;
            installsBadge.textContent = `${nextInstalls} installs`;
        });
        applyBtn.disabled = false;
    });

    rightActions.append(previewBtn, applyBtn);
    footer.append(leftActions, rightActions);

    card.append(header, body, footer);
    return card;
}

// =============================================================================
// Community Feed Loading & Rendering
// =============================================================================

function syncCommunityControlsUI() {
    const isLeaderboard = currentTab === 'leaderboard';

    document.querySelectorAll('#commFeedTabs [data-comm-tab]').forEach(btn => {
        const active = btn.dataset.commTab === currentTab;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    document.querySelectorAll('#commFilterPills [data-comm-filter]').forEach(btn => {
        const active = btn.dataset.commFilter === currentFilter;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    document.querySelectorAll('#commHofTogglePills [data-hof-view]').forEach(btn => {
        const active = btn.dataset.hofView === currentHofView;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    const filterPills = document.getElementById('commFilterPills');
    const hofPills = document.getElementById('commHofTogglePills');
    const feedGrid = document.getElementById('commFeedGrid');
    const hofWrap = document.getElementById('commLeaderboardView');
    const loadMoreWrap = document.getElementById('commLoadMoreWrap');

    if (filterPills) filterPills.style.display = isLeaderboard ? 'none' : '';
    if (hofPills) hofPills.style.display = isLeaderboard ? '' : 'none';
    if (feedGrid) feedGrid.style.display = isLeaderboard ? 'none' : '';
    if (hofWrap) hofWrap.style.display = isLeaderboard ? '' : 'none';
    if (loadMoreWrap && isLeaderboard) loadMoreWrap.style.display = 'none';
}

function renderEmptyFeedState(titleText, bodyText, actionBtn = null) {
    const grid = document.getElementById('commFeedGrid');
    const loadMoreWrap = document.getElementById('commLoadMoreWrap');
    if (loadMoreWrap) loadMoreWrap.style.display = 'none';
    if (!grid) return;

    grid.innerHTML = '';
    const box = document.createElement('div');
    box.className = 'comm-empty-state';
    const h = document.createElement('h3');
    h.className = 'h6 fw-bold mb-1';
    h.textContent = titleText;
    const p = document.createElement('p');
    p.className = 'small text-muted mb-0';
    p.textContent = bodyText;
    box.append(h, p);
    if (actionBtn) {
        actionBtn.classList.add('mt-3');
        box.appendChild(actionBtn);
    }
    grid.appendChild(box);
}

function renderCommunityItems(append = false) {
    const grid = document.getElementById('commFeedGrid');
    const loadMoreWrap = document.getElementById('commLoadMoreWrap');
    if (!grid) return;

    if (!append) grid.innerHTML = '';

    if (currentItems.length === 0) {
        if (currentTab === 'following') {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn btn-primary btn-sm';
            btn.textContent = 'Explore Trending Creators';
            btn.addEventListener('click', () => {
                currentTab = 'trending';
                syncCommunityControlsUI();
                loadCommunityFeed({ reset: true });
            });
            renderEmptyFeedState(
                'Your Following feed is quiet',
                'Follow creators from Trending or Newest to see their public scenarios, results, and themes here.',
                btn
            );
        } else {
            const labelMap = {
                all: 'public contests or saved results',
                scenario: 'public scenarios',
                history: 'public simulation results',
                themes: 'published community themes'
            };
            renderEmptyFeedState(
                `No ${labelMap[currentFilter] || 'posts'} yet`,
                'Be the first to publish one from your Account drawer!'
            );
        }
        return;
    }

    const startIdx = append ? Math.max(0, currentItems.length - PAGE_SIZE) : 0;
    const frag = document.createDocumentFragment();
    for (let i = startIdx; i < currentItems.length; i++) {
        const item = currentItems[i];
        if (currentFilter === 'themes' || item.item_type === 'theme') {
            frag.appendChild(buildThemeCard(item));
        } else if (item.item_type === 'history') {
            frag.appendChild(buildHistoryCard(item));
        } else {
            frag.appendChild(buildScenarioCard(item));
        }
    }
    grid.appendChild(frag);

    if (loadMoreWrap) {
        loadMoreWrap.style.display = currentHasMore ? 'flex' : 'none';
    }
}

export async function loadCommunityFeed({ reset = true, _retriedAnon = false } = {}) {
    if (currentTab === 'leaderboard') {
        await loadHallOfFame({ forceRefresh: reset });
        return;
    }
    if (!reset && isLoadingMore) return;

    const grid = document.getElementById('commFeedGrid');
    const loadMoreWrap = document.getElementById('commLoadMoreWrap');
    const loadMoreBtn = document.getElementById('commLoadMoreBtn');

    const reqId = reset ? ++feedRequestSeq : feedRequestSeq;
    const reqTab = currentTab;
    const reqFilter = currentFilter;

    if (reset && feedAbortController) {
        try { feedAbortController.abort(); } catch {}
        feedAbortController = null;
    }

    if (reqTab === 'following' && !isAuthenticated()) {
        currentItems = [];
        currentHasMore = false;
        const signInBtn = document.createElement('button');
        signInBtn.type = 'button';
        signInBtn.className = 'btn btn-primary btn-sm';
        signInBtn.innerHTML = '<i class="bi bi-person-circle" aria-hidden="true"></i>Sign In to See Following';
        signInBtn.addEventListener('click', () => openAuthModal('login'));
        renderEmptyFeedState(
            'Sign in to view your Following feed',
            'Follow Eurovision creators to keep up with their latest public scenarios, simulation results, and themes.',
            signInBtn
        );
        return;
    }

    if (reset) {
        currentOffset = 0;
        currentItems = [];
        currentHasMore = false;
        isLoadingMore = false;
        if (grid) {
            grid.innerHTML = '<div class="comm-empty-state"><div class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></div><span class="small text-muted">Loading community feed…</span></div>';
        }
        if (loadMoreWrap) loadMoreWrap.style.display = 'none';
    } else {
        isLoadingMore = true;
        if (loadMoreBtn) loadMoreBtn.disabled = true;
    }

    const controller = new AbortController();
    if (reset) feedAbortController = controller;

    try {
        let fetched = [];
        let hasMore = false;

        if (reqFilter === 'themes') {
            const sort = reqTab === 'trending' ? 'popular' : reqTab;
            const data = await apiFetch(
                `/api/themes/community?sort=${encodeURIComponent(sort)}&limit=${PAGE_SIZE}&offset=${currentOffset}`,
                { signal: controller.signal }
            );
            fetched = (Array.isArray(data?.themes) ? data.themes : []).map(t => ({ ...t, item_type: 'theme' }));
            hasMore = Boolean(data?.has_more);
        } else {
            const data = await apiFetch(
                `/api/community/feed?tab=${encodeURIComponent(reqTab)}&type=${encodeURIComponent(reqFilter)}&limit=${PAGE_SIZE}&offset=${currentOffset}`,
                { signal: controller.signal }
            );
            fetched = Array.isArray(data?.items) ? data.items : [];
            hasMore = Boolean(data?.has_more);
        }

        if (reqId !== feedRequestSeq) return;

        feedLoadedOnce = true;
        currentOffset += fetched.length;
        currentHasMore = hasMore;

        if (reset) {
            currentItems = fetched;
            renderCommunityItems(false);
        } else {
            const prevLen = currentItems.length;
            currentItems = currentItems.concat(fetched);
            if (grid) {
                const frag = document.createDocumentFragment();
                for (let i = prevLen; i < currentItems.length; i++) {
                    const item = currentItems[i];
                    if (reqFilter === 'themes' || item.item_type === 'theme') {
                        frag.appendChild(buildThemeCard(item));
                    } else if (item.item_type === 'history') {
                        frag.appendChild(buildHistoryCard(item));
                    } else {
                        frag.appendChild(buildScenarioCard(item));
                    }
                }
                grid.appendChild(frag);
            }
            if (loadMoreWrap) {
                loadMoreWrap.style.display = currentHasMore ? 'flex' : 'none';
            }
        }
    } catch (err) {
        if (err?.name === 'AbortError' || reqId !== feedRequestSeq) return;

        // If a stale token triggered 401, apiFetch already cleared the session
        if (err?.status === 401 && !_retriedAnon) {
            isLoadingMore = false;
            if (loadMoreBtn) loadMoreBtn.disabled = false;
            if (reqTab === 'following') {
                loadCommunityFeed({ reset: true, _retriedAnon: true });
                return;
            }
            loadCommunityFeed({ reset, _retriedAnon: true });
            return;
        }

        if (reset) {
            const retryBtn = document.createElement('button');
            retryBtn.type = 'button';
            retryBtn.className = 'btn btn-outline-secondary btn-sm';
            retryBtn.textContent = 'Retry';
            retryBtn.addEventListener('click', () => loadCommunityFeed({ reset: true }));
            renderEmptyFeedState('Could not load Community Hub', err.message || 'Please check your connection and try again.', retryBtn);
        } else {
            showGlobalToast(err.message || 'Could not load more items.', 'danger');
        }
    } finally {
        if (feedAbortController === controller) {
            feedAbortController = null;
        }
        if (!reset) {
            isLoadingMore = false;
            if (loadMoreBtn) loadMoreBtn.disabled = false;
        }
    }
}

// =============================================================================
// Hall of Fame / Leaderboard Tab (Global Countries + Top Creators)
// =============================================================================

const COUNTRY_METRICS = [
    { key: 'wins', label: 'Most Wins', colHeader: 'Wins', rateHeader: 'Win Rate' },
    { key: 'most12s', label: 'Most 12-Point Awards', colHeader: 'Top 12s', rateHeader: 'Share' },
    { key: 'highestTeleScore', label: 'Top Televote', colHeader: 'Tele Wins', rateHeader: 'Share' },
    { key: 'highestJuryScore', label: 'Top Jury', colHeader: 'Jury Wins', rateHeader: 'Share' },
    { key: 'lastPlace', label: 'Most Last Places', colHeader: 'Last Places', rateHeader: 'Share' }
];

function renderGlobalCountriesPanel(container, stats) {
    if (!container) return;
    container.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'card settings-card comm-hof-card';

    const header = document.createElement('div');
    header.className = 'd-flex flex-wrap justify-content-between align-items-center gap-2 mb-3';

    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.className = 'h5 fw-bold m-0';
    h3.innerHTML = '<i class="bi bi-trophy-fill me-2" style="color: var(--gold);" aria-hidden="true"></i>Global Country Hall of Fame';
    const sub = document.createElement('div');
    sub.className = 'small text-muted';
    sub.textContent = stats.source === 'local'
        ? 'Showing your local simulation records (offline fallback)'
        : 'Aggregated across all simulations worldwide (Cloudflare Workers + D1)';
    titleWrap.append(h3, sub);

    const simsBadge = document.createElement('span');
    simsBadge.className = 'badge bg-secondary tabular-nums';
    simsBadge.textContent = stats.source === 'local'
        ? `${Number(stats.totalSims || 0).toLocaleString('en-US')} local sims`
        : `${Number(stats.totalSims || 0).toLocaleString('en-US')} global simulations`;

    header.append(titleWrap, simsBadge);
    card.appendChild(header);

    const metricBar = document.createElement('div');
    metricBar.className = 'comm-filter-pills mb-3';
    COUNTRY_METRICS.forEach(m => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `comm-pill-btn${currentCountryMetric === m.key ? ' is-active' : ''}`;
        btn.textContent = m.label;
        btn.addEventListener('click', () => {
            currentCountryMetric = m.key;
            renderGlobalCountriesPanel(container, stats);
        });
        metricBar.appendChild(btn);
    });
    card.appendChild(metricBar);

    const activeMetric = COUNTRY_METRICS.find(m => m.key === currentCountryMetric) || COUNTRY_METRICS[0];
    const sourceMap = activeMetric.key === 'wins'
        ? (stats.winCounts || {})
        : (stats.extended?.[activeMetric.key] || {});
    const totalBase = activeMetric.key === 'wins'
        ? Number(stats.totalSims || 0)
        : Object.values(sourceMap).reduce((sum, n) => sum + Number(n || 0), 0);

    const rows = Object.entries(sourceMap)
        .sort(([, a], [, b]) => Number(b) - Number(a))
        .slice(0, 20)
        .map(([country, cnt]) => ({
            country,
            count: Number(cnt || 0),
            rate: totalBase > 0 ? ((Number(cnt || 0) / totalBase) * 100).toFixed(1) : '0.0'
        }));

    if (rows.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'text-center text-muted py-4 small';
        empty.textContent = 'No records recorded for this category yet — generate a simulation to contribute!';
        card.appendChild(empty);
        container.appendChild(card);
        return;
    }

    const tableWrap = document.createElement('div');
    tableWrap.className = 'table-responsive';
    const table = document.createElement('table');
    table.className = 'table table-striped eurovision-table mb-0';
    table.innerHTML = `<thead><tr><th class="text-center">#</th><th>Country</th><th class="points">${utils.escapeHtml(activeMetric.colHeader)}</th><th class="points">${utils.escapeHtml(activeMetric.rateHeader)}</th></tr></thead><tbody></tbody>`;
    const tbody = table.tBodies[0];

    rows.forEach((row, idx) => {
        const tr = document.createElement('tr');
        const tdRank = document.createElement('td');
        tdRank.className = 'text-center fw-bold tabular-nums';
        tdRank.textContent = String(idx + 1);

        const tdCountry = document.createElement('td');
        tdCountry.append(utils.makeFlagSpan(row.country, 'me-2'), document.createTextNode(row.country));

        const tdCount = document.createElement('td');
        tdCount.className = 'points fw-bold tabular-nums';
        tdCount.textContent = String(row.count);

        const tdRate = document.createElement('td');
        tdRate.className = 'points tabular-nums';
        tdRate.textContent = `${row.rate}%`;

        tr.append(tdRank, tdCountry, tdCount, tdRate);
        tbody.appendChild(tr);
    });

    tableWrap.appendChild(table);
    card.appendChild(tableWrap);
    container.appendChild(card);
}

function renderTopCreatorsPanel(container, creators) {
    if (!container) return;
    container.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'card settings-card comm-hof-card';

    const header = document.createElement('div');
    header.className = 'd-flex flex-wrap justify-content-between align-items-center gap-2 mb-3';

    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.className = 'h5 fw-bold m-0';
    h3.innerHTML = '<i class="bi bi-award-fill me-2" style="color: var(--gold);" aria-hidden="true"></i>Top Community Creators';
    const sub = document.createElement('div');
    sub.className = 'small text-muted';
    sub.textContent = 'Ranked across public scenarios, published themes, saved results, and followers';
    titleWrap.append(h3, sub);

    const sortBar = document.createElement('div');
    sortBar.className = 'comm-filter-pills';
    const sortOptions = [
        ['composite', 'Top Ranked'],
        ['likes', 'Most Likes'],
        ['followers', 'Followers'],
        ['clones', 'Clones & Installs']
    ];
    sortOptions.forEach(([key, label]) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `comm-pill-btn${currentCreatorSort === key ? ' is-active' : ''}`;
        btn.textContent = label;
        btn.addEventListener('click', () => {
            if (currentCreatorSort === key) return;
            currentCreatorSort = key;
            loadHallOfFame({ forceRefresh: true });
        });
        sortBar.appendChild(btn);
    });

    header.append(titleWrap, sortBar);
    card.appendChild(header);

    if (!Array.isArray(creators) || creators.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'text-center text-muted py-4 small';
        empty.textContent = 'No public creators ranked yet — publish a scenario or theme to claim #1!';
        card.appendChild(empty);
        container.appendChild(card);
        return;
    }

    const list = document.createElement('div');
    list.className = 'comm-creators-list';

    creators.forEach((creator, idx) => {
        const rank = Number(creator.rank || idx + 1);
        const row = document.createElement('div');
        row.className = 'comm-creator-rank-row';

        const left = document.createElement('div');
        left.className = 'd-flex align-items-center gap-2 min-w-0';

        const rankBadge = document.createElement('span');
        rankBadge.className = `comm-rank-pill tabular-nums${rank === 1 ? ' is-gold' : rank === 2 ? ' is-silver' : rank === 3 ? ' is-bronze' : ''}`;
        rankBadge.textContent = `#${rank}`;

        const userBtn = createCreatorButton({
            username: creator.username,
            avatar_flag: creator.avatar_flag
        });

        left.append(rankBadge, userBtn);

        const metrics = document.createElement('div');
        metrics.className = 'comm-creator-metrics';

        const makeStat = (iconClass, val, label) => {
            const span = document.createElement('span');
            span.className = 'comm-metric-chip tabular-nums';
            span.title = label;
            span.innerHTML = `<i class="bi ${iconClass}" aria-hidden="true"></i><strong>${val}</strong> <span class="comm-metric-lbl">${label}</span>`;
            return span;
        };

        metrics.append(
            makeStat('bi-heart-fill', Number(creator.total_likes || 0), 'likes'),
            makeStat('bi-download', Number(creator.total_uses || 0), 'uses'),
            makeStat('bi-people-fill', Number(creator.followers_count || 0), 'followers'),
            makeStat('bi-grid-fill', Number(creator.public_items || 0), 'public')
        );

        row.append(left, metrics);
        list.appendChild(row);
    });

    card.appendChild(list);
    container.appendChild(card);
}

export async function loadHallOfFame({ forceRefresh = false } = {}) {
    const container = document.getElementById('commLeaderboardView');
    if (!container) return;

    if (hofAbortController) {
        try { hofAbortController.abort(); } catch {}
    }
    hofAbortController = new AbortController();
    const { signal } = hofAbortController;
    const seq = ++hofRequestSeq;

    container.innerHTML = '<div class="comm-empty-state"><div class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></div><span class="small text-muted">Loading Hall of Fame…</span></div>';

    try {
        if (currentHofView === 'countries') {
            const stats = (!forceRefresh && cachedCountryStats)
                ? cachedCountryStats
                : await fetchAggregatedStats(forceRefresh, { signal, fallbackToLocal: true });
            if (seq !== hofRequestSeq) return;
            cachedCountryStats = stats;
            renderGlobalCountriesPanel(container, stats);
        } else {
            const data = await apiFetch(
                `/api/community/leaderboard?sort=${encodeURIComponent(currentCreatorSort)}`,
                { signal, skipAuth: true }
            );
            if (seq !== hofRequestSeq) return;
            renderTopCreatorsPanel(container, data?.creators || []);
        }
    } catch (err) {
        if (err?.name === 'AbortError' || seq !== hofRequestSeq) return;
        container.innerHTML = '';
        const box = document.createElement('div');
        box.className = 'comm-empty-state';
        const h = document.createElement('h3');
        h.className = 'h6 fw-bold mb-1';
        h.textContent = 'Could not load Hall of Fame';
        const p = document.createElement('p');
        p.className = 'small text-muted mb-3';
        p.textContent = err.message || 'Please try again shortly.';
        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'btn btn-outline-secondary btn-sm';
        retryBtn.textContent = 'Retry';
        retryBtn.addEventListener('click', () => loadHallOfFame({ forceRefresh: true }));
        box.append(h, p, retryBtn);
        container.appendChild(box);
    }
}

// =============================================================================
// Public User Profile Modal
// =============================================================================

function injectPublicProfileModal() {
    if (document.getElementById('publicProfileModal')) return;
    const html = `
    <div class="modal fade" id="publicProfileModal" tabindex="-1" aria-labelledby="pubProfileUsername" aria-hidden="true">
        <div class="modal-dialog modal-lg modal-dialog-scrollable">
            <div class="modal-content">
                <div class="modal-header">
                    <div class="d-flex align-items-center gap-2 min-w-0">
                        <span id="pubProfileFlag" class="flag-icon flag-icon-eu account-modal-flag" aria-hidden="true"></span>
                        <div class="min-w-0">
                            <h5 class="modal-title text-truncate" id="pubProfileUsername">@user</h5>
                            <div id="pubProfileJoined" class="small text-muted"></div>
                        </div>
                    </div>
                    <div class="d-flex align-items-center gap-2 ms-auto me-2">
                        <button type="button" id="pubProfileCopyLinkBtn" class="btn btn-outline-secondary btn-sm" title="Copy public profile link">
                            <i class="bi bi-link-45deg" aria-hidden="true"></i>Share
                        </button>
                        <button type="button" id="pubProfileFollowBtn" class="btn btn-primary btn-sm" style="display: none;"></button>
                    </div>
                    <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
                </div>
                <div class="modal-body">
                    <div id="pubProfileLoading" class="text-center text-muted py-4 small" style="display: none;">
                        <div class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></div>Loading profile…
                    </div>
                    <div id="pubProfileError" class="alert alert-danger py-2 px-3 small" style="display: none;"></div>
                    <div id="pubProfileContent" style="display: none;">
                        <div id="pubProfileBio" class="account-bio-card mb-3 small"></div>
                        <div id="pubProfileStats" class="pub-profile-kpi-grid mb-3"></div>

                        <ul class="nav nav-tabs account-nav-tabs mb-3" id="pubProfileTabs" role="tablist">
                            <li class="nav-item" role="presentation">
                                <button class="nav-link active" type="button" data-pub-tab="scenarios" role="tab">
                                    <i class="bi bi-cloud" aria-hidden="true"></i>Public Scenarios <span id="pubScenCount" class="badge bg-secondary ms-1">0</span>
                                </button>
                            </li>
                            <li class="nav-item" role="presentation">
                                <button class="nav-link" type="button" data-pub-tab="results" role="tab">
                                    <i class="bi bi-trophy" aria-hidden="true"></i>Public Results <span id="pubResCount" class="badge bg-secondary ms-1">0</span>
                                </button>
                            </li>
                            <li class="nav-item" role="presentation">
                                <button class="nav-link" type="button" data-pub-tab="themes" role="tab">
                                    <i class="bi bi-palette" aria-hidden="true"></i>Published Themes <span id="pubThemeCount" class="badge bg-secondary ms-1">0</span>
                                </button>
                            </li>
                        </ul>

                        <div class="pub-tab-pane" data-pub-pane="scenarios"></div>
                        <div class="pub-tab-pane" data-pub-pane="results" style="display: none;"></div>
                        <div class="pub-tab-pane" data-pub-pane="themes" style="display: none;"></div>
                    </div>
                </div>
            </div>
        </div>
    </div>
    `;
    document.body.insertAdjacentHTML('beforeend', html);

    document.querySelectorAll('#pubProfileTabs [data-pub-tab]').forEach(btn => {
        btn.addEventListener('click', () => setActiveProfileTab(btn.dataset.pubTab));
    });
}

function setActiveProfileTab(tab) {
    document.querySelectorAll('#pubProfileTabs [data-pub-tab]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.pubTab === tab);
    });
    document.querySelectorAll('#publicProfileModal .pub-tab-pane').forEach(pane => {
        pane.style.display = pane.dataset.pubPane === tab ? '' : 'none';
    });
}

function renderPublicProfileStats(data) {
    const wrap = document.getElementById('pubProfileStats');
    if (!wrap) return;
    wrap.innerHTML = '';

    const user = data.user || {};
    const stats = data.stats || {};
    const totalPublic = (data.public_scenarios?.length || 0) + (data.public_history?.length || 0);
    const topWinner = stats.top_winners?.[0] || null;

    const makeKpi = (label, valueNode, id = '') => {
        const card = document.createElement('div');
        card.className = 'account-kpi-card';
        const lbl = document.createElement('div');
        lbl.className = 'account-kpi-label';
        lbl.textContent = label;
        const val = document.createElement('div');
        val.className = 'account-kpi-value';
        if (id) val.id = id;
        val.appendChild(valueNode);
        card.append(lbl, val);
        return card;
    };

    const fVal = document.createElement('span');
    fVal.className = 'tabular-nums';
    fVal.textContent = String(user.followers_count || 0);

    const fgVal = document.createElement('span');
    fgVal.className = 'tabular-nums';
    fgVal.textContent = String(user.following_count || 0);

    const pVal = document.createElement('span');
    pVal.className = 'tabular-nums';
    pVal.textContent = String(totalPublic);

    const wVal = document.createElement('span');
    if (topWinner) {
        wVal.append(utils.makeFlagSpan(topWinner.country, 'me-1'), document.createTextNode(`${topWinner.country} (${topWinner.count})`));
    } else {
        wVal.textContent = '—';
    }

    wrap.append(
        makeKpi('Followers', fVal, 'pubProfileFollowersVal'),
        makeKpi('Following', fgVal),
        makeKpi('Public Contests', pVal),
        makeKpi('Top Winner', wVal)
    );
}

export async function openPublicProfile(username) {
    const cleanName = String(username || '').trim();
    if (!cleanName) return;

    const reqId = ++profileRequestSeq;

    injectPublicProfileModal();
    setActiveProfileTab('scenarios');

    const loadingEl = document.getElementById('pubProfileLoading');
    const errorEl = document.getElementById('pubProfileError');
    const contentEl = document.getElementById('pubProfileContent');
    const followBtn = document.getElementById('pubProfileFollowBtn');
    const copyBtn = document.getElementById('pubProfileCopyLinkBtn');

    document.getElementById('pubProfileUsername').textContent = `@${cleanName}`;
    document.getElementById('pubProfileJoined').textContent = '';
    if (loadingEl) loadingEl.style.display = 'block';
    if (errorEl) errorEl.style.display = 'none';
    if (contentEl) contentEl.style.display = 'none';
    if (followBtn) {
        followBtn.style.display = 'none';
        followBtn.disabled = false;
    }

    showModalById('publicProfileModal');

    try {
        const data = await apiFetch(`/api/users/${encodeURIComponent(cleanName)}`);
        if (reqId !== profileRequestSeq) return;
        activeProfileData = data;
        const user = data.user;

        const safeFlag = utils.sanitizeCssIdent(user.avatar_flag || 'eu') || 'eu';
        document.getElementById('pubProfileFlag').className = `flag-icon flag-icon-${safeFlag} account-modal-flag`;
        document.getElementById('pubProfileUsername').textContent = `@${user.username}`;
        document.getElementById('pubProfileJoined').textContent = user.created_at ? `Member since ${formatJoinDate(user.created_at)}` : '';

        const bioEl = document.getElementById('pubProfileBio');
        if (bioEl) {
            if (user.bio) {
                bioEl.textContent = user.bio;
                bioEl.className = 'account-bio-card mb-3 small';
            } else {
                bioEl.textContent = 'This creator has not added a bio yet.';
                bioEl.className = 'account-bio-card mb-3 small text-muted fst-italic';
            }
        }

        if (copyBtn) {
            copyBtn.onclick = () => copyShareUrl(buildShareUrl('profile', user.username), 'Profile link');
        }

        // Follow / Following button (hidden on own profile)
        if (followBtn) {
            if (user.is_self) {
                followBtn.style.display = 'none';
            } else {
                let isFollowing = Boolean(user.is_following);
                let followersCount = Number(user.followers_count || 0);
                let followInFlight = false;

                const syncFollowBtn = () => {
                    followBtn.style.display = '';
                    followBtn.className = isFollowing ? 'btn btn-outline-secondary btn-sm' : 'btn btn-primary btn-sm';
                    followBtn.innerHTML = isFollowing
                        ? '<i class="bi bi-person-check-fill" aria-hidden="true"></i>Following'
                        : '<i class="bi bi-person-plus-fill" aria-hidden="true"></i>Follow';
                };
                syncFollowBtn();

                followBtn.onclick = async () => {
                    if (followInFlight || followBtn.disabled) return;
                    if (!isAuthenticated()) {
                        openAuthModal('login');
                        return;
                    }
                    followInFlight = true;
                    followBtn.disabled = true;
                    const prevFollowing = isFollowing;
                    const prevCount = followersCount;
                    isFollowing = !isFollowing;
                    followersCount = Math.max(0, followersCount + (isFollowing ? 1 : -1));
                    syncFollowBtn();
                    const fEl = document.getElementById('pubProfileFollowersVal');
                    if (fEl) fEl.textContent = String(followersCount);

                    try {
                        const res = await apiFetch(`/api/users/${encodeURIComponent(user.username)}/follow`, {
                            method: 'POST'
                        });
                        isFollowing = Boolean(res.following);
                        followersCount = Number(res.followers_count ?? followersCount);
                        user.is_following = isFollowing;
                        user.followers_count = followersCount;
                        syncFollowBtn();
                        if (fEl) fEl.textContent = String(followersCount);
                    } catch (err) {
                        isFollowing = prevFollowing;
                        followersCount = prevCount;
                        syncFollowBtn();
                        if (fEl) fEl.textContent = String(followersCount);
                        showGlobalToast(err.message || 'Could not update follow status.', 'danger');
                    } finally {
                        followInFlight = false;
                        followBtn.disabled = false;
                    }
                };
            }
        }

        renderPublicProfileStats(data);

        // Tabs content
        const scenarios = data.public_scenarios || [];
        const history = data.public_history || [];
        const themes = data.public_themes || [];

        document.getElementById('pubScenCount').textContent = String(scenarios.length);
        document.getElementById('pubResCount').textContent = String(history.length);
        document.getElementById('pubThemeCount').textContent = String(themes.length);

        const scenPane = document.querySelector('#publicProfileModal [data-pub-pane="scenarios"]');
        const resPane = document.querySelector('#publicProfileModal [data-pub-pane="results"]');
        const themePane = document.querySelector('#publicProfileModal [data-pub-pane="themes"]');

        const fillPane = (pane, list, builder, emptyMsg) => {
            if (!pane) return;
            pane.innerHTML = '';
            if (list.length === 0) {
                const empty = document.createElement('div');
                empty.className = 'text-center text-muted py-4 small';
                empty.textContent = emptyMsg;
                pane.appendChild(empty);
                return;
            }
            const grid = document.createElement('div');
            grid.className = 'comm-profile-grid';
            list.forEach(item => grid.appendChild(builder(item, { showCreator: false })));
            pane.appendChild(grid);
        };

        fillPane(scenPane, scenarios, buildScenarioCard, 'No public scenarios published yet.');
        fillPane(resPane, history, buildHistoryCard, 'No public simulation results shared yet.');
        fillPane(themePane, themes, buildThemeCard, 'No public themes published yet.');

        if (loadingEl) loadingEl.style.display = 'none';
        if (contentEl) contentEl.style.display = '';
    } catch (err) {
        if (reqId !== profileRequestSeq) return;
        if (loadingEl) loadingEl.style.display = 'none';
        if (errorEl) {
            errorEl.textContent = err.message || 'Could not load user profile.';
            errorEl.style.display = 'block';
        }
    }
}

// =============================================================================
// Deep-Link Loader (`?profile=username`, `?scenario=id`, `?mode=community`)
// =============================================================================

export async function openSharedScenarioById(id) {
    const cleanId = String(id || '').trim();
    if (!cleanId) return;
    try {
        const data = await apiFetch(`/api/community/scenarios/${encodeURIComponent(cleanId)}`);
        if (!data?.scenario?.scenario_json) {
            throw new Error('Scenario not found.');
        }
        closeCommunityView();
        communityConfig.onEnterSimulator?.();
        communityConfig.onApplyScenario?.(data.scenario.scenario_json);
        const byText = data.scenario.author?.username ? ` by @${data.scenario.author.username}` : '';
        showGlobalToast(`Loaded "${data.scenario.title}"${byText}`, 'success');
    } catch (err) {
        showGlobalToast(err.message || 'Could not open shared scenario.', 'danger');
    }
}

function handleCommunityDeepLinks() {
    const params = new URLSearchParams(window.location.search);
    const hash = window.location.hash || '';

    const profileParam = params.get('profile') || (hash.startsWith('#profile=') ? decodeURIComponent(hash.slice('#profile='.length)) : '');
    const scenarioParam = params.get('scenario') || (hash.startsWith('#scenario=') ? decodeURIComponent(hash.slice('#scenario='.length)) : '');
    const modeParam = params.get('mode');

    if (scenarioParam) {
        ready.then(ok => {
            if (ok) openSharedScenarioById(scenarioParam);
        });
        return true;
    }

    if (profileParam) {
        openCommunityView();
        openPublicProfile(profileParam);
        return true;
    }

    if (modeParam === 'community') {
        const tabParam = params.get('tab');
        openCommunityView(tabParam ? { tab: tabParam } : {});
        return true;
    }

    if (modeParam === 'leaderboard') {
        openCommunityView({ tab: 'leaderboard' });
        return true;
    }

    return false;
}

// =============================================================================
// Init
// =============================================================================

export function initCommunity(options = {}) {
    communityConfig = { ...communityConfig, ...options };
    if (communityInitialized) return false;
    communityInitialized = true;

    injectPublicProfileModal();

    document.getElementById('toggleCommunityBtn')?.addEventListener('click', () => {
        if (isCommunityViewOpen()) {
            closeCommunityView();
            communityConfig.onEnterSimulator?.();
        } else {
            openCommunityView();
        }
    });

    document.getElementById('enterCommunityBtn')?.addEventListener('click', () => {
        openCommunityView();
    });

    document.getElementById('commBackToSimBtn')?.addEventListener('click', () => {
        closeCommunityView();
        communityConfig.onEnterSimulator?.();
    });

    document.getElementById('commPublishMineBtn')?.addEventListener('click', () => {
        if (isAuthenticated()) {
            openAccountModal('scenarios');
        } else {
            openAuthModal('login');
        }
    });

    document.getElementById('commRefreshBtn')?.addEventListener('click', () => {
        if (currentTab === 'leaderboard') {
            loadHallOfFame({ forceRefresh: true });
        } else {
            loadCommunityFeed({ reset: true });
        }
    });

    document.querySelectorAll('#commFeedTabs [data-comm-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
            const nextTab = btn.dataset.commTab;
            if (!nextTab || nextTab === currentTab) return;
            currentTab = nextTab;
            syncCommunityControlsUI();
            if (currentTab === 'leaderboard') {
                loadHallOfFame({ forceRefresh: false });
            } else {
                loadCommunityFeed({ reset: true });
            }
        });
    });

    document.querySelectorAll('#commHofTogglePills [data-hof-view]').forEach(btn => {
        btn.addEventListener('click', () => {
            const nextView = btn.dataset.hofView;
            if (!nextView || nextView === currentHofView) return;
            currentHofView = nextView;
            syncCommunityControlsUI();
            loadHallOfFame({ forceRefresh: false });
        });
    });

    document.querySelectorAll('#commFilterPills [data-comm-filter]').forEach(btn => {
        btn.addEventListener('click', () => {
            const nextFilter = btn.dataset.commFilter;
            if (!nextFilter || nextFilter === currentFilter) return;
            currentFilter = nextFilter;
            syncCommunityControlsUI();
            loadCommunityFeed({ reset: true });
        });
    });

    document.getElementById('commLoadMoreBtn')?.addEventListener('click', () => {
        loadCommunityFeed({ reset: false });
    });

    // Refresh Following feed automatically when auth state changes
    window.addEventListener('auth:changed', () => {
        if (isCommunityViewOpen() && (currentTab === 'following' || feedLoadedOnce)) {
            loadCommunityFeed({ reset: true });
        }
    });

    const handledDeepLink = handleCommunityDeepLinks();

    window.ESC = Object.assign(window.ESC || {}, {
        community: {
            openCommunityView,
            closeCommunityView,
            openPublicProfile,
            openSharedScenarioById,
            registerThemeApplier
        }
    });

    return handledDeepLink;
}
