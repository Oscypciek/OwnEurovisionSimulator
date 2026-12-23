import { state, utils, ready } from './state.js';
import { showToast, showPrompt, showCountryPicker } from './ui-dialogs.js';
import {
    createCountryTable,
    updateGenreLikeabilityUI,
    updateScenographyLikeabilityUI,
    applyCountryFilter,
    updateAQCheckboxStatus,
    syncAutoQualifiersState,
    randomizeGenres,
    randomizeScenographies,
    setAutosaveScheduler
} from './contestants.js';

const COUNTRY_ALIASES = {
    uk: 'United Kingdom',
    'great britain': 'United Kingdom',
    'czech republic': 'Czechia',
    'bosnia and herzegovina': 'Bosnia & Herz.',
    'the netherlands': 'Netherlands',
    usa: 'United States'
};

function findCheckboxByCountryName(name) {
    const raw = String(name || '').trim();
    if (!raw) return null;
    const normalized = COUNTRY_ALIASES[raw.toLowerCase()] || raw;
    const lower = normalized.toLowerCase();
    const checkboxes = document.querySelectorAll('.selection-table .country-checkbox');
    let caseInsensitiveMatch = null;
    for (const cb of checkboxes) {
        if (cb.value === normalized) return cb;
        if (!caseInsensitiveMatch && cb.value.toLowerCase() === lower) {
            caseInsensitiveMatch = cb;
        }
    }
    return caseInsensitiveMatch;
}

const AUTOSAVE_KEY = 'esc_autosave_v1';
let autosaveTimer = null;

export function collectScenarioData() {
    const scenario = {
        version: '1.4.0-scenario',
        selectedCountriesData: [],
        genreLikeability: {},
        scenographyLikeability: {},
        votingSystem: document.getElementById('votingSystem')?.value || 'current',
        revealTime: parseInt(document.getElementById('revealTime')?.value, 10) || 10,
        minOdds: parseInt(document.getElementById('minOdds')?.value, 10) || 1,
        maxOdds: parseInt(document.getElementById('maxOdds')?.value, 10) || 500,
        maxOddsDifference: parseInt(document.getElementById('maxOddsDifference')?.value, 10) || 75,
        includeROTW: Boolean(state.includeROTW),
        simulateRunningOrder: Boolean(state.simulateRunningOrder),
        playerVote: {
            enabled: Boolean(state.playerVote.enabled),
            voteAs: state.playerVote.voteAs || '__GUEST__',
            mode: state.playerVote.mode || 'both',
            jury: [...(state.playerVote.jury || Array(10).fill(''))],
            tele: [...(state.playerVote.tele || Array(10).fill(''))]
        },
        customContestants: [...state.customContestants],
        customcountryCodeMap: { ...state.customcountryCodeMap },
        customFlagMap: { ...state.customFlagMap },
        customContestantsFlag: state.customContestants.map(name => state.customFlagMap[name] || '')
    };

    document.querySelectorAll('.selection-table .country-checkbox:checked').forEach(checkbox => {
        const tdElement = checkbox.closest('td');
        if (!tdElement) return;

        const containerDiv = tdElement.querySelector('.checkbox-container');
        const oddsInputsDiv = tdElement.querySelector('.odds-inputs');
        const genreSelect = tdElement.querySelector('.genre-select');
        const scenographySelect = tdElement.querySelector('.scenography-select');

        if (containerDiv && oddsInputsDiv && genreSelect && scenographySelect) {
            const juryOddsInput = oddsInputsDiv.querySelector('.jury-odds-input');
            const teleOddsInput = oddsInputsDiv.querySelector('.tele-odds-input');
            const aqCheckbox = containerDiv.querySelector('.aq-checkbox');
            const songTitleInput = tdElement.querySelector('.song-title-input');
            const artistNameInput = tdElement.querySelector('.artist-name-input');
            const languageSelect = tdElement.querySelector('.language-select');

            scenario.selectedCountriesData.push({
                name: checkbox.value,
                juryOdds: parseInt(juryOddsInput.value, 10) || 100,
                teleOdds: parseInt(teleOddsInput.value, 10) || 100,
                genre: genreSelect.value,
                scenography: scenographySelect.value,
                isAQ: aqCheckbox ? aqCheckbox.checked : false,
                songTitle: songTitleInput ? songTitleInput.value : '',
                artistName: artistNameInput ? artistNameInput.value : '',
                language: languageSelect ? languageSelect.value : ''
            });
        }
    });

    const extraCountries = [];
    const seenExtra = new Set();
    scenario.selectedCountriesData.forEach(item => {
        const isBase = state.baseCountrySet && state.baseCountrySet.has(item.name);
        const isCustom = state.customContestants.includes(item.name);
        if (!isBase && !isCustom && !seenExtra.has(item.name)) {
            seenExtra.add(item.name);
            extraCountries.push({
                name: item.name,
                code: state.countryCodeMapData[item.name] || ''
            });
        }
    });
    if (extraCountries.length > 0) {
        scenario.extraCountries = extraCountries;
    }

    document.querySelectorAll('.genre-likeability').forEach(input => {
        const g = input.dataset.genre;
        if (g) scenario.genreLikeability[g] = parseInt(input.value, 10) || 3;
    });

    document.querySelectorAll('.scenography-likeability').forEach(input => {
        const s = input.dataset.scenography;
        if (s) scenario.scenographyLikeability[s] = parseInt(input.value, 10) || 3;
    });

    return scenario;
}

export function applyScenarioData(scenario) {
    if (!scenario || !Array.isArray(scenario.selectedCountriesData)) return;

    // 1. Clear current selections and song metadata
    document.querySelectorAll('.country-checkbox, .aq-checkbox').forEach(cb => { cb.checked = false; });
    document.querySelectorAll('.jury-odds-input, .tele-odds-input').forEach(input => { input.value = 100; });
    document.querySelectorAll('.genre-select').forEach(select => { select.dataset.userEdited = '0'; });
    document.querySelectorAll('.scenography-select').forEach(select => { select.dataset.userEdited = '0'; });
    randomizeGenres();
    randomizeScenographies();
    document.querySelectorAll('.song-title-input, .artist-name-input').forEach(input => { input.value = ''; });
    document.querySelectorAll('.language-select').forEach(select => { select.selectedIndex = 0; });

    // 2. Restore custom contestants cleanly
    if (Array.isArray(scenario.customContestants)) {
        utils.clearCustomFlagCSS();
        state.customContestants = scenario.customContestants.map(n => String(n || '').trim().substring(0, 50)).filter(Boolean);
        state.customcountryCodeMap = {};
        state.customFlagMap = {};

        const codeMap = scenario.customcountryCodeMap || {};
        const flagMap = scenario.customFlagMap || {};
        const flagArr = Array.isArray(scenario.customContestantsFlag) ? scenario.customContestantsFlag : [];

        state.customContestants.forEach((name, idx) => {
            const safeCode = utils.sanitizeCssIdent(codeMap[name] || '') || 'unknown';
            state.customcountryCodeMap[name] = safeCode;
            const rawFlag = flagMap[name] || flagArr[idx] || '';
            const safeFlag = utils.sanitizeImageUrl(rawFlag);
            if (safeFlag) {
                state.customFlagMap[name] = safeFlag;
                utils.addCustomFlagCSS(safeCode, safeFlag);
            }
        });

        state.contestantLists.customContestants = state.customContestants;
        createCountryTable('customContestants', state.customContestants);
    }

    // 2b. Restore any extra historical/loaded countries not in base data.json
    if (Array.isArray(scenario.extraCountries) && scenario.extraCountries.length > 0) {
        let addedCurrent = false;
        scenario.extraCountries.forEach(entry => {
            const name = typeof entry === 'string' ? entry : entry?.name;
            const code = typeof entry === 'object' ? utils.sanitizeCssIdent(entry?.code || '') : '';
            if (!name) return;
            if (code && !state.countryCodeMapData[name]) {
                state.countryCodeMapData[name] = code;
            }
            if (!findCheckboxByCountryName(name) && !state.currentContestants.includes(name)) {
                state.currentContestants.push(name);
                addedCurrent = true;
            }
        });
        if (addedCurrent) {
            state.contestantLists.currentContestants = state.currentContestants;
            createCountryTable('currentContestants', state.currentContestants);
        }
    }

    // 3. Apply country-specific data safely (without CSS selector interpolation)
    scenario.selectedCountriesData.forEach(countryData => {
        const checkbox = findCheckboxByCountryName(countryData.name);
        if (!checkbox) {
            console.warn('Could not find checkbox for country:', countryData.name);
            return;
        }
        checkbox.checked = true;
        const td = checkbox.closest('td');
        if (!td) return;

        const juryInput = td.querySelector('.jury-odds-input');
        if (juryInput && countryData.juryOdds !== undefined) juryInput.value = countryData.juryOdds;

        const teleInput = td.querySelector('.tele-odds-input');
        if (teleInput && countryData.teleOdds !== undefined) teleInput.value = countryData.teleOdds;

        const genreSel = td.querySelector('.genre-select');
        if (genreSel && countryData.genre) {
            genreSel.value = countryData.genre;
            genreSel.dataset.userEdited = '1';
        }

        const scenoSel = td.querySelector('.scenography-select');
        if (scenoSel && countryData.scenography) {
            scenoSel.value = countryData.scenography;
            scenoSel.dataset.userEdited = '1';
        }

        const songInput = td.querySelector('.song-title-input');
        if (songInput && countryData.songTitle) songInput.value = countryData.songTitle;

        const artistInput = td.querySelector('.artist-name-input');
        if (artistInput && countryData.artistName) artistInput.value = countryData.artistName;

        const langSel = td.querySelector('.language-select');
        if (langSel && countryData.language) langSel.value = countryData.language;

        const aqCb = td.querySelector('.checkbox-container .aq-checkbox');
        if (aqCb) aqCb.checked = Boolean(countryData.isAQ);
    });

    // 4. Reset & apply genre & scenography likeability
    state.genres.forEach(g => { state.genreLikeability[g] = 3; });
    state.scenographies.forEach(s => { state.scenographyLikeability[s] = 3; });
    updateGenreLikeabilityUI();
    updateScenographyLikeabilityUI();

    if (scenario.genreLikeability && typeof scenario.genreLikeability === 'object') {
        document.querySelectorAll('.genre-likeability').forEach(input => {
            const g = input.dataset.genre;
            const val = parseInt(scenario.genreLikeability[g], 10);
            if (g && val >= 1 && val <= 5) {
                input.value = val;
                state.genreLikeability[g] = val;
            }
        });
    }

    if (scenario.scenographyLikeability && typeof scenario.scenographyLikeability === 'object') {
        document.querySelectorAll('.scenography-likeability').forEach(input => {
            const s = input.dataset.scenography;
            const val = parseInt(scenario.scenographyLikeability[s], 10);
            if (s && val >= 1 && val <= 5) {
                input.value = val;
                state.scenographyLikeability[s] = val;
            }
        });
    }

    // 5. Global settings
    const votingSystemEl = document.getElementById('votingSystem');
    if (votingSystemEl) {
        votingSystemEl.value = scenario.votingSystem || 'current';
        state.selectedVotingSystem = votingSystemEl.value;
    }
    const revealTimeEl = document.getElementById('revealTime');
    if (revealTimeEl) revealTimeEl.value = scenario.revealTime || 10;
    const minOddsEl = document.getElementById('minOdds');
    if (minOddsEl) minOddsEl.value = scenario.minOdds || 1;
    const maxOddsEl = document.getElementById('maxOdds');
    if (maxOddsEl) maxOddsEl.value = scenario.maxOdds || 500;
    const maxDiffEl = document.getElementById('maxOddsDifference');
    if (maxDiffEl) maxDiffEl.value = scenario.maxOddsDifference ?? 75;

    const rotwEl = document.getElementById('includeRotwCheckbox');
    state.includeROTW = Boolean(scenario.includeROTW);
    if (rotwEl) rotwEl.checked = state.includeROTW;

    const roEl = document.getElementById('simulateRunningOrderCheckbox');
    state.simulateRunningOrder = Boolean(scenario.simulateRunningOrder);
    if (roEl) roEl.checked = state.simulateRunningOrder;

    if (scenario.playerVote && typeof scenario.playerVote === 'object') {
        const padBallot = (arr) => Array.from({ length: 10 }, (_, i) => (Array.isArray(arr) && typeof arr[i] === 'string') ? arr[i] : '');
        state.playerVote = {
            enabled: Boolean(scenario.playerVote.enabled),
            voteAs: scenario.playerVote.voteAs || '__GUEST__',
            mode: scenario.playerVote.mode || 'both',
            jury: padBallot(scenario.playerVote.jury),
            tele: padBallot(scenario.playerVote.tele)
        };
    } else {
        state.playerVote = {
            enabled: false,
            voteAs: '__GUEST__',
            mode: 'both',
            jury: Array(10).fill(''),
            tele: Array(10).fill('')
        };
    }
    const pvCheck = document.getElementById('enablePlayerVoteCheckbox');
    if (pvCheck) pvCheck.checked = state.playerVote.enabled;
    const pvMode = document.getElementById('playerVoteMode');
    if (pvMode) pvMode.value = state.playerVote.mode;

    applyCountryFilter();
    updateAQCheckboxStatus();
}

function saveAutosaveNow() {
    try {
        const scenario = collectScenarioData();
        if (scenario.selectedCountriesData.length === 0 && scenario.customContestants.length === 0) {
            localStorage.removeItem(AUTOSAVE_KEY);
            return;
        }
        localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(scenario));
    } catch (err) {
        console.warn('Autosave failed:', err);
    }
}

export function scheduleAutosave() {
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(saveAutosaveNow, 350);
}

export function clearAutosave() {
    clearTimeout(autosaveTimer);
    localStorage.removeItem(AUTOSAVE_KEY);
    const banner = document.getElementById('autosaveBanner');
    if (banner) banner.style.display = 'none';
}

function encodeScenarioToHash() {
    try {
        const json = JSON.stringify(collectScenarioData());
        const bytes = new TextEncoder().encode(json);
        let binary = '';
        const CHUNK = 8192;
        for (let i = 0; i < bytes.length; i += CHUNK) {
            binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
        }
        return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    } catch (err) {
        console.error('encodeScenarioToHash:', err);
        return null;
    }
}

function decodeScenarioFromHash(hash) {
    try {
        if (!hash || !hash.startsWith('s=')) return null;
        const b64 = hash.slice(2).replace(/-/g, '+').replace(/_/g, '/');
        const padded = b64 + '==='.slice((b64.length + 3) % 4);
        const binary = atob(padded);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
        }
        return JSON.parse(new TextDecoder().decode(bytes));
    } catch (err) {
        console.error('decodeScenarioFromHash:', err);
        return null;
    }
}

let scenariosInitialized = false;

export function initScenarios() {
    if (scenariosInitialized) return;
    scenariosInitialized = true;

    setAutosaveScheduler(scheduleAutosave);

    // Save / Load scenario JSON files
    document.getElementById('saveScenarioButton')?.addEventListener('click', async () => {
        const scenarioJSON = JSON.stringify(collectScenarioData(), null, 2);
        const today = new Date();
        const dateString = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
        const defaultFileName = `eurovision_scenario_${dateString}`;

        let userFileName = await showPrompt({
            title: 'Save Scenario',
            message: 'Enter a filename for your scenario JSON export.',
            placeholder: 'MyFavoriteESC',
            defaultValue: defaultFileName,
            confirmText: 'Save File'
        });
        if (userFileName === null) return; // User clicked Cancel
        if (userFileName.trim() === '') userFileName = defaultFileName;
        if (!userFileName.toLowerCase().endsWith('.json')) userFileName += '.json';

        const blob = new Blob([scenarioJSON], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = userFileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        showToast(`Scenario saved as ${userFileName}!`, 'success');
    });

    document.getElementById('loadScenarioButton')?.addEventListener('click', () => {
        document.getElementById('loadScenarioInput')?.click();
    });

    document.getElementById('loadScenarioInput')?.addEventListener('change', (event) => {
        const file = event.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (e) => {
            try {
                const scenario = JSON.parse(e.target.result);
                if (!scenario || typeof scenario.version === 'undefined' || !Array.isArray(scenario.selectedCountriesData)) {
                    showToast('This does not look like a valid scenario file.', 'error');
                    return;
                }
                applyScenarioData(scenario);
                showToast('Scenario loaded!', 'success');
            } catch (error) {
                console.error('Error loading scenario file:', error);
                showToast(`Could not load scenario: ${error.message}`, 'error');
            }
            event.target.value = null;
        };
        reader.onerror = () => showToast('Error reading the selected file.', 'error');
        reader.readAsText(file);
    });

    // Share link
    document.getElementById('shareLinkButton')?.addEventListener('click', async () => {
        const selectedCount = document.querySelectorAll('.selection-table .country-checkbox:checked').length;
        if (selectedCount === 0) {
            showToast('Select at least one country first.', 'warning');
            return;
        }
        const hashPayload = encodeScenarioToHash();
        if (!hashPayload) {
            showToast('Could not encode the current scenario.', 'error');
            return;
        }
        const url = `${location.origin}${location.pathname}#s=${hashPayload}`;
        try {
            await navigator.clipboard.writeText(url);
            showToast(`Share link copied to clipboard! (${url.length} chars) Anyone who opens this URL will load the same setup.`, 'success');
        } catch {
            await showPrompt({
                title: 'Copy Share URL',
                message: 'Anyone who opens this link will see the exact same simulation setup.',
                defaultValue: url,
                readOnly: true,
                confirmText: 'Done'
            });
        }
    });

    const getAvailableCountries = () => Array.from(
        new Set(
            Array.from(document.querySelectorAll('.selection-table .country-checkbox'))
                .map(cb => cb.value)
                .filter(Boolean)
        )
    );

    // Quick tools: Big 5 + Host
    const BIG5 = ['France', 'Germany', 'Italy', 'Spain', 'United Kingdom'];
    document.getElementById('big5HostButton')?.addEventListener('click', async () => {
        const availableCountries = getAvailableCountries();
        if (availableCountries.length === 0) {
            showToast('Country list is still loading. Try again in a moment.', 'warning');
            return;
        }

        const host = await showCountryPicker({
            title: 'Big 5 + Host — Pick Host Country',
            message: "Select the host country (last year's winner). Big 5 and the host will be marked as Auto-Qualifiers.",
            countries: availableCountries,
            defaultCountry: 'Switzerland',
            confirmText: 'Apply Big 5 + Host'
        });
        if (host === null) return;

        const targetCountries = [...BIG5];
        const trimmedHost = host.trim();
        if (trimmedHost && !targetCountries.includes(trimmedHost)) {
            targetCountries.push(trimmedHost);
        }

        const notFound = [];
        const aqTargetCheckboxes = [];
        targetCountries.forEach(name => {
            const cb = findCheckboxByCountryName(name);
            if (!cb) {
                notFound.push(name);
                return;
            }
            cb.checked = true;
            aqTargetCheckboxes.push(cb);
        });

        const MIN_FOR_AQ = 27;
        const unchecked = utils.shuffleArray(
            Array.from(document.querySelectorAll('#currentContestants .country-checkbox')).filter(cb => !cb.checked)
        );
        let totalSelected = document.querySelectorAll('.selection-table .country-checkbox:checked').length;
        for (const cb of unchecked) {
            if (totalSelected >= MIN_FOR_AQ) break;
            cb.checked = true;
            totalSelected++;
        }

        randomizeGenres({ onlyUnedited: true });
        randomizeScenographies({ onlyUnedited: true });
        updateAQCheckboxStatus();
        let currentAQCount = document.querySelectorAll('.selection-table .aq-checkbox:checked').length;
        let newlyMarkedAQ = 0;
        let aqLimitHit = false;
        aqTargetCheckboxes.forEach(cb => {
            const aqCb = cb.closest('td')?.querySelector('.aq-checkbox');
            if (aqCb && totalSelected >= MIN_FOR_AQ) {
                aqCb.disabled = false;
                if (!aqCb.checked) {
                    if (currentAQCount < 10) {
                        aqCb.checked = true;
                        currentAQCount++;
                        newlyMarkedAQ++;
                    } else {
                        aqLimitHit = true;
                    }
                }
            }
        });
        syncAutoQualifiersState();
        scheduleAutosave();

        let msg = `Host: ${trimmedHost} · Auto-qualifiers set: ${newlyMarkedAQ} (total AQ: ${currentAQCount}/10) · ${totalSelected} countries selected.`;
        if (notFound.length) {
            msg += `\nMissing targets: ${notFound.join(', ')}.`;
        }
        if (aqLimitHit) {
            msg += '\nNote: Maximum 10 auto-qualifiers reached.';
        }
        if (totalSelected < MIN_FOR_AQ) {
            msg += `\nAdd at least ${MIN_FOR_AQ} countries total to enable Auto-Qualifiers.`;
        }
        showToast(msg, notFound.length || aqLimitHit || totalSelected < MIN_FOR_AQ ? 'warning' : 'success');
    });

    // Quick tools: Classic 37 (Big 5 + Host AQ + 31 countries + randomized stats)
    document.getElementById('classic37Button')?.addEventListener('click', async () => {
        const availableCountries = getAvailableCountries();
        if (availableCountries.length === 0) {
            showToast('Country list is still loading. Try again in a moment.', 'warning');
            return;
        }

        const host = await showCountryPicker({
            title: 'Classic 37 — Pick Host Country',
            message: "Choose the host country for this 37-country contest (Big 5 + Host auto-qualify).",
            countries: availableCountries,
            defaultCountry: 'Switzerland',
            confirmText: 'Build Classic 37'
        });
        if (host === null) return;

        document.querySelectorAll('.country-checkbox, .aq-checkbox').forEach(cb => { cb.checked = false; });

        const targetAQ = [...BIG5];
        const trimmedHost = host.trim();
        if (trimmedHost && !targetAQ.includes(trimmedHost)) {
            targetAQ.push(trimmedHost);
        }

        const aqCheckboxes = [];
        targetAQ.forEach(name => {
            const cb = findCheckboxByCountryName(name);
            if (cb) {
                cb.checked = true;
                aqCheckboxes.push(cb);
            }
        });

        const TARGET_TOTAL = 37;
        const unchecked = utils.shuffleArray(
            Array.from(document.querySelectorAll('#currentContestants .country-checkbox')).filter(cb => !cb.checked)
        );
        let total = document.querySelectorAll('.selection-table .country-checkbox:checked').length;
        for (const cb of unchecked) {
            if (total >= TARGET_TOTAL) break;
            cb.checked = true;
            total++;
        }

        // Top up from non-current if current pool has < 37
        if (total < TARGET_TOTAL) {
            const extra = utils.shuffleArray(
                Array.from(document.querySelectorAll('#oldContestants .country-checkbox')).filter(cb => !cb.checked)
            );
            for (const cb of extra) {
                if (total >= TARGET_TOTAL) break;
                cb.checked = true;
                total++;
            }
        }

        document.getElementById('randomizeButton')?.click();
        randomizeGenres({ onlyUnedited: true });
        randomizeScenographies({ onlyUnedited: true });
        updateAQCheckboxStatus();

        aqCheckboxes.forEach(cb => {
            const aqCb = cb.closest('td')?.querySelector('.aq-checkbox');
            if (aqCb && total >= 27) {
                aqCb.disabled = false;
                aqCb.checked = true;
            }
        });
        syncAutoQualifiersState();
        scheduleAutosave();
        showToast(`Classic 37 ready with ${trimmedHost} as host (${total} countries).`, 'success');
    });

    // Quick tools: Random ESC
    document.getElementById('randomEscButton')?.addEventListener('click', () => {
        document.querySelectorAll('.country-checkbox, .aq-checkbox').forEach(cb => { cb.checked = false; });

        const currentCheckboxes = Array.from(document.querySelectorAll('#currentContestants .country-checkbox'));
        if (currentCheckboxes.length === 0) {
            showToast('Country list is still loading. Try again in a moment.', 'warning');
            return;
        }
        const target = Math.min(26, currentCheckboxes.length);
        utils.shuffleArray(currentCheckboxes).slice(0, target).forEach(cb => { cb.checked = true; });

        document.getElementById('randomizeButton')?.click();
        randomizeGenres({ onlyUnedited: true });
        randomizeScenographies({ onlyUnedited: true });
        updateAQCheckboxStatus();
        scheduleAutosave();
    });

    // Auto-save listener across settings panel
    const settingsCard = document.querySelector('#settingsRow .settings-card');
    if (settingsCard) {
        settingsCard.addEventListener('change', scheduleAutosave);
        settingsCard.addEventListener('input', (e) => {
            if (e.target && e.target.id !== 'countrySearch') scheduleAutosave();
        });
    }

    // Apply shared URL scenario or offer autosave restore once data.json loads
    ready.then(ok => {
        if (!ok) return;
        if (location.hash && location.hash.length >= 3) {
            const scenario = decodeScenarioFromHash(location.hash.slice(1));
            if (scenario) {
                applyScenarioData(scenario);
                return;
            }
        }

        try {
            const raw = localStorage.getItem(AUTOSAVE_KEY);
            if (!raw) return;
            const saved = JSON.parse(raw);
            const hasSavedCountries = Array.isArray(saved?.selectedCountriesData) && saved.selectedCountriesData.length > 0;
            const hasSavedCustom = Array.isArray(saved?.customContestants) && saved.customContestants.length > 0;
            if (!saved || typeof saved !== 'object' || (!hasSavedCountries && !hasSavedCustom)) return;

            const banner = document.getElementById('autosaveBanner');
            const msg = document.getElementById('autosaveMessage');
            if (banner && msg) {
                msg.textContent = `Saved session found (${saved.selectedCountriesData?.length || 0} selected countries).`;
                banner.style.display = 'flex';
                document.getElementById('restoreAutosaveBtn')?.addEventListener('click', () => {
                    applyScenarioData(saved);
                    banner.style.display = 'none';
                }, { once: true });
                document.getElementById('dismissAutosaveBtn')?.addEventListener('click', () => {
                    clearAutosave();
                }, { once: true });
            }
        } catch (err) {
            console.warn('Could not read autosave:', err);
        }
    });

    window.ESC = Object.assign(window.ESC || {}, {
        scenarios: {
            collectScenarioData,
            applyScenarioData,
            scheduleAutosave,
            clearAutosave
        }
    });
}
