import { state, utils } from './state.js';
import { showToast, showPrompt } from './ui-dialogs.js';

let autosaveCallback = null;
let customSyncCallback = null;
let eventsBound = false;

export function setAutosaveScheduler(fn) {
    autosaveCallback = typeof fn === 'function' ? fn : null;
}

export function setCustomSyncHandler(fn) {
    customSyncCallback = typeof fn === 'function' ? fn : null;
}

function notifyAutosave() {
    autosaveCallback?.();
}

function notifyCustomSync() {
    customSyncCallback?.();
}

function getOddsBounds() {
    const minRaw = parseInt(document.getElementById('minOdds')?.value, 10);
    const maxRaw = parseInt(document.getElementById('maxOdds')?.value, 10);
    const diffRaw = parseInt(document.getElementById('maxOddsDifference')?.value, 10);

    let minOdds = Number.isNaN(minRaw) ? 1 : Math.max(1, Math.min(500, minRaw));
    let maxOdds = Number.isNaN(maxRaw) ? 500 : Math.max(1, Math.min(500, maxRaw));
    if (minOdds > maxOdds) [minOdds, maxOdds] = [maxOdds, minOdds];
    const maxDifference = Number.isNaN(diffRaw) ? 75 : Math.max(0, Math.min(499, diffRaw));
    return { minOdds, maxOdds, maxDifference };
}

function getRandomOdds(min, max, baseOdds, maxDifference) {
    const lowerBound = Math.max(min, baseOdds - maxDifference);
    const upperBound = Math.min(max, baseOdds + maxDifference);
    if (lowerBound > upperBound) {
        return Math.min(max, Math.max(min, baseOdds));
    }
    return Math.floor(Math.random() * (upperBound - lowerBound + 1)) + lowerBound;
}

function validateOddsDifference(event) {
    const container = event.target.closest('.odds-inputs');
    if (!container) return;
    const juryInput = container.querySelector('.jury-odds-input');
    const teleInput = container.querySelector('.tele-odds-input');
    const { minOdds, maxOdds, maxDifference } = getOddsBounds();

    let val = parseInt(event.target.value, 10);
    if (Number.isNaN(val) || val < minOdds || val > maxOdds) {
        val = Math.min(maxOdds, Math.max(minOdds, Number.isNaN(val) ? 100 : val));
        event.target.value = val;
    }

    const juryOdds = parseInt(juryInput.value, 10);
    const teleOdds = parseInt(teleInput.value, 10);
    if (!Number.isNaN(juryOdds) && !Number.isNaN(teleOdds) && Math.abs(juryOdds - teleOdds) > maxDifference) {
        showToast(`The difference between Jury and Televoting odds cannot exceed ${maxDifference}.`, 'warning');
        event.target.value = event.target === juryInput ? teleOdds : juryOdds;
    }
}

export function syncAutoQualifiersState() {
    const aqSet = new Set();
    document.querySelectorAll('.selection-table .country-checkbox:checked').forEach(cb => {
        const aqCb = cb.closest('.checkbox-container')?.querySelector('.aq-checkbox');
        if (aqCb && aqCb.checked && !aqCb.disabled) {
            aqSet.add(cb.value);
        }
    });
    state.autoQualifiers = aqSet;
    return aqSet;
}

export function updateAQCheckboxStatus() {
    const totalSelectedCountries = document.querySelectorAll('.selection-table .country-checkbox:checked').length;
    const shouldEnableAQ = totalSelectedCountries >= 27;

    document.querySelectorAll('.selection-table .country-checkbox').forEach(checkbox => {
        const container = checkbox.closest('.checkbox-container');
        const aqCheckbox = container?.querySelector('.aq-checkbox');
        if (!aqCheckbox) return;
        if (checkbox.checked && shouldEnableAQ) {
            aqCheckbox.disabled = false;
        } else {
            aqCheckbox.disabled = true;
            aqCheckbox.checked = false;
        }
    });

    syncAutoQualifiersState();

    const selectedCountElement = document.getElementById('selectedCount');
    if (!selectedCountElement) return;
    selectedCountElement.textContent = `Total Selected Countries: ${totalSelectedCountries}/50`;
    selectedCountElement.classList.remove('status-empty', 'status-low', 'status-ok', 'status-perfect', 'status-over');
    selectedCountElement.style.color = '';

    if (totalSelectedCountries === 0) {
        selectedCountElement.classList.add('status-empty');
    } else if (totalSelectedCountries < 11) {
        selectedCountElement.classList.add('status-low');
    } else if (totalSelectedCountries > 50) {
        selectedCountElement.classList.add('status-over');
    } else if (totalSelectedCountries >= 26 && totalSelectedCountries <= 37) {
        selectedCountElement.classList.add('status-perfect');
    } else {
        selectedCountElement.classList.add('status-ok');
    }

    syncPlayerVoteUI();
}

const PLAYER_POINTS = [12, 10, 8, 7, 6, 5, 4, 3, 2, 1];

function getSelectedCountryNames() {
    return Array.from(document.querySelectorAll('.selection-table .country-checkbox:checked'))
        .map(cb => cb.value)
        .sort((a, b) => a.localeCompare(b));
}

export function syncPlayerVoteUI() {
    const voteAsEl = document.getElementById('playerVoteAs');
    const juryContainer = document.getElementById('playerJurySlots');
    const teleContainer = document.getElementById('playerTeleSlots');
    const panel = document.getElementById('playerVotePanel');
    const enableEl = document.getElementById('enablePlayerVoteCheckbox');
    const modeEl = document.getElementById('playerVoteMode');
    if (!voteAsEl || !juryContainer || !teleContainer) return;

    if (panel && enableEl) {
        panel.style.display = enableEl.checked ? 'block' : 'none';
    }
    if (modeEl) {
        const jurySec = document.getElementById('playerJurySection');
        const teleSec = document.getElementById('playerTeleSection');
        if (jurySec) jurySec.style.display = (modeEl.value === 'tele') ? 'none' : '';
        if (teleSec) teleSec.style.display = (modeEl.value === 'jury') ? 'none' : '';
    }

    const selectedNames = getSelectedCountryNames();
    const prevVoteAs = state.playerVote.voteAs || '__GUEST__';
    voteAsEl.innerHTML = '<option value="__GUEST__">Guest Voter (Your Vote)</option>';
    selectedNames.forEach(name => {
        const opt = document.createElement('option');
        opt.value = name;
        opt.textContent = name;
        voteAsEl.appendChild(opt);
    });
    if (prevVoteAs === '__GUEST__' || selectedNames.includes(prevVoteAs)) {
        voteAsEl.value = prevVoteAs;
    } else {
        voteAsEl.value = '__GUEST__';
        state.playerVote.voteAs = '__GUEST__';
    }

    const excludedCountry = state.playerVote.voteAs !== '__GUEST__' ? state.playerVote.voteAs : null;
    const candidateNames = selectedNames.filter(n => n !== excludedCountry);

    const buildSlots = (container, arrKey) => {
        container.innerHTML = '';
        PLAYER_POINTS.forEach((pts, idx) => {
            const slot = document.createElement('div');
            slot.className = 'player-vote-slot';

            const badge = document.createElement('span');
            badge.className = `player-vote-pts${pts >= 8 ? ` player-vote-pts--${pts}` : ''}`;
            badge.textContent = `${pts}`;

            const select = document.createElement('select');
            select.className = 'form-select form-select-sm';
            select.dataset.ballot = arrKey;
            select.dataset.slot = String(idx);

            const emptyOpt = document.createElement('option');
            emptyOpt.value = '';
            emptyOpt.textContent = '— Auto —';
            select.appendChild(emptyOpt);

            candidateNames.forEach(name => {
                const opt = document.createElement('option');
                opt.value = name;
                opt.textContent = name;
                select.appendChild(opt);
            });

            const currentVal = state.playerVote[arrKey][idx] || '';
            if (candidateNames.includes(currentVal)) {
                select.value = currentVal;
            } else {
                state.playerVote[arrKey][idx] = '';
                select.value = '';
            }

            select.addEventListener('change', (e) => {
                const chosen = e.target.value;
                if (chosen) {
                    for (let other = 0; other < 10; other++) {
                        if (other !== idx && state.playerVote[arrKey][other] === chosen) {
                            state.playerVote[arrKey][other] = '';
                        }
                    }
                }
                state.playerVote[arrKey][idx] = chosen;
                syncPlayerVoteUI();
                notifyAutosave();
            });

            slot.append(badge, select);
            container.appendChild(slot);
        });
    };

    buildSlots(juryContainer, 'jury');
    buildSlots(teleContainer, 'tele');
}

function addCheckboxListeners(checkbox) {
    checkbox.addEventListener('change', updateAQCheckboxStatus);
}

export function createCountryTable(containerId, countries) {
    const container = document.getElementById(containerId);
    const tpl = document.getElementById('tpl-country-row');
    if (!container || !tpl) return;

    const genreOptions = state.genres.map(g => `<option value="${utils.escapeHtml(g)}">${utils.escapeHtml(g)}</option>`).join('');
    const scenoOptions = state.scenographies.map(s => `<option value="${utils.escapeHtml(s)}">${utils.escapeHtml(s)}</option>`).join('');

    container.innerHTML = '';
    const frag = document.createDocumentFragment();
    for (let i = 0; i < countries.length; i += 3) {
        const row = document.createElement('tr');
        for (let j = i; j < Math.min(i + 3, countries.length); j++) {
            const countryName = countries[j];
            const clone = tpl.content.firstElementChild.cloneNode(true);
            const td = clone.firstElementChild;

            const cb = td.querySelector('.country-checkbox');
            cb.value = countryName;
            addCheckboxListeners(cb);

            const aqCb = td.querySelector('.aq-checkbox');
            aqCb.value = countryName;
            aqCb.disabled = true;
            aqCb.addEventListener('change', syncAutoQualifiersState);

            const nameSpan = td.querySelector('.country-name');
            nameSpan.textContent = countryName + ' ';
            nameSpan.appendChild(utils.makeFlagSpan(countryName, 'ms-2'));

            if (containerId === 'customContestants') {
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'custom-remove-btn';
                delBtn.title = `Remove ${countryName}`;
                delBtn.setAttribute('aria-label', `Remove ${countryName}`);
                delBtn.innerHTML = '<i class="bi bi-x-lg" aria-hidden="true"></i>';
                delBtn.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    state.customContestants = state.customContestants.filter(n => n !== countryName);
                    delete state.customcountryCodeMap[countryName];
                    delete state.customFlagMap[countryName];
                    rebuildCustomTable();
                    notifyCustomSync();
                    notifyAutosave();
                });
                td.querySelector('.checkbox-container')?.appendChild(delBtn);
            }

            const genreSelect = td.querySelector('.genre-select');
            genreSelect.innerHTML = genreOptions;
            if (state.genres.length > 0) {
                genreSelect.selectedIndex = Math.floor(Math.random() * state.genres.length);
            }
            genreSelect.dataset.userEdited = '0';
            genreSelect.addEventListener('change', () => {
                genreSelect.dataset.userEdited = '1';
            });

            const scenoSelect = td.querySelector('.scenography-select');
            scenoSelect.innerHTML = scenoOptions;
            if (state.scenographies.length > 0) {
                scenoSelect.selectedIndex = Math.floor(Math.random() * state.scenographies.length);
            }
            scenoSelect.dataset.userEdited = '0';
            scenoSelect.addEventListener('change', () => {
                scenoSelect.dataset.userEdited = '1';
            });
            row.appendChild(td);
        }
        frag.appendChild(row);
    }
    container.appendChild(frag);

    container.querySelectorAll('.jury-odds-input, .tele-odds-input').forEach(input => {
        input.addEventListener('change', validateOddsDifference);
    });
}

export function renderAllTables() {
    Object.entries(state.contestantLists).forEach(([tableId, list]) => {
        createCountryTable(tableId, list);
    });
    applyCountryFilter();
}

export function updateGenreLikeabilityUI() {
    document.querySelectorAll('.genre-likeability').forEach(input => {
        const val = state.genreLikeability[input.dataset.genre];
        if (val !== undefined) input.value = val;
    });
}

export function updateScenographyLikeabilityUI() {
    document.querySelectorAll('.scenography-likeability').forEach(input => {
        const val = state.scenographyLikeability[input.dataset.scenography];
        if (val !== undefined) input.value = val;
    });
}

function randomizeGenreLikeability() {
    state.genres.forEach(genre => {
        state.genreLikeability[genre] = Math.floor(Math.random() * 5) + 1;
    });
    updateGenreLikeabilityUI();
}

function randomizeScenographyLikeability() {
    state.scenographies.forEach(sceno => {
        state.scenographyLikeability[sceno] = Math.floor(Math.random() * 5) + 1;
    });
    updateScenographyLikeabilityUI();
}

export function randomizeGenres({ onlyUnedited = false } = {}) {
    if (state.genres.length === 0) return;
    document.querySelectorAll('.genre-select').forEach(select => {
        if (onlyUnedited && select.dataset.userEdited === '1') return;
        select.selectedIndex = Math.floor(Math.random() * state.genres.length);
        if (!onlyUnedited) select.dataset.userEdited = '0';
    });
}

export function randomizeScenographies({ onlyUnedited = false } = {}) {
    if (state.scenographies.length === 0) return;
    document.querySelectorAll('.scenography-select').forEach(select => {
        if (onlyUnedited && select.dataset.userEdited === '1') return;
        select.selectedIndex = Math.floor(Math.random() * state.scenographies.length);
        if (!onlyUnedited) select.dataset.userEdited = '0';
    });
}

export function buildLikeabilityUI() {
    const genreContainer = document.getElementById('genreLikeability');
    if (genreContainer) {
        genreContainer.innerHTML = '';
        state.genres.forEach(genre => {
            const div = document.createElement('div');
            const inputId = `genre-like-${utils.sanitizeCssIdent(genre)}`;
            const label = document.createElement('label');
            label.htmlFor = inputId;
            label.textContent = genre;
            const input = document.createElement('input');
            input.type = 'number';
            input.id = inputId;
            input.className = 'genre-likeability';
            input.dataset.genre = genre;
            input.min = '1';
            input.max = '5';
            input.value = String(state.genreLikeability[genre] || 3);
            input.addEventListener('change', (e) => {
                const value = parseInt(e.target.value, 10);
                if (value >= 1 && value <= 5) {
                    state.genreLikeability[genre] = value;
                } else {
                    e.target.value = state.genreLikeability[genre];
                }
            });
            div.append(label, input);
            genreContainer.appendChild(div);
        });
    }

    const scenoContainer = document.getElementById('scenographyLikeability');
    if (scenoContainer) {
        scenoContainer.innerHTML = '';
        state.scenographies.forEach(sceno => {
            const div = document.createElement('div');
            const inputId = `sceno-like-${utils.sanitizeCssIdent(sceno)}`;
            const label = document.createElement('label');
            label.htmlFor = inputId;
            label.textContent = sceno;
            const input = document.createElement('input');
            input.type = 'number';
            input.id = inputId;
            input.className = 'scenography-likeability';
            input.dataset.scenography = sceno;
            input.min = '1';
            input.max = '5';
            input.value = String(state.scenographyLikeability[sceno] || 3);
            input.addEventListener('change', (e) => {
                const value = parseInt(e.target.value, 10);
                if (value >= 1 && value <= 5) {
                    state.scenographyLikeability[sceno] = value;
                } else {
                    e.target.value = state.scenographyLikeability[sceno];
                }
            });
            div.append(label, input);
            scenoContainer.appendChild(div);
        });
    }
}

export function applyCountryFilter() {
    const searchInput = document.getElementById('countrySearch');
    const q = searchInput ? searchInput.value.trim().toLowerCase() : '';
    document.querySelectorAll('.selection-table .country-checkbox').forEach(cb => {
        const td = cb.closest('td');
        if (!td) return;
        const name = (cb.value || '').toLowerCase();
        td.style.display = (!q || name.includes(q)) ? '' : 'none';
    });
}

// Official fallback rosters for recent editions not present in the archived EurovisionDataset repo
const BUILTIN_YEAR_ROSTERS = {
    2025: [
        'Albania', 'Armenia', 'Australia', 'Austria', 'Azerbaijan', 'Belgium', 'Croatia', 'Cyprus',
        'Czechia', 'Denmark', 'Estonia', 'Finland', 'France', 'Georgia', 'Germany', 'Greece',
        'Iceland', 'Ireland', 'Israel', 'Italy', 'Latvia', 'Lithuania', 'Luxembourg', 'Malta',
        'Montenegro', 'Netherlands', 'Norway', 'Poland', 'Portugal', 'San Marino', 'Serbia',
        'Slovenia', 'Spain', 'Sweden', 'Switzerland', 'Ukraine', 'United Kingdom'
    ],
    2026: [
        'Albania', 'Armenia', 'Australia', 'Austria', 'Azerbaijan', 'Belgium', 'Bulgaria', 'Croatia',
        'Cyprus', 'Czechia', 'Denmark', 'Estonia', 'Finland', 'France', 'Georgia', 'Germany',
        'Greece', 'Israel', 'Italy', 'Latvia', 'Lithuania', 'Luxembourg', 'Malta', 'Moldova',
        'Montenegro', 'Norway', 'Poland', 'Portugal', 'Romania', 'San Marino', 'Serbia',
        'Sweden', 'Switzerland', 'Ukraine', 'United Kingdom'
    ]
};

function applyLoadedParticipants(names) {
    const oldCurrentContestants = state.contestantLists.currentContestants || [];
    state.currentContestants = names;
    state.contestantLists.currentContestants = names;

    const filteredOld = (state.contestantLists.oldContestants || []).filter(c => !names.includes(c));
    const nonParticipants = oldCurrentContestants.filter(c => !names.includes(c));
    state.oldContestants = [...new Set([...filteredOld, ...nonParticipants])];
    state.contestantLists.oldContestants = state.oldContestants;

    createCountryTable('currentContestants', state.contestantLists.currentContestants);
    createCountryTable('oldContestants', state.contestantLists.oldContestants);
    applyCountryFilter();
    updateAQCheckboxStatus();
}

async function loadParticipants() {
    const yearRaw = document.getElementById('participantsYear')?.value || '';
    const year = parseInt(yearRaw, 10);
    if (Number.isNaN(year) || year < 1956 || year > 2100) {
        showToast('Please enter a valid Eurovision year (1956–2100).', 'warning');
        return;
    }
    if (BUILTIN_YEAR_ROSTERS[year]) {
        applyLoadedParticipants([...BUILTIN_YEAR_ROSTERS[year]]);
        return;
    }
    try {
        const [contestDataResponse, countriesResponse] = await Promise.all([
            fetch('https://raw.githubusercontent.com/josago97/EurovisionDataset/main/dataset/eurovision.json'),
            fetch('https://raw.githubusercontent.com/josago97/EurovisionDataset/main/dataset/countries.json')
        ]);

        if (!contestDataResponse.ok || !countriesResponse.ok) {
            throw new Error('Network response was not ok');
        }

        const contestData = await contestDataResponse.json();
        const countriesMap = await countriesResponse.json();
        const contest = contestData.find(c => parseInt(c.year, 10) === year);

        if (!contest) {
            if (BUILTIN_YEAR_ROSTERS[year]) {
                applyLoadedParticipants([...BUILTIN_YEAR_ROSTERS[year]]);
                return;
            }
            const years = contestData.map(c => parseInt(c.year, 10)).filter(n => !Number.isNaN(n));
            const maxYear = years.length ? Math.max(...years) : 2024;
            throw new Error(`No data found for year ${year} (dataset covers 1956–${maxYear}, plus built-in 2025 & 2026).`);
        }

        const names = contest.contestants.map(contestant => {
            const code = String(contestant.country || '').toLowerCase();
            const name = countriesMap[contestant.country] || countriesMap[code] || contestant.country;
            if (name && code && !state.countryCodeMapData[name]) {
                state.countryCodeMapData[name] = code;
            }
            return name;
        });

        applyLoadedParticipants(names);
    } catch (error) {
        if (BUILTIN_YEAR_ROSTERS[year]) {
            applyLoadedParticipants([...BUILTIN_YEAR_ROSTERS[year]]);
            return;
        }
        console.error('Error loading participants:', error);
        showToast(`Could not load participants for ${year}: ${error.message}`, 'error');
    }
}

function makeId(length) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let result = '';
    for (let i = 0; i < length; i++) {
        result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
}

function snapshotTableInputs(containerId) {
    const snapshot = new Map();
    const container = document.getElementById(containerId);
    if (!container) return snapshot;
    container.querySelectorAll('.country-checkbox').forEach(cb => {
        const td = cb.closest('td');
        if (!td) return;
        snapshot.set(cb.value, {
            checked: cb.checked,
            isAQ: Boolean(td.querySelector('.aq-checkbox')?.checked),
            juryOdds: td.querySelector('.jury-odds-input')?.value ?? '100',
            teleOdds: td.querySelector('.tele-odds-input')?.value ?? '100',
            genre: td.querySelector('.genre-select')?.value ?? '',
            genreEdited: td.querySelector('.genre-select')?.dataset.userEdited ?? '0',
            scenography: td.querySelector('.scenography-select')?.value ?? '',
            scenoEdited: td.querySelector('.scenography-select')?.dataset.userEdited ?? '0',
            songTitle: td.querySelector('.song-title-input')?.value ?? '',
            artistName: td.querySelector('.artist-name-input')?.value ?? '',
            language: td.querySelector('.language-select')?.value ?? ''
        });
    });
    return snapshot;
}

function restoreTableInputs(containerId, snapshot) {
    if (!snapshot || snapshot.size === 0) return;
    const container = document.getElementById(containerId);
    if (!container) return;
    container.querySelectorAll('.country-checkbox').forEach(cb => {
        const saved = snapshot.get(cb.value);
        if (!saved) return;
        cb.checked = saved.checked;
        const td = cb.closest('td');
        if (!td) return;
        const aqCb = td.querySelector('.aq-checkbox');
        if (aqCb) aqCb.checked = saved.isAQ;
        const juryIn = td.querySelector('.jury-odds-input');
        if (juryIn) juryIn.value = saved.juryOdds;
        const teleIn = td.querySelector('.tele-odds-input');
        if (teleIn) teleIn.value = saved.teleOdds;
        const genreSel = td.querySelector('.genre-select');
        if (genreSel && saved.genre) {
            genreSel.value = saved.genre;
            genreSel.dataset.userEdited = saved.genreEdited ?? '0';
        }
        const scenoSel = td.querySelector('.scenography-select');
        if (scenoSel && saved.scenography) {
            scenoSel.value = saved.scenography;
            scenoSel.dataset.userEdited = saved.scenoEdited ?? '0';
        }
        const songIn = td.querySelector('.song-title-input');
        if (songIn) songIn.value = saved.songTitle;
        const artistIn = td.querySelector('.artist-name-input');
        if (artistIn) artistIn.value = saved.artistName;
        const langSel = td.querySelector('.language-select');
        if (langSel) langSel.value = saved.language;
    });
}

export function rebuildCustomTable() {
    const snapshot = snapshotTableInputs('customContestants');
    state.contestantLists.customContestants = state.customContestants;
    createCountryTable('customContestants', state.customContestants);
    restoreTableInputs('customContestants', snapshot);
    applyCountryFilter();
    updateAQCheckboxStatus();
}

export function initContestants() {
    if (eventsBound) return;
    eventsBound = true;

    document.getElementById('loadParticipantsButton')?.addEventListener('click', loadParticipants);
    document.getElementById('countrySearch')?.addEventListener('input', applyCountryFilter);

    document.getElementById('enablePlayerVoteCheckbox')?.addEventListener('change', (e) => {
        state.playerVote.enabled = e.target.checked;
        syncPlayerVoteUI();
        notifyAutosave();
    });

    document.getElementById('playerVoteAs')?.addEventListener('change', (e) => {
        state.playerVote.voteAs = e.target.value;
        syncPlayerVoteUI();
        notifyAutosave();
    });

    document.getElementById('playerVoteMode')?.addEventListener('change', (e) => {
        state.playerVote.mode = e.target.value;
        syncPlayerVoteUI();
        notifyAutosave();
    });

    document.getElementById('fillPlayerVotesBtn')?.addEventListener('click', () => {
        const selectedNames = getSelectedCountryNames();
        const excluded = state.playerVote.voteAs !== '__GUEST__' ? state.playerVote.voteAs : null;
        const pool = selectedNames.filter(n => n !== excluded);
        ['jury', 'tele'].forEach(ballot => {
            const used = new Set(state.playerVote[ballot].filter(Boolean));
            const remaining = utils.shuffleArray(pool.filter(n => !used.has(n)));
            let rIdx = 0;
            for (let i = 0; i < 10; i++) {
                if (!state.playerVote[ballot][i] && rIdx < remaining.length) {
                    state.playerVote[ballot][i] = remaining[rIdx++];
                }
            }
        });
        syncPlayerVoteUI();
        notifyAutosave();
    });

    document.getElementById('clearPlayerVotesBtn')?.addEventListener('click', () => {
        state.playerVote.jury = Array(10).fill('');
        state.playerVote.tele = Array(10).fill('');
        syncPlayerVoteUI();
        notifyAutosave();
    });

    document.getElementById('randomizeGenresButton')?.addEventListener('click', () => randomizeGenres());
    document.getElementById('randomizeScenographiesButton')?.addEventListener('click', () => randomizeScenographies());
    document.getElementById('randomizeGenreLikeabilityButton')?.addEventListener('click', randomizeGenreLikeability);
    document.getElementById('randomizeScenographyLikeabilityButton')?.addEventListener('click', randomizeScenographyLikeability);

    document.getElementById('randomizeJuryButton')?.addEventListener('click', () => {
        const { minOdds, maxOdds, maxDifference } = getOddsBounds();
        document.querySelectorAll('.odds-inputs').forEach(container => {
            const juryInput = container.querySelector('.jury-odds-input');
            const teleOdds = parseInt(container.querySelector('.tele-odds-input').value, 10) || 100;
            juryInput.value = getRandomOdds(minOdds, maxOdds, teleOdds, maxDifference);
        });
    });

    document.getElementById('randomizeTeleButton')?.addEventListener('click', () => {
        const { minOdds, maxOdds, maxDifference } = getOddsBounds();
        document.querySelectorAll('.odds-inputs').forEach(container => {
            const teleInput = container.querySelector('.tele-odds-input');
            const juryOdds = parseInt(container.querySelector('.jury-odds-input').value, 10) || 100;
            teleInput.value = getRandomOdds(minOdds, maxOdds, juryOdds, maxDifference);
        });
    });

    document.getElementById('randomizeButton')?.addEventListener('click', () => {
        const { minOdds, maxOdds, maxDifference } = getOddsBounds();
        document.querySelectorAll('.odds-inputs').forEach(container => {
            const juryInput = container.querySelector('.jury-odds-input');
            const teleInput = container.querySelector('.tele-odds-input');
            const baseOdds = Math.floor(Math.random() * (maxOdds - minOdds + 1)) + minOdds;
            juryInput.value = baseOdds;
            teleInput.value = getRandomOdds(minOdds, maxOdds, baseOdds, maxDifference);
        });
    });

    document.getElementById('defaultOddsButton')?.addEventListener('click', () => {
        document.querySelectorAll('.jury-odds-input, .tele-odds-input').forEach(input => {
            input.value = 100;
        });
    });

    const buttonToTableMap = {
        selectAllRestOfEurope: ['restEuropeContestants', true],
        unselectAllRestOfEurope: ['restEuropeContestants', false],
        selectAllNorthAmerica: ['northAmericaContestants', true],
        unselectAllNorthAmerica: ['northAmericaContestants', false],
        selectAllSouthAmerica: ['southAmericaContestants', true],
        unselectAllSouthAmerica: ['southAmericaContestants', false],
        selectAllAfrica: ['africaContestants', true],
        unselectAllAfrica: ['africaContestants', false],
        selectAllAsia: ['asiaContestants', true],
        unselectAllAsia: ['asiaContestants', false],
        selectAllOceania: ['oceaniaContestants', true],
        unselectAllOceania: ['oceaniaContestants', false],
        selectAllCurrent: ['currentContestants', true],
        unselectAllCurrent: ['currentContestants', false],
        selectAllOld: ['oldContestants', true],
        unselectAllOld: ['oldContestants', false],
        selectAllCustom: ['customContestants', true],
        unselectAllCustom: ['customContestants', false]
    };

    Object.entries(buttonToTableMap).forEach(([buttonId, [tableId, checked]]) => {
        document.getElementById(buttonId)?.addEventListener('click', () => {
            document.querySelectorAll(`#${tableId} .country-checkbox`).forEach(cb => {
                cb.checked = checked;
            });
            updateAQCheckboxStatus();
        });
    });

    document.getElementById('add_contestant')?.addEventListener('click', () => {
        const nameEl = document.getElementById('custom_name');
        const codeEl = document.getElementById('custom_code');
        const flagEl = document.getElementById('custom_flag');

        const rawName = (nameEl?.value || '').trim().substring(0, 50);
        const conName = rawName || (String(Date.now()) + Math.floor(Math.random() * 10000));

        if (state.customContestants.includes(conName)) {
            showToast(`"${conName}" already exists in Custom Contestants.`, 'warning');
            return;
        }

        const rawCode = utils.sanitizeCssIdent((codeEl?.value || '').trim().toLowerCase());
        let conCode = rawCode || makeId(4);
        const rawFlag = (flagEl?.value || '').trim();
        const safeFlag = utils.sanitizeImageUrl(rawFlag);

        if (rawFlag && !safeFlag) {
            showToast('Flag URL must start with https://, http://, or data:image/ and contain no quotes or parentheses.', 'error');
            return;
        }

        if (safeFlag) {
            const builtInCodes = new Set(Object.values(state.countryCodeMapData || {}));
            const usedCustomCodes = new Set(
                Object.entries(state.customcountryCodeMap || {})
                    .filter(([n]) => Boolean(state.customFlagMap[n]))
                    .map(([, c]) => c)
            );
            if (builtInCodes.has(conCode) || usedCustomCodes.has(conCode)) {
                conCode = `custom-${conCode}-${makeId(4)}`;
            }
        }

        state.customContestants.push(conName);
        state.customcountryCodeMap[conName] = conCode;
        if (safeFlag) {
            state.customFlagMap[conName] = safeFlag;
            utils.addCustomFlagCSS(conCode, safeFlag);
        }

        if (nameEl) nameEl.value = '';
        if (codeEl) codeEl.value = '';
        if (flagEl) flagEl.value = '';
        rebuildCustomTable();
        notifyCustomSync();
        notifyAutosave();
    });

    document.getElementById('export_custom')?.addEventListener('click', async () => {
        const flagsByIndex = state.customContestants.map(name => state.customFlagMap[name] || '');
        const payload = JSON.stringify([state.customContestants, state.customcountryCodeMap, flagsByIndex]);
        try {
            await navigator.clipboard.writeText(payload);
            showToast("Custom contestants exported and copied to your clipboard.", 'success');
        } catch {
            await showPrompt({
                title: 'Export Custom Contestants',
                message: 'Copy this JSON backup so you can restore your custom contestants later.',
                defaultValue: payload,
                multiline: true,
                readOnly: true,
                confirmText: 'Done'
            });
        }
    });

    document.getElementById('import_custom')?.addEventListener('click', async () => {
        const str = await showPrompt({
            title: 'Import Custom Contestants',
            message: 'Paste your exported custom contestants JSON below. Existing entries with the same name will not be overwritten.',
            placeholder: '[["My Country"], {"My Country": "mc"}, [""]]',
            multiline: true,
            confirmText: 'Import'
        });
        if (str === null || str.trim() === '') return;

        let saveList;
        try {
            saveList = JSON.parse(str);
        } catch (err) {
            showToast(`Could not import: invalid JSON (${err.message}).`, 'error');
            return;
        }

        if (!Array.isArray(saveList) || saveList.length < 3 ||
            !Array.isArray(saveList[0]) || typeof saveList[1] !== 'object' || saveList[1] === null || !Array.isArray(saveList[2])) {
            showToast('Could not import: unexpected data shape. Expected [names[], codeMap{}, flagUrls[]].', 'error');
            return;
        }

        const [names, codeMap, flagUrls] = saveList;
        names.forEach((rawName, i) => {
            const name = String(rawName || '').trim().substring(0, 50);
            if (!name || state.customContestants.includes(name)) return;
            const code = utils.sanitizeCssIdent(codeMap[rawName] || codeMap[name] || makeId(4)) || makeId(4);
            const flagUrl = utils.sanitizeImageUrl(flagUrls[i] || '');
            state.customContestants.push(name);
            state.customcountryCodeMap[name] = code;
            if (flagUrl) {
                state.customFlagMap[name] = flagUrl;
                utils.addCustomFlagCSS(code, flagUrl);
            }
        });

        rebuildCustomTable();
        notifyCustomSync();
        notifyAutosave();
        showToast('Custom contestants imported!', 'success');
    });

    window.ESC = Object.assign(window.ESC || {}, {
        contestants: {
            renderAllTables,
            createCountryTable,
            updateAQCheckboxStatus,
            syncAutoQualifiersState,
            syncPlayerVoteUI,
            buildLikeabilityUI,
            updateGenreLikeabilityUI,
            updateScenographyLikeabilityUI,
            randomizeGenres,
            randomizeScenographies,
            applyCountryFilter,
            rebuildCustomTable
        }
    });
}
