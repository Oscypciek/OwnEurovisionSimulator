(() => {
    const ESC = window.ESC = window.ESC || {};
    const { state } = ESC;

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

    generateButton?.addEventListener('click', () => {
        const selectedCountries = Array.from(document.querySelectorAll('.selection-table .country-checkbox:checked'))
            .map(checkbox => {
                const containerDiv = checkbox.closest('.checkbox-container');
                const tdElement = checkbox.closest('td');
                const juryRaw = parseInt(tdElement.querySelector('.jury-odds-input')?.value, 10);
                const teleRaw = parseInt(tdElement.querySelector('.tele-odds-input')?.value, 10);
                const juryOdds = Number.isNaN(juryRaw) ? 100 : Math.min(500, Math.max(1, juryRaw));
                const teleOdds = Number.isNaN(teleRaw) ? 100 : Math.min(500, Math.max(1, teleRaw));
                const isAQ = Boolean(containerDiv?.querySelector('.aq-checkbox')?.checked);
                const genre = tdElement.querySelector('.genre-select')?.value || 'Pop';
                const scenography = tdElement.querySelector('.scenography-select')?.value || 'Minimal';
                const songTitle = tdElement.querySelector('.song-title-input')?.value.trim() || '';
                const artistName = tdElement.querySelector('.artist-name-input')?.value.trim() || '';
                const language = tdElement.querySelector('.language-select')?.value || '';
                return { name: checkbox.value, juryOdds, teleOdds, isAQ, genre, scenography, songTitle, artistName, language };
            });

        if (selectedCountries.length < 11 || selectedCountries.length > 50) {
            alert('Please select between 11 and 50 countries.');
            return;
        }

        const autoQualifiers = selectedCountries.filter(country => country.isAQ);
        if (autoQualifiers.length > 10) {
            alert('You can select a maximum of 10 auto-qualifiers.');
            return;
        }

        ESC.dynamicVoting.cancelActiveAnimations();
        if (dynamicVotingArea) dynamicVotingArea.innerHTML = '';
        if (chartContainer) {
            chartContainer.innerHTML = '';
            chartContainer.style.display = 'none';
        }
        document.getElementById('simulationArea')?.remove();
        document.querySelector('.draw-simulation')?.remove();
        state.currentSemiFinal = 1;

        const genreBonuses = ESC.voting.calculateGenreBonus(selectedCountries);
        resultsDiv.innerHTML = '<div class="text-center my-4"><div class="spinner-border" style="color: var(--accent);" role="status"><span class="visually-hidden">Loading…</span></div><p class="text-muted mt-2 mb-0">Generating results…</p></div>';

        requestAnimationFrame(() => {
            if (selectedCountries.length > 26) {
                const loadBtn = document.getElementById('loadParticipantsButton');
                if (loadBtn) loadBtn.style.display = 'none';
                const yearInput = document.getElementById('participantsYear');
                const yearLabel = document.querySelector("label[for='participantsYear']");
                if (yearInput) yearInput.style.display = 'none';
                if (yearLabel) yearLabel.style.display = 'none';

                const contestResults = ESC.voting.runContest(selectedCountries, genreBonuses);
                state.semiFinal1Results = contestResults.semiFinal1;
                state.semiFinal2Results = contestResults.semiFinal2;
                state.finalResults = contestResults.finalResults;

                semiFinal1Button.disabled = false;
                semiFinal2Button.disabled = false;
                semiFinal1Button.classList.add('btn-pink');
                semiFinal2Button.classList.add('btn-pink');
                simulateButton.disabled = false;
                simulateSemiDrawButton.disabled = false;

                const settingsCard = document.querySelector('#settingsRow .settings-card');
                if (settingsCard) settingsCard.style.display = 'none';
                resultsDiv.innerHTML = '';
            } else {
                const contestResults = ESC.voting.generateVotingResults(selectedCountries, null, genreBonuses);
                state.semiFinal1Results = null;
                state.semiFinal2Results = null;
                state.finalResults = contestResults;

                semiFinal1Button.disabled = true;
                semiFinal2Button.disabled = true;
                semiFinal1Button.classList.remove('btn-pink');
                semiFinal2Button.classList.remove('btn-pink');
                simulateButton.disabled = true;
                simulateSemiDrawButton.disabled = true;

                ESC.results.displayResults(contestResults.results, selectedCountries, contestResults.votingOrder);
            }

            finaleButton.disabled = false;
            dynamicESCVotingButton.disabled = false;
            dynamicVotingButton.disabled = false;
            ESC.results.refreshExportButtons();

            // Save winner + extended stats to Firebase leaderboard (non-blocking)
            const results = state.finalResults.results;
            const competing = Object.keys(results).filter(c => results[c].isCompeting);
            if (competing.length > 0) {
                const sortedWinners = [...competing].sort((a, b) => ESC.voting.tiebreaker(results[a], results[b]));
                const winner = sortedWinners[0];
                const extStats = ESC.leaderboard.computeExtendedStats(results, competing);
                ESC.leaderboard.saveResult(winner, selectedCountries.length, state.selectedVotingSystem, extStats)
                    .then((saved) => {
                        const lbRow = document.getElementById('leaderboardRow');
                        if (saved && lbRow && lbRow.style.display !== 'none') {
                            ESC.leaderboard.loadLeaderboard(true);
                        }
                    });
            }
        });
    });

    semiFinal1Button?.addEventListener('click', () => {
        if (!state.semiFinal1Results) {
            alert('Please generate a 27+ country contest first.');
            return;
        }
        ESC.results.displaySemiFinals(state.semiFinal1Results, 'Semi-Final 1');
    });

    semiFinal2Button?.addEventListener('click', () => {
        if (!state.semiFinal2Results) {
            alert('Please generate a 27+ country contest first.');
            return;
        }
        ESC.results.displaySemiFinals(state.semiFinal2Results, 'Semi-Final 2');
    });

    finaleButton?.addEventListener('click', () => {
        if (!state.finalResults || !state.finalResults.results) {
            alert('Please generate the contest results first.');
            return;
        }
        ESC.results.displayFinalResults(state.finalResults);
    });

    resetButton?.addEventListener('click', () => {
        ESC.dynamicVoting.cancelActiveAnimations();

        document.querySelectorAll('.country-checkbox, .aq-checkbox').forEach(cb => {
            cb.checked = false;
            if (cb.classList.contains('aq-checkbox')) cb.disabled = true;
        });

        document.querySelectorAll('.jury-odds-input, .tele-odds-input').forEach(input => { input.value = 100; });
        document.querySelectorAll('.genre-select').forEach(select => { select.selectedIndex = 0; });
        document.querySelectorAll('.scenography-select').forEach(select => { select.selectedIndex = 0; });
        document.querySelectorAll('.song-title-input, .artist-name-input').forEach(input => { input.value = ''; });
        document.querySelectorAll('.language-select').forEach(select => { select.selectedIndex = 0; });

        const countrySearch = document.getElementById('countrySearch');
        if (countrySearch) countrySearch.value = '';
        ESC.contestants.applyCountryFilter();

        state.genres.forEach(genre => { state.genreLikeability[genre] = 3; });
        ESC.contestants.updateGenreLikeabilityUI();

        state.scenographies.forEach(sceno => { state.scenographyLikeability[sceno] = 3; });
        ESC.contestants.updateScenographyLikeabilityUI();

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
        ESC.scenarios?.clearAutosave?.();

        resultsDiv.innerHTML = '';
        dynamicVotingArea.innerHTML = '';
        document.querySelectorAll('.semi-final-charts, #chartContainer').forEach(container => {
            container.innerHTML = '';
            container.style.display = 'none';
        });
        document.querySelectorAll('#simulationArea').forEach(area => area.remove());
        document.querySelector('.draw-simulation')?.remove();

        state.semiFinal1Results = null;
        state.semiFinal2Results = null;
        state.finalResults = null;
        state.currentSemiFinal = 1;
        state.activeExportTarget = null;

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
        ESC.results.refreshExportButtons();

        const settingsCard = document.querySelector('#settingsRow .settings-card');
        if (settingsCard) settingsCard.style.display = 'block';

        const loadBtn = document.getElementById('loadParticipantsButton');
        if (loadBtn) loadBtn.style.display = '';
        const yearInput = document.getElementById('participantsYear');
        if (yearInput) yearInput.style.display = '';
        const yearLabel = document.querySelector("label[for='participantsYear']");
        if (yearLabel) yearLabel.style.display = '';

        window.scrollTo(0, 0);
        ESC.contestants.updateAQCheckboxStatus();
    });

    // Leaderboard controls
    document.getElementById('refreshLeaderboardBtn')?.addEventListener('click', () => {
        ESC.leaderboard.loadLeaderboard(true);
    });

    document.getElementById('toggleLeaderboardBtn')?.addEventListener('click', () => {
        const row = document.getElementById('leaderboardRow');
        if (!row) return;
        if (row.style.display === 'none') {
            row.style.display = '';
            ESC.leaderboard.loadLeaderboard();
            row.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } else {
            row.style.display = 'none';
        }
    });

    function openDynamicModal(modalId) {
        const el = document.getElementById(modalId);
        if (!el) return;
        if (typeof bootstrap !== 'undefined' && bootstrap.Modal) {
            new bootstrap.Modal(el).show();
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
                        <h5 class="modal-title" id="whatsNewModalLabel">Eurovision Simulator - Version 1.5.0 Updates!</h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
                    </div>
                    <div class="modal-body">
                        <div class="alert alert-info" role="alert">
                            <strong>I'm Back &amp; Big Updates!</strong><br>
                            Originally created by <strong>u/Successful_Sky7328</strong>, maintained and expanded by <strong>u/alexsemilos</strong>. Now featuring a standalone <strong>Community Fan Contest Mode (Beta)</strong> alongside the AI Simulator!
                        </div>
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

    // Landing mode chooser vs direct simulator entry
    const initialHash = location.hash || '';
    if (initialHash.startsWith('#contest=')) {
        location.replace(`fan-contest.html${initialHash}`);
        return;
    }

    function showLandingChooser(show) {
        const chooser = document.getElementById('modeChooser');
        document.body.classList.toggle('mode-choosing', show);
        if (chooser) chooser.style.display = show ? '' : 'none';
    }

    const params = new URLSearchParams(location.search);
    const openSimDirect = params.get('mode') === 'simulator' || initialHash.startsWith('#s=');
    showLandingChooser(!openSimDirect);

    document.getElementById('enterSimulatorBtn')?.addEventListener('click', () => {
        showLandingChooser(false);
    });
    document.getElementById('showModeChooserBtn')?.addEventListener('click', () => {
        showLandingChooser(true);
    });

    // Bootstrap app data
    ESC.loadData();

    // One-time Community Poll Modal (Optional Accounts)
    (() => {
        const POLL_DONE_KEY = 'esc_poll_accounts_v1_done';
        const POLL_DELAY_MS = 1500;
        const POLL_OPTIONS = [
            { key: 'accounts_full', label: "Yes — I'd use accounts for cloud saves & sharing editions" },
            { key: 'cloud_only', label: "Only care about cloud saves (don't care about publishing)" },
            { key: 'sim_features', label: 'No need — focus on simulator features (jury/tele split in semis, etc.)' }
        ];

        const pollModalEl = document.getElementById('accountsPollModal');
        const optionsContainer = document.getElementById('accountsPollOptions');
        const resultsContainer = document.getElementById('accountsPollResults');
        const statusEl = document.getElementById('accountsPollStatus');
        const dismissBtn = document.getElementById('accountsPollDismissBtn');
        const footnoteEl = document.getElementById('accountsPollFootnote');
        if (!pollModalEl || !optionsContainer || !resultsContainer) return;

        function safeGetStorage(key) {
            try {
                return localStorage.getItem(key);
            } catch {
                return null;
            }
        }

        function safeSetStorage(key, value) {
            try {
                localStorage.setItem(key, value);
            } catch {
                // Ignore storage quota / privacy mode errors
            }
        }

        function getPollApiUrl() {
            const base = String(ESC.API_BASE_URL || 'https://eurovision-leaderboard.tvgunwo69.workers.dev').trim().replace(/\/+$/, '');
            return `${base}/poll/accounts`;
        }

        function setStatus(message, variant = 'info') {
            if (!statusEl) return;
            if (!message) {
                statusEl.style.display = 'none';
                statusEl.textContent = '';
                statusEl.className = 'poll-status';
                return;
            }
            statusEl.className = `poll-status poll-status--${variant}`;
            statusEl.textContent = message;
            statusEl.style.display = '';
        }

        function renderPollResults(data, selectedOption) {
            const counts = (data && typeof data.counts === 'object' && data.counts) ? data.counts : {};
            const rows = POLL_OPTIONS.map(opt => ({
                key: opt.key,
                label: opt.label,
                count: Math.max(0, Number(counts[opt.key] || 0))
            }));
            const computedTotal = rows.reduce((sum, r) => sum + r.count, 0);
            const total = Number.isFinite(Number(data?.total)) ? Math.max(computedTotal, Number(data.total)) : computedTotal;
            const maxCount = rows.reduce((max, r) => Math.max(max, r.count), 0);

            optionsContainer.style.display = 'none';
            resultsContainer.innerHTML = '';

            const list = document.createElement('div');
            list.className = 'poll-results-list';

            const fillEls = [];

            rows.forEach(row => {
                const pct = total > 0 ? Math.round((row.count / total) * 100) : 0;
                const isSelected = selectedOption && selectedOption !== 'results_only' && selectedOption === row.key;
                const isLeading = maxCount > 0 && row.count === maxCount;

                const item = document.createElement('div');
                item.className = 'poll-result-item'
                    + (isSelected ? ' poll-result-item--selected' : '')
                    + (isLeading ? ' poll-result-item--leading' : '');

                const header = document.createElement('div');
                header.className = 'poll-result-header';

                const labelSpan = document.createElement('span');
                labelSpan.className = 'poll-result-label';
                labelSpan.textContent = row.label;

                if (isSelected) {
                    const badge = document.createElement('span');
                    badge.className = 'poll-result-badge';
                    badge.textContent = 'Your vote';
                    labelSpan.appendChild(badge);
                }

                const meta = document.createElement('span');
                meta.className = 'poll-result-meta';

                const pctSpan = document.createElement('span');
                pctSpan.className = 'poll-result-pct';
                pctSpan.textContent = `${pct}%`;

                const countSpan = document.createElement('span');
                countSpan.className = 'poll-result-count';
                countSpan.textContent = row.count === 1 ? '1 vote' : `${row.count.toLocaleString()} votes`;

                meta.append(pctSpan, countSpan);
                header.append(labelSpan, meta);

                const track = document.createElement('div');
                track.className = 'poll-bar-track';
                track.setAttribute('role', 'progressbar');
                track.setAttribute('aria-valuenow', String(pct));
                track.setAttribute('aria-valuemin', '0');
                track.setAttribute('aria-valuemax', '100');
                track.setAttribute('aria-label', `${row.label}: ${pct}%`);

                const fill = document.createElement('div');
                fill.className = 'poll-bar-fill';
                fill.dataset.targetWidth = `${pct}%`;
                track.appendChild(fill);
                fillEls.push(fill);

                item.append(header, track);
                list.appendChild(item);
            });

            const totalRow = document.createElement('div');
            totalRow.className = 'poll-results-total';
            const totalLabel = document.createElement('span');
            totalLabel.textContent = total === 0 ? 'No votes recorded yet' : 'Total community votes';
            const totalStrong = document.createElement('strong');
            totalStrong.textContent = total === 1 ? '1 vote' : `${total.toLocaleString()} votes`;
            totalRow.append(totalLabel, totalStrong);

            resultsContainer.append(list, totalRow);
            resultsContainer.style.display = '';

            if (dismissBtn) dismissBtn.textContent = 'Close';

            requestAnimationFrame(() => {
                fillEls.forEach(fill => {
                    fill.style.width = fill.dataset.targetWidth || '0%';
                });
            });
        }

        let isSubmitting = false;

        function setButtonsLoading(clickedBtn, loading) {
            const buttons = optionsContainer.querySelectorAll('[data-poll-option]');
            buttons.forEach(btn => {
                btn.disabled = loading;
                btn.classList.toggle('is-loading', loading && btn === clickedBtn);
                const arrow = btn.querySelector('.poll-option-arrow');
                if (arrow) {
                    if (loading && btn === clickedBtn) {
                        arrow.className = 'spinner-border spinner-border-sm poll-option-arrow';
                    } else {
                        arrow.className = 'bi bi-chevron-right poll-option-arrow';
                    }
                }
            });
        }

        optionsContainer.addEventListener('click', async (event) => {
            const btn = event.target.closest('[data-poll-option]');
            if (!btn || isSubmitting) return;
            const option = btn.dataset.pollOption;
            if (!option) return;

            isSubmitting = true;
            setStatus('');
            setButtonsLoading(btn, true);

            try {
                const resp = await fetch(getPollApiUrl(), {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ option })
                });

                const data = await resp.json().catch(() => null);

                if (resp.ok && data && typeof data.counts === 'object') {
                    safeSetStorage(POLL_DONE_KEY, 'voted');
                    if (option === 'results_only') {
                        setStatus('Showing current community poll results.', 'info');
                        if (footnoteEl) footnoteEl.textContent = 'Live results · Thank you for checking in';
                    } else {
                        setStatus('Thanks for voting! Here is where the community stands.', 'info');
                        if (footnoteEl) footnoteEl.textContent = 'Vote recorded · Thank you for the feedback';
                    }
                    renderPollResults(data, option);
                    return;
                }

                if (resp.status === 409 && data && typeof data.counts === 'object') {
                    safeSetStorage(POLL_DONE_KEY, 'voted');
                    setStatus('A vote was already recorded from your network — here are the current results.', 'warn');
                    if (footnoteEl) footnoteEl.textContent = '1 vote per visitor · Live results';
                    renderPollResults(data, null);
                    return;
                }

                throw new Error(data?.error || `HTTP ${resp.status}`);
            } catch (err) {
                console.warn('Community poll submission failed:', err);
                setStatus('Could not reach the poll server right now. Please try again in a moment.', 'error');
                setButtonsLoading(null, false);
                isSubmitting = false;
            }
        });

        function markDismissedIfNotVoted() {
            if (!safeGetStorage(POLL_DONE_KEY)) {
                safeSetStorage(POLL_DONE_KEY, 'dismissed');
            }
        }

        pollModalEl.querySelectorAll('[data-bs-dismiss="modal"]').forEach(btn => {
            btn.addEventListener('click', markDismissedIfNotVoted);
        });
        pollModalEl.addEventListener('hidden.bs.modal', markDismissedIfNotVoted);

        function showPollModal() {
            if (safeGetStorage(POLL_DONE_KEY)) return;
            if (document.querySelector('.modal.show')) return;
            openDynamicModal('accountsPollModal');
        }

        function schedulePollModal() {
            if (safeGetStorage(POLL_DONE_KEY)) return;
            setTimeout(showPollModal, POLL_DELAY_MS);
        }

        window.addEventListener('load', () => {
            if (safeGetStorage(POLL_DONE_KEY)) return;

            const welcomeEl = document.getElementById('welcomeModal');
            const isFirstVisit = Boolean(welcomeEl && typeof bootstrap !== 'undefined' && !safeGetStorage('welcomeModalShown'));
            if (isFirstVisit) {
                welcomeEl.addEventListener('hidden.bs.modal', schedulePollModal, { once: true });
                return;
            }

            schedulePollModal();
        });
    })();
})();
