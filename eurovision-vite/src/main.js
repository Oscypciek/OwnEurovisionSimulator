import { state, initState, loadData } from './state.js';
import { showToast, showConfirm } from './ui-dialogs.js';
import { initFestive } from './festive.js';
import { initAuth } from './auth.js';
import {
    initAccountUI,
    notifyCustomContestantsChanged,
    createSaveHistoryButton,
    maybeAutoSaveSimulation
} from './account-ui.js';
import {
    initCommunity,
    closeCommunityView,
    isCommunityViewOpen,
    registerThemeApplier,
    registerThemePreviewer
} from './community.js';
import { initThemeStudio, applyStudioTheme, previewCommunityTheme } from './theme-studio.js';
import { saveResult, computeExtendedStats, initSecretStats } from './leaderboard.js';
import {
    initContestants,
    renderAllTables,
    buildLikeabilityUI,
    updateAQCheckboxStatus,
    syncAutoQualifiersState,
    randomizeGenres,
    randomizeScenographies,
    applyCountryFilter,
    updateGenreLikeabilityUI,
    updateScenographyLikeabilityUI,
    rebuildCustomTable,
    setCustomSyncHandler
} from './contestants.js';
import { calculateGenreBonus, generateVotingResults, runContest, tiebreaker } from './voting.js';
import {
    initResults,
    displayFinalResults,
    displaySemiFinals,
    refreshExportButtons
} from './results.js';
import { initDynamicVoting, cancelActiveAnimations } from './dynamic-voting.js';
import { initScenarios, clearAutosave, collectScenarioData, applyScenarioData } from './scenarios.js';

// Landing mode chooser vs direct simulator entry (redirect fan-contest deep links immediately)
const initialHash = location.hash || '';
if (initialHash.startsWith('#contest=')) {
    location.replace(`fan-contest.html${initialHash}`);
} else {
    initState();
    initFestive();
    initAuth();
    initSecretStats();
    initContestants();
    setCustomSyncHandler(notifyCustomContestantsChanged);
    initResults();
    initDynamicVoting();
    initScenarios();

    const generateButton = document.getElementById('generateButton');
    const resetButton = document.getElementById('resetButton');
    const semiFinal1Button = document.getElementById('semiFinal1Button');
    const semiFinal2Button = document.getElementById('semiFinal2Button');
    const finaleButton = document.getElementById('finaleButton');
    const simulateButton = document.getElementById('simulateButton');
    const simulateSemiDrawButton = document.getElementById('simulateSemiDrawButton');
    const dynamicVotingButton = document.getElementById('dynamicVotingButton');
    const dynamicESCVotingButton = document.getElementById('dynamicESCVotingButton');
    const resultsDiv = document.getElementById('results');
    const chartContainer = document.getElementById('chartContainer');
    const dynamicVotingArea = document.getElementById('dynamicVotingArea');

    document.getElementById('votingSystem')?.addEventListener('change', (e) => {
        state.selectedVotingSystem = e.target.value;
    });

    document.getElementById('includeRotwCheckbox')?.addEventListener('change', (e) => {
        state.includeROTW = e.target.checked;
    });

    document.getElementById('simulateRunningOrderCheckbox')?.addEventListener('change', (e) => {
        state.simulateRunningOrder = e.target.checked;
    });

    function clearBroadcastHub() {
        if (document.getElementById('broadcastReadyHub') && resultsDiv) {
            resultsDiv.innerHTML = '';
        }
    }

    function renderBroadcastHub(countryCount, hasSemiFinals) {
        if (!resultsDiv) return;
        resultsDiv.innerHTML = '';

        const hub = document.createElement('div');
        hub.id = 'broadcastReadyHub';

        const heading = document.createElement('h2');
        heading.className = 'results-headline';
        heading.textContent = 'Contest Ready — Results Hidden';

        const status = document.createElement('p');
        status.className = 'text-muted mb-3';
        status.textContent = hasSemiFinals
            ? `${countryCount} countries simulated — 2 Semi-Finals + Grand Final ready. Results are hidden to prevent spoilers.`
            : `${countryCount} countries simulated — Grand Final ready. Results are hidden to prevent spoilers.`;

        const primaryRow = document.createElement('div');
        primaryRow.className = 'd-flex flex-wrap gap-2 mb-3';

        const makeActionBtn = (label, className, iconClass, onClick) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = className;
            btn.innerHTML = `<i class="bi ${iconClass}" aria-hidden="true"></i>${label}`;
            btn.addEventListener('click', onClick);
            return btn;
        };

        const secondaryRow = document.createElement('div');
        secondaryRow.className = 'd-flex flex-wrap align-items-center gap-2 pt-3';
        secondaryRow.style.borderTop = '1px solid var(--border-subtle)';

        const spoilerLabel = document.createElement('span');
        spoilerLabel.className = 'text-muted small fw-semibold me-1';
        spoilerLabel.textContent = 'Spoilers — View Tables:';
        secondaryRow.appendChild(spoilerLabel);

        if (hasSemiFinals) {
            primaryRow.append(
                makeActionBtn('Simulate Semi-Final Draw', 'btn btn-primary', 'bi-shuffle', () => {
                    clearBroadcastHub();
                    simulateSemiDrawButton?.click();
                }),
                makeActionBtn('Reveal Semi-Final Qualifiers', 'btn btn-primary', 'bi-tv', () => {
                    clearBroadcastHub();
                    simulateButton?.click();
                }),
                makeActionBtn('Watch Grand Final (ESC Voting)', 'btn btn-warning', 'bi-music-note-beamed', () => {
                    clearBroadcastHub();
                    dynamicESCVotingButton?.click();
                })
            );

            secondaryRow.append(
                makeActionBtn('Semi-Final 1 Results', 'btn btn-sm btn-outline-secondary', 'bi-table', () => {
                    clearBroadcastHub();
                    semiFinal1Button?.click();
                }),
                makeActionBtn('Semi-Final 2 Results', 'btn btn-sm btn-outline-secondary', 'bi-table', () => {
                    clearBroadcastHub();
                    semiFinal2Button?.click();
                }),
                makeActionBtn('Grand Final Results', 'btn btn-sm btn-outline-secondary', 'bi-trophy-fill', () => {
                    clearBroadcastHub();
                    finaleButton?.click();
                })
            );
        } else {
            primaryRow.append(
                makeActionBtn('Watch ESC Voting', 'btn btn-warning', 'bi-music-note-beamed', () => {
                    clearBroadcastHub();
                    dynamicESCVotingButton?.click();
                }),
                makeActionBtn('Watch Classic Final Voting', 'btn btn-primary', 'bi-mic-fill', () => {
                    clearBroadcastHub();
                    dynamicVotingButton?.click();
                })
            );

            secondaryRow.append(
                makeActionBtn('Show Final Results (Spoilers)', 'btn btn-sm btn-outline-secondary', 'bi-trophy-fill', () => {
                    clearBroadcastHub();
                    finaleButton?.click();
                })
            );
        }

        if (state.finalResults && state.finalResults.results) {
            secondaryRow.appendChild(createSaveHistoryButton(state.finalResults, 'btn btn-sm btn-outline-primary'));
        }

        hub.append(heading, status, primaryRow, secondaryRow);
        resultsDiv.appendChild(hub);
        state.activeExportTarget = null;
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    generateButton?.addEventListener('click', () => {
        const activeAQSet = syncAutoQualifiersState();
        const selectedCountries = Array.from(document.querySelectorAll('.selection-table .country-checkbox:checked'))
            .map(checkbox => {
                const containerDiv = checkbox.closest('.checkbox-container');
                const tdElement = checkbox.closest('td');
                const juryRaw = parseInt(tdElement.querySelector('.jury-odds-input')?.value, 10);
                const teleRaw = parseInt(tdElement.querySelector('.tele-odds-input')?.value, 10);
                const juryOdds = Number.isNaN(juryRaw) ? 100 : Math.min(500, Math.max(1, juryRaw));
                const teleOdds = Number.isNaN(teleRaw) ? 100 : Math.min(500, Math.max(1, teleRaw));
                const aqCb = containerDiv?.querySelector('.aq-checkbox');
                const isAQ = Boolean((aqCb && !aqCb.disabled && aqCb.checked) || activeAQSet.has(checkbox.value));
                const genre = tdElement.querySelector('.genre-select')?.value || 'Pop';
                const scenography = tdElement.querySelector('.scenography-select')?.value || 'Minimal';
                const songTitle = tdElement.querySelector('.song-title-input')?.value.trim() || '';
                const artistName = tdElement.querySelector('.artist-name-input')?.value.trim() || '';
                const language = tdElement.querySelector('.language-select')?.value || '';
                return { name: checkbox.value, juryOdds, teleOdds, isAQ, genre, scenography, songTitle, artistName, language };
            });

        if (selectedCountries.length < 11 || selectedCountries.length > 50) {
            showToast('Please select between 11 and 50 countries.', 'warning');
            return;
        }

        const autoQualifiers = selectedCountries.filter(country => country.isAQ);
        if (autoQualifiers.length > 10) {
            showToast('You can select a maximum of 10 auto-qualifiers.', 'warning');
            return;
        }

        cancelActiveAnimations();
        if (dynamicVotingArea) dynamicVotingArea.innerHTML = '';
        if (chartContainer) {
            chartContainer.innerHTML = '';
            chartContainer.style.display = 'none';
        }
        document.getElementById('simulationArea')?.remove();
        document.querySelector('.draw-simulation')?.remove();
        state.currentSemiFinal = 1;

        const genreBonuses = calculateGenreBonus(selectedCountries);
        resultsDiv.innerHTML = '<div class="text-center my-4"><div class="spinner-border" style="color: var(--accent);" role="status"><span class="visually-hidden">Loading…</span></div><p class="text-muted mt-2 mb-0">Generating results…</p></div>';

        requestAnimationFrame(() => {
            const hasSemiFinals = selectedCountries.length > 26;
            if (hasSemiFinals) {
                const loadBtn = document.getElementById('loadParticipantsButton');
                if (loadBtn) loadBtn.style.display = 'none';
                const yearInput = document.getElementById('participantsYear');
                const yearLabel = document.querySelector("label[for='participantsYear']");
                if (yearInput) yearInput.style.display = 'none';
                if (yearLabel) yearLabel.style.display = 'none';

                const contestResults = runContest(selectedCountries, genreBonuses);
                state.semiFinal1Results = contestResults.semiFinal1;
                state.semiFinal2Results = contestResults.semiFinal2;
                state.finalResults = contestResults.finalResults;

                semiFinal1Button.disabled = false;
                semiFinal2Button.disabled = false;
                semiFinal1Button.classList.add('btn-pink');
                semiFinal2Button.classList.add('btn-pink');
                simulateButton.disabled = false;
                simulateSemiDrawButton.disabled = false;
            } else {
                const contestResults = generateVotingResults(selectedCountries, null, genreBonuses);
                state.semiFinal1Results = null;
                state.semiFinal2Results = null;
                state.finalResults = contestResults;

                semiFinal1Button.disabled = true;
                semiFinal2Button.disabled = true;
                semiFinal1Button.classList.remove('btn-pink');
                semiFinal2Button.classList.remove('btn-pink');
                simulateButton.disabled = true;
                simulateSemiDrawButton.disabled = true;
            }

            const settingsCard = document.querySelector('#settingsRow .settings-card');
            if (settingsCard) settingsCard.style.display = 'none';

            finaleButton.disabled = false;
            dynamicESCVotingButton.disabled = false;
            dynamicVotingButton.disabled = false;
            state.currentSimSavedHistoryId = null;
            refreshExportButtons();

            renderBroadcastHub(selectedCountries.length, hasSemiFinals);
            maybeAutoSaveSimulation(state.finalResults);

            // Save winner + extended stats to leaderboard (non-blocking)
            const results = state.finalResults.results;
            const competing = Object.keys(results).filter(c => results[c].isCompeting);
            if (competing.length > 0) {
                const sortedWinners = [...competing].sort((a, b) => tiebreaker(results[a], results[b]));
                const winner = sortedWinners[0];
                const extStats = computeExtendedStats(results, competing);
                saveResult(winner, selectedCountries.length, state.selectedVotingSystem, extStats);
            }
        });
    });

    semiFinal1Button?.addEventListener('click', () => {
        if (!state.semiFinal1Results) {
            showToast('Please generate a 27+ country contest first.', 'warning');
            return;
        }
        clearBroadcastHub();
        displaySemiFinals(state.semiFinal1Results, 'Semi-Final 1');
    });

    semiFinal2Button?.addEventListener('click', () => {
        if (!state.semiFinal2Results) {
            showToast('Please generate a 27+ country contest first.', 'warning');
            return;
        }
        clearBroadcastHub();
        displaySemiFinals(state.semiFinal2Results, 'Semi-Final 2');
    });

    finaleButton?.addEventListener('click', () => {
        if (!state.finalResults || !state.finalResults.results) {
            showToast('Please generate the contest results first.', 'warning');
            return;
        }
        displayFinalResults(state.finalResults);
    });

    resetButton?.addEventListener('click', async () => {
        const hasSelected = document.querySelectorAll('.selection-table .country-checkbox:checked').length > 0;
        const hasResults = Boolean(state.finalResults || state.semiFinal1Results || state.semiFinal2Results);
        if (hasSelected || hasResults) {
            const ok = await showConfirm({
                title: 'Reset Contest Setup?',
                message: 'This will clear all selected countries, custom odds, song entries, and generated results.',
                confirmText: 'Reset All',
                danger: true
            });
            if (!ok) return;
        }

        cancelActiveAnimations();

        document.querySelectorAll('.country-checkbox, .aq-checkbox').forEach(cb => {
            cb.checked = false;
            if (cb.classList.contains('aq-checkbox')) cb.disabled = true;
        });

        document.querySelectorAll('.jury-odds-input, .tele-odds-input').forEach(input => { input.value = 100; });
        document.querySelectorAll('.genre-select').forEach(select => { select.dataset.userEdited = '0'; });
        document.querySelectorAll('.scenography-select').forEach(select => { select.dataset.userEdited = '0'; });
        randomizeGenres();
        randomizeScenographies();
        document.querySelectorAll('.song-title-input, .artist-name-input').forEach(input => { input.value = ''; });
        document.querySelectorAll('.language-select').forEach(select => { select.selectedIndex = 0; });

        const countrySearch = document.getElementById('countrySearch');
        if (countrySearch) countrySearch.value = '';
        applyCountryFilter();

        state.genres.forEach(genre => { state.genreLikeability[genre] = 3; });
        updateGenreLikeabilityUI();

        state.scenographies.forEach(sceno => { state.scenographyLikeability[sceno] = 3; });
        updateScenographyLikeabilityUI();

        document.getElementById('minOdds').value = 1;
        document.getElementById('maxOdds').value = 500;
        document.getElementById('maxOddsDifference').value = 75;
        document.getElementById('revealTime').value = 10;
        document.getElementById('votingSystem').value = 'current';
        state.selectedVotingSystem = 'current';

        state.includeROTW = false;
        state.simulateRunningOrder = false;
        state.playerVote = {
            enabled: false,
            voteAs: '__GUEST__',
            mode: 'both',
            jury: Array(10).fill(''),
            tele: Array(10).fill('')
        };
        const rotwEl = document.getElementById('includeRotwCheckbox');
        if (rotwEl) rotwEl.checked = false;
        const roEl = document.getElementById('simulateRunningOrderCheckbox');
        if (roEl) roEl.checked = false;
        const pvCheck = document.getElementById('enablePlayerVoteCheckbox');
        if (pvCheck) pvCheck.checked = false;
        const pvMode = document.getElementById('playerVoteMode');
        if (pvMode) pvMode.value = 'both';
        clearAutosave();

        resultsDiv.innerHTML = '';
        dynamicVotingArea.innerHTML = '';
        document.querySelectorAll('.semi-final-charts, #chartContainer').forEach(container => {
            container.innerHTML = '';
            container.style.display = 'none';
        });
        document.querySelectorAll('#simulationArea').forEach(area => area.remove());
        showToast('Contest setup reset.', 'info');
        document.querySelector('.draw-simulation')?.remove();

        state.semiFinal1Results = null;
        state.semiFinal2Results = null;
        state.finalResults = null;
        state.currentSemiFinal = 1;
        state.activeExportTarget = null;
        state.currentSimSavedHistoryId = null;

        generateButton.disabled = false;
        semiFinal1Button.disabled = true;
        semiFinal2Button.disabled = true;
        finaleButton.disabled = true;
        simulateButton.disabled = true;
        dynamicVotingButton.disabled = true;
        dynamicESCVotingButton.disabled = true;
        simulateSemiDrawButton.disabled = true;
        semiFinal1Button.classList.remove('btn-pink');
        semiFinal2Button.classList.remove('btn-pink');
        refreshExportButtons();

        const settingsCard = document.querySelector('#settingsRow .settings-card');
        if (settingsCard) settingsCard.style.display = 'block';

        const loadBtn = document.getElementById('loadParticipantsButton');
        if (loadBtn) loadBtn.style.display = '';
        const yearInput = document.getElementById('participantsYear');
        if (yearInput) yearInput.style.display = '';
        const yearLabel = document.querySelector("label[for='participantsYear']");
        if (yearLabel) yearLabel.style.display = '';

        window.scrollTo(0, 0);
        updateAQCheckboxStatus();
    });

    function openDynamicModal(modalId) {
        const el = document.getElementById(modalId);
        if (!el) return;
        if (typeof window.bootstrap !== 'undefined' && window.bootstrap.Modal) {
            new window.bootstrap.Modal(el).show();
            return;
        }
        // Fallback when Bootstrap JS CDN is unavailable
        el.classList.add('show');
        el.style.display = 'block';
        el.removeAttribute('aria-hidden');
        el.querySelectorAll('[data-bs-dismiss="modal"]').forEach(btn => {
            btn.addEventListener('click', () => {
                el.classList.remove('show');
                el.style.display = 'none';
            }, { once: true });
        });
    }

    // Help / What's New Modals
    document.getElementById('instructionsButton')?.addEventListener('click', () => {
        const instructionsHTML = `
        <div class="modal fade" id="instructionsModal" tabindex="-1" aria-labelledby="instructionsModalLabel" aria-hidden="true">
            <div class="modal-dialog modal-lg">
                <div class="modal-content">
                    <div class="modal-header">
                        <h5 class="modal-title" id="instructionsModalLabel">Eurovision Simulator Instructions</h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
                    </div>
                    <div class="modal-body">
                        <h6>Welcome to the Eurovision Song Contest Simulator!</h6>
                        <p>This simulator allows you to create and run your own Eurovision-style contest. Here's what you can do:</p>
                        <ol>
                            <li><strong>Select Participating Countries:</strong> Choose between 11 and 50 countries across Eurovision, world regions, or your own custom contestants.</li>
                            <li><strong>Set Odds:</strong> Adjust Jury and Televoting odds for each country (lower is better).</li>
                            <li><strong>Assign Genres &amp; Scenographies:</strong> Pick a genre, staging style, and optional song title, artist, and language.</li>
                            <li><strong>Auto-Qualifiers:</strong> Mark up to 10 countries as auto-qualifiers (available with 27+ countries selected).</li>
                            <li><strong>Likeability Settings:</strong> Rate how well-liked each genre and scenography is (1 = Least Liked, 5 = Most Liked).</li>
                            <li><strong>Generate Results:</strong> Click <em>GENERATE</em> to simulate semi-finals (27+ countries) and the Grand Final.</li>
                            <li><strong>View Charts &amp; Live Simulations:</strong> Inspect full voting charts, run the Semi-Final Draw, Qualifier Reveal, Final Voting, or full ESC Split Scoreboard.</li>
                            <li><strong>Save, Share &amp; Export:</strong> Save scenarios as JSON, generate shareable URLs, or export Final results as CSV/PNG.</li>
                        </ol>
                    </div>
                    <div class="modal-footer">
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Close</button>
                    </div>
                </div>
            </div>
        </div>`;

        document.getElementById('instructionsModal')?.remove();
        document.body.insertAdjacentHTML('beforeend', instructionsHTML);
        openDynamicModal('instructionsModal');
    });

    document.getElementById('whatsNewButton')?.addEventListener('click', () => {
        const whatsNewHTML = `
        <div class="modal fade" id="whatsNewModal" tabindex="-1" aria-labelledby="whatsNewModalLabel" aria-hidden="true">
            <div class="modal-dialog modal-lg">
                <div class="modal-content">
                    <div class="modal-header">
                        <h5 class="modal-title" id="whatsNewModalLabel">Eurovision Simulator - Version 2.0.0 Updates!</h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
                    </div>
                    <div class="modal-body">
                        <div class="alert alert-info" role="alert">
                            <strong>Welcome to v2.0.0 — Accounts, Community Hub &amp; Theme Studio!</strong><br>
                            Originally created by <strong>u/Successful_Sky7328</strong>, maintained and expanded by <strong>u/alexsemilos</strong>. Guest mode remains 100% free and unrestricted while optional accounts unlock cloud sync, Community Hub, and custom themes!
                        </div>
                        <h6>Version 2.0.0 (by u/alexsemilos) <span class="badge bg-primary">MAJOR COMMUNITY &amp; STUDIO RELEASE</span></h6>
                        <ul>
                            <li><strong>Optional Accounts &amp; One-Click OAuth (Discord / Google):</strong>
                                <ul>
                                    <li>Sign in with Discord, Google, or password to sync your Cloud Scenarios, Custom Contestants, Simulation History, Personal Hall of Fame stats, and Fan Contests across devices.</li>
                                </ul>
                            </li>
                            <li><strong>Community Hub, Hall of Fame &amp; Public Profiles:</strong>
                                <ul>
                                    <li>Browse Trending, Following, and Newest public scenarios, saved Grand Final results, and published themes — clone any scenario directly into Classic Simulator with 1 click, follow creators, and explore the unified Global Countries &amp; Top Creators Hall of Fame.</li>
                                </ul>
                            </li>
                            <li><strong>Theme &amp; Layout Studio (with Custom Backgrounds):</strong>
                                <ul>
                                    <li>Customize colors, safe Google Fonts, card styles (Flat/Frosted/Neon), table density, Command Bar docking (Top / Left Sidebar / Bottom Dock), section ordering, column swap, and custom background images (URL or auto-compressed upload with tint &amp; blur).</li>
                                </ul>
                            </li>
                            <li><strong>Account-Integrated Fan Contests &amp; Smooth FLIP Live Voting:</strong>
                                <ul>
                                    <li>Signed-in hosts manage Fan Contests without re-entering passcodes, participants vote across devices without tracking voter codes, public cards display <em>Hosted by @username</em>, and live scoreboards feature smooth FLIP row glides with staggered 1→10 + 12-point count-up animations.</li>
                                </ul>
                            </li>
                        </ul>
                        <hr>
                        <h6>Version 1.5.0 (by u/alexsemilos) <span class="badge bg-warning text-dark">FAN CONTEST MODE (BETA) &amp; FIXES!</span></h6>
                        <ul>
                            <li><strong>&lt;NEW FEATURE (BETA)&gt; Community Fan Contest Mode:</strong>
                                <ul>
                                    <li><strong>Real-Song Editions (No Account Needed)</strong> - host or join real-song contests on a dedicated page (<code>fan-contest.html</code>) using a simple 6-character invite code.</li>
                                    <li><strong>YouTube Submissions &amp; Built-In Player</strong> - claim an available country, submit a YouTube song link, listen via embedded player or 1-click full YouTube playlist, and cast official 12–1 ballots.</li>
                                    <li><strong>Host Controls &amp; Recovery Codes</strong> - approve/reject pending entries against trolls, set a custom Host Passcode (or auto-generated code) to recover management access across browsers, and run the final <em>ESC Voting</em> / <em>Final Voting</em> reveal from real votes.</li>
                                </ul>
                            </li>
                            <li><strong>&lt;NEW FEATURE (BETA)&gt; Public Browse List &amp; Spectator Mode:</strong>
                                <ul>
                                    <li><strong>Browse Public Contests</strong> - every public edition appears in the Browse lobby with search and status filters so anyone can jump in.</li>
                                    <li><strong>Closed / Watch Only &amp; Unlisted Options</strong> - lock new entries anytime for private/curated editions while still letting spectators listen to songs and watch results live.</li>
                                </ul>
                            </li>
                            <li><strong>&lt;UI &amp; NAVIGATION&gt; Entry Mode Picker &amp; Theme Polish:</strong>
                                <ul>
                                    <li><strong>Clean Landing Screen</strong> - choose right away between the <em>AI Simulator</em> and the separate <em>Community Fan Contest</em> page, with quick switching anytime.</li>
                                    <li><strong>Dark &amp; Winter Theme Fixes</strong> - fixed panel backgrounds, table striping contrast, and text legibility across light, dark, and winter modes.</li>
                                </ul>
                            </li>
                            <li><strong>&lt;BUG FIXES&gt; Core Simulator Repairs:</strong>
                                <ul>
                                    <li><strong>11–26 Country Finals &amp; Tiebreakers</strong> - fixed missing Jury voting in 11–26 country Finals when <em>noJurySemi</em> was selected, and applied official <code>tiebreaker</code> rules consistently across qualifier reveals, live scoreboards, and leaderboard winner saving.</li>
                                    <li><strong>Live Voting Race Conditions</strong> - fixed timer/animation overlaps when clicking <em>Skip to Televote</em> or <em>Reveal All</em> mid-animation, cleared leftover semi-final areas, and updated live televote status text.</li>
                                    <li><strong>Result Sorting, Custom Entries &amp; Scenarios</strong> - preserved voting chart flag headers when sorting, fixed numeric placement &amp; country sorting with <code>#RO</code> badges, kept existing Custom Contestant edits when adding/importing new ones, and fixed empty autosave &amp; loaded roster restoration.</li>
                                </ul>
                            </li>
                        </ul>
                        <hr>
                        <h6>Version 1.4.0 (by u/alexsemilos) <span class="badge bg-warning text-dark">WINTER COMEBACK &amp; MAJOR OVERHAUL!</span></h6>
                        <ul>
                            <li><strong>&lt;NEW FEATURE&gt; Cast Your Own Votes:</strong>
                                <ul>
                                    <li><strong>Play as Any Country or Guest Voter</strong> - pick your own 12–1 points for Jury and/or Televoting (or fill remaining slots automatically using simulator odds).</li>
                                    <li><strong>Live &amp; Semi-Final Integration</strong> - your ballot flows into both Semi-Finals and the Grand Final, including Live Voting reveals.</li>
                                </ul>
                            </li>
                            <li><strong>&lt;NEW FEATURE&gt; Live Auto-Play &amp; Skip Controls:</strong>
                                <ul>
                                    <li><strong>Hands-Free Reveals</strong> - watch <em>ESC Voting</em> and <em>Final Voting</em> automatically with Fast (0.7s), Normal (1.3s), or Dramatic (2.3s) pacing.</li>
                                    <li><strong>Skip &amp; Instant Reveal</strong> - jump straight to Televoting, reveal everything at once, or skip Semi-Final countdown timers immediately.</li>
                                </ul>
                            </li>
                            <li><strong>&lt;NEW FEATURE&gt; Contest Recap Card &amp; Social Export:</strong>
                                <ul>
                                    <li><strong>Highlights Summary</strong> - Top 3 podium, Televote Favorite, Jury Darling, Underdog Qualifier, and Shock Non-Qualifier displayed above Final results.</li>
                                    <li><strong>Export Recap PNG</strong> - 1-click screenshot of the recap card ready to share on r/YourOwnESC.</li>
                                </ul>
                            </li>
                            <li><strong>&lt;NEW FEATURE&gt; Rest of the World, Running Order &amp; Presets:</strong>
                                <ul>
                                    <li><strong>Rest of the World (ROTW)</strong> - optional televote-only global voter in Semi-Finals and Grand Final.</li>
                                    <li><strong>Running Order Simulation</strong> - optional 1st/2nd half slot draw with subtle Eurovision slot bias and <code>#RO</code> badges in tables and CSV export.</li>
                                    <li><strong>Classic 37 Preset &amp; 2025/2026 Rosters</strong> - 1-click 37-country setup in Quick Tools, plus built-in 2025 (Basel, 37) and 2026 (Vienna, 35) participant lists for <em>Load Participants</em>.</li>
                                    <li><strong>Session Auto-Save</strong> - automatically saves your setup in <code>localStorage</code> with a 1-click Restore banner after refresh.</li>
                                </ul>
                            </li>
                            <li><strong>&lt;UI &amp; SEASONAL POLISH&gt; Tasteful Winter Theme &amp; Dark Mode Fixes:</strong>
                                <ul>
                                    <li><strong>Winter Mode Toggle</strong> - gentle snowfall, calm top lights, and frosty gold accents (auto-on in Dec/Jan, toggleable anytime).</li>
                                    <li><strong>Dark Mode &amp; Leaderboard UX</strong> - fixed dark modal/card text contrast, Bootstrap 5 spacing, and automatic scrolling when opening the Global Leaderboard.</li>
                                </ul>
                            </li>
                            <li><strong>&lt;CRITICAL BUG FIXES&gt; Under-the-Hood Repairs:</strong>
                                <ul>
                                    <li><strong>Genre &amp; Scenography Likeability Fixed</strong> - fixed broken state lookup (previously shadowed by DOM IDs) and corrected the inverted odds formula so 5 (Most Liked) genuinely improves odds.</li>
                                    <li><strong>Semi-Final Tables &amp; SF2 Transition</strong> - fixed misaligned Semi-Final result columns and removed the bug that deleted Semi-Final 2 when clicking <em>Proceed to Semi-Final 2</em>.</li>
                                    <li><strong>Tiebreaker &amp; Extended Stats</strong> - fixed confusion between votes given and votes received in tiebreakers and secret leaderboard stats.</li>
                                    <li><strong>Custom Contestants &amp; Live Voting</strong> - removed duplicate <code>#customContestants</code> ID, fixed flag index drift, locked double-clicks during animations, and isolated dynamic scoreboard queries.</li>
                                </ul>
                            </li>
                            <li class="text-muted"><strong>&lt;CODE QUALITY &amp; SECURITY&gt; Modular Architecture &amp; GitHub Pages Ready:</strong>
                                <ul>
                                    <li>Split the 5,300-line monolith into clean <code>css/</code> and <code>js/</code> modules without changing the layout, removed dead code from <code>data.json</code>, escaped dynamic HTML against XSS, and replaced heavy Firestore collection scans with a lightweight Cloudflare Workers + D1 leaderboard backend.</li>
                                </ul>
                            </li>
                        </ul>
                        <hr>
                        <h6>Version 1.3.0 (by u/alexsemilos) <span class="badge bg-warning text-dark">QUICK TOOLS &amp; UI POLISH</span></h6>
                        <ul>
                            <li>Quick Tools menu: Big 5 + Host, Random ESC, Export CSV, Export PNG, Share Setup.</li>
                            <li>Country search filter, sortable result tables, menu redesign, and status badge for selected count.</li>
                        </ul>
                        <h6>Version 1.2.0 – 1.2.8 (by u/alexsemilos)</h6>
                        <ul>
                            <li>Scenario Save/Load, Automatic Participant Loading, Scenography Category, Song Info, Realistic Geographical/Cultural Voting, Global Leaderboard, and State Refactoring.</li>
                        </ul>
                        <h6>Version 1.0.1 – 1.1.1 (by u/Successful_Sky7328)</h6>
                        <ul>
                            <li>Original Eurovision Simulator, no-jury semi-final mode, separated Jury/Tele odds, custom contestants, and Dark Mode.</li>
                        </ul>
                    </div>
                    <div class="modal-footer">
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Close</button>
                    </div>
                </div>
            </div>
        </div>`;

        document.getElementById('whatsNewModal')?.remove();
        document.body.insertAdjacentHTML('beforeend', whatsNewHTML);
        openDynamicModal('whatsNewModal');
    });

    function showLandingChooser(show) {
        if (show) {
            closeCommunityView();
        }
        const chooser = document.getElementById('modeChooser');
        document.body.classList.toggle('mode-choosing', show);
        if (chooser) chooser.style.display = show ? '' : 'none';
    }

    const params = new URLSearchParams(location.search);
    const hasCommunityDeepLink = params.get('mode') === 'community'
        || Boolean(params.get('profile'))
        || Boolean(params.get('scenario'))
        || initialHash.startsWith('#profile=')
        || initialHash.startsWith('#scenario=');
    const openSimDirect = params.get('mode') === 'simulator' || initialHash.startsWith('#s=') || hasCommunityDeepLink;
    showLandingChooser(!openSimDirect);

    document.getElementById('enterSimulatorBtn')?.addEventListener('click', () => {
        closeCommunityView();
        showLandingChooser(false);
    });
    document.getElementById('showModeChooserBtn')?.addEventListener('click', () => {
        showLandingChooser(true);
    });

    initAccountUI({
        page: 'simulator',
        onCollectScenario: collectScenarioData,
        onApplyScenario: applyScenarioData,
        onCustomCountriesUpdated: rebuildCustomTable,
        onShowSimulator: () => {
            closeCommunityView();
            showLandingChooser(false);
        }
    });

    initThemeStudio();
    registerThemeApplier((themeJson) => applyStudioTheme(themeJson, { persist: true }));
    registerThemePreviewer((themeData, authorUsername) => previewCommunityTheme(themeData, authorUsername));

    initCommunity({
        onApplyScenario: applyScenarioData,
        onEnterSimulator: () => showLandingChooser(false),
        onShowModeChooser: () => showLandingChooser(true)
    });

    // Bootstrap app data
    loadData(() => {
        renderAllTables();
        buildLikeabilityUI();
        updateAQCheckboxStatus();
    });
}
