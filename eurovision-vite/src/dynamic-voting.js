import { state, utils } from './state.js';
import { getQualifiers, tiebreaker } from './voting.js';
import { showToast } from './ui-dialogs.js';

let activeRevealToken = 0;
let activeAutoPlayTimer = null;
const pendingBoardTimers = new Set();
const pendingDelayResolvers = new Set();
const activeRafIds = new Set();
const elementTweens = new WeakMap();
const rowArrowTimers = new WeakMap();
const activeFlipTimers = new WeakMap();

function prefersReducedMotion() {
    return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function stopAutoPlay() {
    if (activeAutoPlayTimer) {
        clearTimeout(activeAutoPlayTimer);
        pendingBoardTimers.delete(activeAutoPlayTimer);
        activeAutoPlayTimer = null;
    }
}

function cancelActiveNumberTweens() {
    activeRafIds.forEach(id => cancelAnimationFrame(id));
    activeRafIds.clear();
}

function clearBoardTimers() {
    pendingBoardTimers.forEach(id => clearTimeout(id));
    pendingBoardTimers.clear();
    const resolvers = Array.from(pendingDelayResolvers);
    pendingDelayResolvers.clear();
    resolvers.forEach(resolve => resolve(false));
}

function scheduleBoardTimer(fn, ms) {
    const token = activeRevealToken;
    const id = setTimeout(() => {
        pendingBoardTimers.delete(id);
        if (token !== activeRevealToken) return;
        fn();
    }, ms);
    pendingBoardTimers.add(id);
    return id;
}

function waitBoardDelay(ms, token) {
    if (token !== activeRevealToken) return Promise.resolve(false);
    if (ms <= 0 || prefersReducedMotion()) return Promise.resolve(token === activeRevealToken);
    return new Promise(resolve => {
        let settled = false;
        const finish = (ok) => {
            if (settled) return;
            settled = true;
            pendingDelayResolvers.delete(finish);
            resolve(ok);
        };
        pendingDelayResolvers.add(finish);
        const id = setTimeout(() => {
            pendingBoardTimers.delete(id);
            finish(token === activeRevealToken);
        }, ms);
        pendingBoardTimers.add(id);
    });
}

export function cancelActiveAnimations() {
    activeRevealToken++;
    stopAutoPlay();
    cancelActiveNumberTweens();
    clearBoardTimers();
}

/**
 * Smooth integer count-up tween using ease-out cubic curve.
 * Checks token === activeRevealToken on every frame and respects prefers-reduced-motion.
 */
function animateNumber(el, from, to, durationMs, token) {
    if (!el || token !== activeRevealToken) return Promise.resolve();

    const prevRaf = elementTweens.get(el);
    if (prevRaf) {
        cancelAnimationFrame(prevRaf);
        activeRafIds.delete(prevRaf);
        elementTweens.delete(el);
    }

    const startVal = Number.isFinite(from) ? Math.round(from) : 0;
    const endVal = Number.isFinite(to) ? Math.round(to) : 0;

    if (startVal === endVal || durationMs <= 0 || prefersReducedMotion()) {
        if (token === activeRevealToken) {
            el.textContent = String(endVal);
        }
        return Promise.resolve();
    }

    return new Promise(resolve => {
        const startTime = performance.now();
        const delta = endVal - startVal;

        const step = (now) => {
            if (token !== activeRevealToken) {
                elementTweens.delete(el);
                resolve();
                return;
            }
            const progress = Math.min(1, (now - startTime) / durationMs);
            const eased = 1 - Math.pow(1 - progress, 3);
            const current = Math.round(startVal + delta * eased);
            el.textContent = String(current);

            if (progress < 1) {
                const rafId = requestAnimationFrame((nextNow) => {
                    activeRafIds.delete(rafId);
                    step(nextNow);
                });
                activeRafIds.add(rafId);
                elementTweens.set(el, rafId);
            } else {
                el.textContent = String(endVal);
                elementTweens.delete(el);
                resolve();
            }
        };

        const firstRaf = requestAnimationFrame((now) => {
            activeRafIds.delete(firstRaf);
            step(now);
        });
        activeRafIds.add(firstRaf);
        elementTweens.set(el, firstRaf);
    });
}

function triggerMicroAnim(el, className) {
    if (!el || prefersReducedMotion()) return;
    el.classList.remove(className);
    void el.offsetWidth;
    el.classList.add(className);
}

function getSpeedProfile(speedMs) {
    if (speedMs <= 800) {
        // Fast (0.7s)
        return {
            staggerMs: 25,
            countUpMs: 150,
            preTwelvePauseMs: 140,
            twelveCountUpMs: 200,
            flipMs: 320,
            teleLeadMs: 120,
            teleCountUpMs: 240,
            autoPlayPauseMs: 240
        };
    }
    if (speedMs >= 2000) {
        // Dramatic (2.3s)
        return {
            staggerMs: 90,
            countUpMs: 360,
            preTwelvePauseMs: 460,
            twelveCountUpMs: 460,
            flipMs: 560,
            teleLeadMs: 380,
            teleCountUpMs: 600,
            autoPlayPauseMs: 900
        };
    }
    // Normal (1.3s) — also used for manual clicks
    return {
        staggerMs: 55,
        countUpMs: 260,
        preTwelvePauseMs: 280,
        twelveCountUpMs: 320,
        flipMs: 460,
        teleLeadMs: 220,
        teleCountUpMs: 420,
        autoPlayPauseMs: 480
    };
}

function compareLiveEntries(aCountry, bCountry, scoreBoard, results, isVotingComplete) {
    const sa = scoreBoard[aCountry] || { juryPoints: 0, telePoints: 0, totalPoints: 0 };
    const sb = scoreBoard[bCountry] || { juryPoints: 0, telePoints: 0, totalPoints: 0 };
    if (sb.totalPoints !== sa.totalPoints) return sb.totalPoints - sa.totalPoints;
    if (isVotingComplete && results[aCountry] && results[bCountry]) {
        return tiebreaker(results[aCountry], results[bCountry]);
    }
    if (sb.telePoints !== sa.telePoints) return sb.telePoints - sa.telePoints;
    if (sb.juryPoints !== sa.juryPoints) return sb.juryPoints - sa.juryPoints;
    return (aCountry || '').localeCompare(bCountry || '');
}

function clearRowArrowTimer(row) {
    const prev = rowArrowTimers.get(row);
    if (prev) {
        clearTimeout(prev);
        pendingBoardTimers.delete(prev);
        rowArrowTimers.delete(row);
    }
}

function clearBoardFlipTimer(boardWrapper) {
    const prev = activeFlipTimers.get(boardWrapper);
    if (prev) {
        clearTimeout(prev);
        pendingBoardTimers.delete(prev);
        activeFlipTimers.delete(boardWrapper);
    }
}

/**
 * Smooth FLIP animation for scoreboard rows (supports both single-table and cross-column split tables).
 * Uses getBoundingClientRect() so rows and column crossings glide smoothly without distorting cell widths.
 */
function animateFlipReorder({
    boardWrapper,
    allRows,
    applyReorder,
    oldRankMap,
    newRankMap,
    durationMs = 460,
    directionClassDurationMs = 1100,
    immediate = false,
    callback = null
}) {
    clearBoardFlipTimer(boardWrapper);

    // Strip keyframe micro-animation classes BEFORE DOM re-parenting so moving a <tr> between
    // <tbody> tables never re-triggers stale pop/pulse/flash animations from 0%.
    boardWrapper.querySelectorAll('.vote-pop, .score-pulse, .twelve-point-flash').forEach(el => {
        el.classList.remove('vote-pop', 'score-pulse', 'twelve-point-flash');
    });

    if (immediate || prefersReducedMotion()) {
        allRows.forEach(row => {
            clearRowArrowTimer(row);
            row.style.transition = '';
            row.style.transform = '';
            row.classList.remove('flip-moving', 'moving-up', 'moving-down');
        });
        boardWrapper.classList.remove('flip-cross-column');
        applyReorder();
        if (callback) callback();
        return;
    }

    // 1. FIRST: measure current on-screen coordinates of every row
    const firstRects = new Map();
    allRows.forEach(row => {
        firstRects.set(row, row.getBoundingClientRect());
    });

    // 2. LAST: reset transforms, apply the final DOM order, and measure target coordinates
    allRows.forEach(row => {
        row.style.transition = 'none';
        row.style.transform = '';
        row.classList.remove('flip-moving');
    });
    applyReorder();

    const lastRects = new Map();
    allRows.forEach(row => {
        lastRects.set(row, row.getBoundingClientRect());
    });

    // 3. INVERT: translate every moved row back to where it started & sync trend arrows accurately
    const movingRows = [];
    let hasCrossColumnMove = false;

    allRows.forEach(row => {
        const country = row.dataset.country;
        const oldRank = oldRankMap.get(country);
        const newRank = newRankMap.get(country);

        if (oldRank !== undefined && newRank !== undefined && newRank !== oldRank) {
            clearRowArrowTimer(row);
            const direction = newRank < oldRank ? 'moving-up' : 'moving-down';
            row.classList.remove('moving-up', 'moving-down');
            row.classList.add(direction);
            const timerId = scheduleBoardTimer(() => {
                row.classList.remove(direction);
                if (rowArrowTimers.get(row) === timerId) {
                    rowArrowTimers.delete(row);
                }
            }, directionClassDurationMs);
            rowArrowTimers.set(row, timerId);
        } else {
            // Clear any stale trend arrow from an earlier step when rank did not change
            clearRowArrowTimer(row);
            row.classList.remove('moving-up', 'moving-down');
        }

        const first = firstRects.get(row);
        const last = lastRects.get(row);
        if (!first || !last) return;

        const dx = first.left - last.left;
        const dy = first.top - last.top;

        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
            if (Math.abs(dx) > 2) {
                hasCrossColumnMove = true;
            }
            row.style.transition = 'none';
            row.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
            row.classList.add('flip-moving');
            movingRows.push(row);
        } else {
            row.style.transition = '';
            row.classList.remove('flip-moving');
        }
    });

    if (movingRows.length === 0) {
        boardWrapper.classList.remove('flip-cross-column');
        if (callback) callback();
        return;
    }

    if (hasCrossColumnMove) {
        const wrappers = Array.from(boardWrapper.querySelectorAll('.table-responsive'));
        const canUnclip = wrappers.every(el => el.scrollWidth <= el.clientWidth + 1);
        boardWrapper.classList.toggle('flip-cross-column', canUnclip);
    } else {
        boardWrapper.classList.remove('flip-cross-column');
    }

    // 4. PLAY: commit inverted transforms, then animate smoothly to natural position
    void boardWrapper.offsetWidth;

    movingRows.forEach(row => {
        row.style.transition = `transform ${durationMs}ms var(--ease-out), background-color 220ms var(--ease-out)`;
        row.style.transform = 'translate3d(0, 0, 0)';
    });

    // 5. CLEANUP after glide finishes (tracked per board so rapid steps cancel older cleanups)
    const cleanupId = scheduleBoardTimer(() => {
        if (activeFlipTimers.get(boardWrapper) === cleanupId) {
            activeFlipTimers.delete(boardWrapper);
        }
        movingRows.forEach(row => {
            row.style.transition = '';
            row.style.transform = '';
            row.classList.remove('flip-moving');
        });
        boardWrapper.classList.remove('flip-cross-column');
        if (callback) callback();
    }, durationMs + 30);
    activeFlipTimers.set(boardWrapper, cleanupId);
}

function buildAutoPlayBar({ onStep, onSkipToTele, onRevealAll, canContinue }) {
    const bar = document.createElement('div');
    bar.className = 'dynamic-controls-bar';

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'btn btn-success btn-sm';
    playBtn.innerHTML = '<i class="bi bi-play-fill me-1"></i>Auto-Play';

    const speedSel = document.createElement('select');
    speedSel.className = 'form-select form-select-sm';
    speedSel.innerHTML = '<option value="700">Fast (0.7s)</option><option value="1300" selected>Normal (1.3s)</option><option value="2300">Dramatic (2.3s)</option>';

    const skipBtn = document.createElement('button');
    skipBtn.type = 'button';
    skipBtn.className = 'btn btn-outline-warning btn-sm';
    skipBtn.innerHTML = '<i class="bi bi-fast-forward-fill me-1"></i>Skip to Televote';

    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = 'btn btn-outline-primary btn-sm';
    allBtn.innerHTML = '<i class="bi bi-skip-end-fill me-1"></i>Reveal All';

    let isPlaying = false;
    let autoPlayRunId = 0;

    const getSpeedMs = () => parseInt(speedSel.value, 10) || 1300;

    const scheduleNextStep = (runId) => {
        if (!isPlaying || runId !== autoPlayRunId) return;
        if (!canContinue()) {
            setPlaying(false);
            return;
        }
        const profile = getSpeedProfile(getSpeedMs());
        stopAutoPlay();
        activeAutoPlayTimer = scheduleBoardTimer(() => {
            activeAutoPlayTimer = null;
            runAutoPlayLoop(runId);
        }, profile.autoPlayPauseMs);
    };

    const runAutoPlayLoop = async (runId) => {
        if (!isPlaying || runId !== autoPlayRunId) return;
        if (!canContinue()) {
            setPlaying(false);
            return;
        }
        await onStep(true);
        scheduleNextStep(runId);
    };

    const setPlaying = (playing) => {
        isPlaying = playing;
        autoPlayRunId++;
        stopAutoPlay();
        if (playing) {
            playBtn.className = 'btn btn-danger btn-sm';
            playBtn.innerHTML = '<i class="bi bi-pause-fill me-1"></i>Pause';
            const runId = autoPlayRunId;
            runAutoPlayLoop(runId);
        } else {
            playBtn.className = 'btn btn-success btn-sm';
            playBtn.innerHTML = '<i class="bi bi-play-fill me-1"></i>Auto-Play';
        }
    };

    playBtn.addEventListener('click', () => {
        if (!canContinue()) return;
        setPlaying(!isPlaying);
    });

    speedSel.addEventListener('change', () => {
        if (isPlaying && activeAutoPlayTimer) {
            scheduleNextStep(autoPlayRunId);
        }
    });

    skipBtn.addEventListener('click', () => {
        setPlaying(false);
        onSkipToTele();
    });

    allBtn.addEventListener('click', () => {
        setPlaying(false);
        onRevealAll();
    });

    bar.append(playBtn, speedSel, skipBtn, allBtn);
    return {
        bar,
        stop: () => setPlaying(false),
        disableSkip: (hide = false) => {
            skipBtn.disabled = true;
            if (hide) skipBtn.style.display = 'none';
        },
        getSpeedMs,
        isAutoPlaying: () => isPlaying
    };
}

function hideSettingsShowSimulation() {
    const settingsCard = document.querySelector('#settingsRow .settings-card');
    if (settingsCard) settingsCard.style.display = 'none';

    const resultsDiv = document.getElementById('results');
    if (resultsDiv) resultsDiv.innerHTML = '';

    const previousSimulationArea = document.getElementById('simulationArea');
    if (previousSimulationArea) previousSimulationArea.remove();

    const simulationArea = document.createElement('div');
    simulationArea.id = 'simulationArea';

    const controlsWrap = document.createElement('div');
    controlsWrap.className = 'd-flex flex-wrap justify-content-center align-items-center gap-3 mt-2 mb-3';

    const timerDisplay = document.createElement('div');
    timerDisplay.id = 'timerDisplay';
    timerDisplay.className = 'm-0';

    const skipTimerBtn = document.createElement('button');
    skipTimerBtn.id = 'skipSemiCountdownBtn';
    skipTimerBtn.type = 'button';
    skipTimerBtn.className = 'btn btn-outline-primary btn-sm';
    skipTimerBtn.innerHTML = '<i class="bi bi-fast-forward-fill me-1"></i>Reveal Next Now';

    const revealAllSemiBtn = document.createElement('button');
    revealAllSemiBtn.id = 'revealAllSemiBtn';
    revealAllSemiBtn.type = 'button';
    revealAllSemiBtn.className = 'btn btn-outline-success btn-sm';
    revealAllSemiBtn.innerHTML = '<i class="bi bi-skip-end-fill me-1"></i>Reveal All';

    controlsWrap.append(timerDisplay, skipTimerBtn, revealAllSemiBtn);
    simulationArea.appendChild(controlsWrap);

    const row = document.createElement('div');
    row.className = 'row';

    const left = document.createElement('div');
    left.className = 'col-md-6';
    const h3Left = document.createElement('h3');
    h3Left.textContent = `Semi-Final ${state.currentSemiFinal} Countries`;
    left.appendChild(h3Left);

    const semiWrap = document.createElement('div');
    semiWrap.className = 'table-responsive';
    const semiTable = document.createElement('table');
    semiTable.id = 'semiFinalTable';
    semiTable.className = 'table table-striped eurovision-table';
    semiTable.innerHTML = '<thead><tr><th>Country</th><th>Song Title</th><th>Artist</th><th>Language</th><th>Genre</th></tr></thead><tbody></tbody>';
    semiWrap.appendChild(semiTable);
    left.appendChild(semiWrap);
    row.appendChild(left);

    const right = document.createElement('div');
    right.className = 'col-md-6';
    const h3Right = document.createElement('h3');
    h3Right.textContent = 'Qualified Countries';
    right.appendChild(h3Right);

    const qualWrap = document.createElement('div');
    qualWrap.className = 'table-responsive';
    const qualTable = document.createElement('table');
    qualTable.id = 'qualifiedTable';
    qualTable.className = 'table table-striped eurovision-table';
    qualTable.innerHTML = '<thead><tr><th>Country</th><th>Song Title</th><th>Artist</th><th>Language</th><th>Genre</th></tr></thead><tbody></tbody>';
    qualWrap.appendChild(qualTable);
    right.appendChild(qualWrap);
    row.appendChild(right);

    simulationArea.appendChild(row);

    const nextBtn = document.createElement('button');
    nextBtn.id = 'nextSemiFinalButton';
    nextBtn.className = 'btn btn-primary mt-3';
    nextBtn.style.display = 'none';
    nextBtn.textContent = 'Proceed to Semi-Final 2';
    simulationArea.appendChild(nextBtn);

    const chartsDiv = document.createElement('div');
    chartsDiv.className = 'semi-final-charts';
    simulationArea.appendChild(chartsDiv);

    if (settingsCard) {
        settingsCard.insertAdjacentElement('afterend', simulationArea);
    } else {
        document.querySelector('.eurovision-simulator')?.appendChild(simulationArea);
    }
}

function populateSemiFinalTable(results) {
    const semiTable = document.getElementById('semiFinalTable');
    if (!semiTable) return;
    const tbody = semiTable.tBodies[0];
    tbody.innerHTML = '';

    const sortedCountries = Object.entries(results)
        .filter(([, data]) => data.isCompeting)
        .sort(([a], [b]) => a.localeCompare(b));

    sortedCountries.forEach(([country, data]) => {
        const row = tbody.insertRow();
        row.dataset.country = country;

        const tdCountry = document.createElement('td');
        tdCountry.appendChild(document.createTextNode(country + ' '));
        tdCountry.appendChild(utils.makeFlagSpan(country, 'ms-2'));
        row.appendChild(tdCountry);

        ['songTitle', 'artistName', 'language'].forEach(prop => {
            const td = document.createElement('td');
            if (prop === 'songTitle') td.style.fontStyle = 'italic';
            td.textContent = data[prop] || '-';
            row.appendChild(td);
        });

        const tdGenre = document.createElement('td');
        tdGenre.textContent = data.genre;
        row.appendChild(tdGenre);
    });
}

async function runSemiFinalReveal() {
    const semiObj = state.currentSemiFinal === 1 ? state.semiFinal1Results : state.semiFinal2Results;
    if (!semiObj || !semiObj.results) {
        showToast('Please generate the contest results first.', 'warning');
        return;
    }

    const token = ++activeRevealToken;
    stopAutoPlay();
    cancelActiveNumberTweens();
    clearBoardTimers();
    const simulateButton = document.getElementById('simulateButton');
    if (simulateButton) simulateButton.disabled = true;

    hideSettingsShowSimulation();
    populateSemiFinalTable(semiObj.results);

    const semiFinalTable = document.getElementById('semiFinalTable').tBodies[0];
    const qualifiedTable = document.getElementById('qualifiedTable').tBodies[0];
    const timerDisplay = document.getElementById('timerDisplay');
    const skipBtn = document.getElementById('skipSemiCountdownBtn');
    const revealAllBtn = document.getElementById('revealAllSemiBtn');
    const revealTime = parseInt(document.getElementById('revealTime')?.value, 10) || 10;

    const qualifierSet = new Set(
        getQualifiers(semiObj.results, 10).map(q => q.name)
    );
    const topTen = utils.shuffleArray(
        Array.from(semiFinalTable.rows)
            .map(row => ({ element: row, country: row.dataset.country }))
            .filter(entry => qualifierSet.has(entry.country))
    );

    let skipCurrentWait = false;
    let revealAllFast = false;
    let wakeWait = null;
    const interruptWait = () => {
        if (wakeWait) {
            const fn = wakeWait;
            wakeWait = null;
            fn();
        }
    };
    skipBtn?.addEventListener('click', () => { skipCurrentWait = true; interruptWait(); });
    revealAllBtn?.addEventListener('click', () => { revealAllFast = true; skipCurrentWait = true; interruptWait(); });

    for (let index = 0; index < topTen.length; index++) {
        skipCurrentWait = false;
        if (!revealAllFast) {
            for (let secondsLeft = revealTime; secondsLeft >= 0; secondsLeft--) {
                if (token !== activeRevealToken) return;
                if (skipCurrentWait || revealAllFast) break;
                timerDisplay.textContent = `Next country in: ${secondsLeft} seconds`;
                if (secondsLeft > 0) {
                    await new Promise(resolve => {
                        wakeWait = resolve;
                        setTimeout(() => {
                            if (wakeWait === resolve) wakeWait = null;
                            resolve();
                        }, 1000);
                    });
                }
            }
        }
        if (token !== activeRevealToken) return;

        const countryData = topTen[index];
        const newRow = qualifiedTable.insertRow();
        newRow.innerHTML = countryData.element.innerHTML;
        newRow.classList.add('table-success');
        const rowIndex = Array.from(semiFinalTable.rows).indexOf(countryData.element);
        if (rowIndex >= 0) semiFinalTable.deleteRow(rowIndex);
    }

    if (token !== activeRevealToken) return;
    timerDisplay.textContent = 'All countries revealed!';
    if (skipBtn) skipBtn.style.display = 'none';
    if (revealAllBtn) revealAllBtn.style.display = 'none';

    if (state.currentSemiFinal === 1) {
        const nextBtn = document.getElementById('nextSemiFinalButton');
        if (nextBtn) nextBtn.style.display = 'block';
    } else {
        document.getElementById('finaleButton').disabled = false;
        document.getElementById('dynamicVotingButton').disabled = false;
        if (simulateButton) simulateButton.disabled = false;
    }
}

function clearBroadcastHub() {
    if (document.getElementById('broadcastReadyHub')) {
        const resultsDiv = document.getElementById('results');
        if (resultsDiv) resultsDiv.innerHTML = '';
    }
}

export function simulateSemiFinalesDrawn() {
    if (!state.semiFinal1Results || !state.semiFinal2Results) {
        showToast('Please generate contest results first.', 'warning');
        return;
    }

    clearBroadcastHub();

    const loadBtn = document.getElementById('loadParticipantsButton');
    if (loadBtn) loadBtn.style.display = 'none';
    const yearInput = document.getElementById('participantsYear');
    const yearLabel = document.querySelector("label[for='participantsYear']");
    if (yearInput) yearInput.style.display = 'none';
    if (yearLabel) yearLabel.style.display = 'none';

    const existingDrawSimulation = document.querySelector('.draw-simulation');
    if (existingDrawSimulation) existingDrawSimulation.remove();

    const semi1Entries = Object.keys(state.semiFinal1Results.results).filter(c => state.semiFinal1Results.results[c].isCompeting);
    const semi2Entries = Object.keys(state.semiFinal2Results.results).filter(c => state.semiFinal2Results.results[c].isCompeting);
    const allCountries = [...semi1Entries, ...semi2Entries].sort();

    const drawSimulationDiv = document.createElement('div');
    drawSimulationDiv.className = 'col-12 draw-simulation mt-3';

    const card = document.createElement('div');
    card.className = 'card settings-card';
    const cardBody = document.createElement('div');
    cardBody.className = 'card-body';

    const title = document.createElement('h2');
    title.textContent = 'Semi-Final Draw Simulation';
    cardBody.appendChild(title);

    const revealBtn = document.createElement('button');
    revealBtn.id = 'revealDrawButton';
    revealBtn.className = 'btn btn-primary mt-3 mb-3';
    revealBtn.textContent = 'Reveal Draw Results';
    cardBody.appendChild(revealBtn);

    const row = document.createElement('div');
    row.className = 'row';

    const semi1Div = document.createElement('div');
    semi1Div.className = 'col-md-4';
    semi1Div.innerHTML = '<h3 class="h6 fw-bold mb-2">1st Semi-Final</h3><div class="table-responsive"><table class="table table-striped eurovision-table"><tbody id="semi1DrawnTable"></tbody></table></div>';

    const countriesDiv = document.createElement('div');
    countriesDiv.className = 'col-md-4';
    countriesDiv.innerHTML = '<h3 class="h6 fw-bold mb-2">Countries</h3><div class="table-responsive"><table class="table table-striped eurovision-table"><tbody id="allCountriesTable"></tbody></table></div>';
    const allTbody = countriesDiv.querySelector('tbody');

    allCountries.forEach(country => {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        const genre = state.semiFinal1Results.results[country]?.genre || state.semiFinal2Results.results[country]?.genre || '';
        td.appendChild(document.createTextNode(country + ' '));
        td.appendChild(utils.makeFlagSpan(country, 'ms-2'));
        const genreSpan = document.createElement('span');
        genreSpan.className = 'genre-info';
        genreSpan.textContent = ` (${genre})`;
        td.appendChild(genreSpan);
        tr.appendChild(td);
        allTbody.appendChild(tr);
    });

    const semi2Div = document.createElement('div');
    semi2Div.className = 'col-md-4';
    semi2Div.innerHTML = '<h3 class="h6 fw-bold mb-2">2nd Semi-Final</h3><div class="table-responsive"><table class="table table-striped eurovision-table"><tbody id="semi2DrawnTable"></tbody></table></div>';

    row.append(semi1Div, countriesDiv, semi2Div);
    cardBody.appendChild(row);
    card.appendChild(cardBody);
    drawSimulationDiv.appendChild(card);

    const settingsCard = document.querySelector('#settingsRow .settings-card');
    if (settingsCard) {
        settingsCard.insertAdjacentElement('afterend', drawSimulationDiv);
    } else {
        document.querySelector('.eurovision-simulator')?.appendChild(drawSimulationDiv);
    }

    drawSimulationDiv.scrollIntoView({ behavior: 'smooth', block: 'start' });

    revealBtn.addEventListener('click', async () => {
        const token = ++activeRevealToken;
        revealBtn.style.display = 'none';
        const semi1Table = document.getElementById('semi1DrawnTable');
        const semi2Table = document.getElementById('semi2DrawnTable');
        const allCountriesTable = document.getElementById('allCountriesTable');

        const semi1Set = new Set(semi1Entries);
        const semi2Set = new Set(semi2Entries);

        for (let index = 0; index < allCountries.length; index++) {
            if (token !== activeRevealToken) return;
            const country = allCountries[index];
            const sourceRow = allCountriesTable.rows[index];
            if (!sourceRow) continue;
            sourceRow.style.opacity = '0.5';

            const newRow = document.createElement('tr');
            newRow.innerHTML = sourceRow.innerHTML;
            newRow.style.animation = 'fadeIn 1s';

            if (semi1Set.has(country)) {
                semi1Table.appendChild(newRow);
            } else if (semi2Set.has(country)) {
                semi2Table.appendChild(newRow);
            }

            await utils.delay(1200);
        }
    });
}

export function simulateDynamicESCVoting(finalResults) {
    if (!finalResults || !finalResults.results) {
        showToast('Please generate the contest results first.', 'warning');
        return;
    }

    cancelActiveAnimations();
    clearBroadcastHub();
    document.getElementById('simulationArea')?.remove();
    const dynamicVotingArea = document.getElementById('dynamicVotingArea');
    if (!dynamicVotingArea) return;

    const { results, votingOrder } = finalResults;
    const juryVotingOrder = votingOrder.filter(v => Object.keys(results[v]?.juryVotesGiven || {}).length > 0);
    const competingCountries = Object.keys(results).filter(country => results[country].isCompeting);

    dynamicVotingArea.innerHTML = '';
    const totalCountries = competingCountries.length;
    const midPoint = Math.ceil(totalCountries / 2);
    const topHalf = competingCountries.slice(0, midPoint);
    const bottomHalf = competingCountries.slice(midPoint);

    const escTpl = document.getElementById('tpl-dyn-esc-table');
    const rowTpl = document.getElementById('tpl-dyn-esc-row');
    const boardWrapper = escTpl.content.firstElementChild.cloneNode(true);
    boardWrapper.classList.add('esc-split-board');
    dynamicVotingArea.appendChild(boardWrapper);

    // Auto-hide empty optional metadata columns (Song Title, Artist, Language)
    const hasSong = competingCountries.some(c => Boolean((results[c]?.songTitle || '').trim()));
    const hasArtist = competingCountries.some(c => Boolean((results[c]?.artistName || results[c]?.artist || '').trim()));
    const hasLang = competingCountries.some(c => Boolean((results[c]?.language || '').trim()));
    const activeMetaCols = (hasSong ? 1 : 0) + (hasArtist ? 1 : 0) + (hasLang ? 1 : 0);

    const tableContainer = boardWrapper.querySelector('#tableContainer');
    if (tableContainer) {
        if (activeMetaCols >= 2) {
            tableContainer.classList.add('has-extra-meta');
        } else if (activeMetaCols === 1) {
            tableContainer.classList.add('has-single-meta');
        }
    }

    const configureTableStructure = (tableId) => {
        const tableEl = boardWrapper.querySelector(`#${tableId}`);
        const headerRow = tableEl?.querySelector('thead tr');
        if (!tableEl || !headerRow) return;
        // Tag header columns by fixed template index before pruning optional metadata columns
        const headerClasses = [
            'col-rank',
            'col-country',
            'col-song',
            'col-artist',
            'col-lang',
            'col-genre',
            'col-vote',
            'col-jury',
            'col-tele',
            'col-total',
            'col-trend'
        ];
        headerClasses.forEach((cls, idx) => {
            headerRow.cells[idx]?.classList.add(cls);
        });
        // Fixed template column indices: 2 = Song Title, 3 = Artist, 4 = Language
        if (!hasLang) headerRow.cells[4]?.remove();
        if (!hasArtist) headerRow.cells[3]?.remove();
        if (!hasSong) headerRow.cells[2]?.remove();

        // Inject explicit <colgroup> matching active columns so table-layout: fixed is 100% rigid
        tableEl.querySelector('colgroup')?.remove();
        const colgroup = document.createElement('colgroup');
        const activeColClasses = [
            'col-rank',
            'col-country',
            ...(hasSong ? ['col-song'] : []),
            ...(hasArtist ? ['col-artist'] : []),
            ...(hasLang ? ['col-lang'] : []),
            'col-genre',
            'col-vote',
            'col-jury',
            'col-tele',
            'col-total',
            'col-trend'
        ];
        activeColClasses.forEach((cls) => {
            const col = document.createElement('col');
            col.className = cls;
            colgroup.appendChild(col);
        });
        tableEl.insertBefore(colgroup, tableEl.firstChild);
    };
    configureTableStructure('topHalfTable');
    configureTableStructure('bottomHalfTable');

    const fillTable = (tableId, countries, rankOffset) => {
        const tbody = document.getElementById(tableId).tBodies[0];
        countries.forEach((country, idx) => {
            const row = rowTpl.content.firstElementChild.cloneNode(true);
            row.dataset.country = country;
            row.querySelector('.rank').textContent = rankOffset + idx + 1;
            const cnameEl = row.querySelector('.cname');
            cnameEl.textContent = country;
            cnameEl.title = country;
            row.querySelector('.flag-icon').className = `flag-icon flag-icon-${utils.getCountryCode(country)}`;

            const songCell = row.querySelector('.song-col');
            if (hasSong) {
                const songText = results[country].songTitle || '-';
                songCell.textContent = songText;
                if (songText !== '-') songCell.title = songText;
            } else {
                songCell?.remove();
            }

            const artistCell = row.querySelector('.artist-col');
            if (hasArtist) {
                const artistText = results[country].artistName || results[country].artist || '-';
                artistCell.textContent = artistText;
                if (artistText !== '-') artistCell.title = artistText;
            } else {
                artistCell?.remove();
            }

            const langCell = row.querySelector('.lang-col');
            if (hasLang) {
                langCell.textContent = results[country].language || '-';
            } else {
                langCell?.remove();
            }

            const genreCell = row.querySelector('.genre');
            genreCell.textContent = results[country].genre;
            genreCell.title = results[country].genre || '';
            tbody.appendChild(row);
        });
    };
    fillTable('topHalfTable', topHalf, 0);
    fillTable('bottomHalfTable', bottomHalf, midPoint);

    let currentVotingIndex = 0;
    let isTelevotingMode = juryVotingOrder.length === 0;
    let currentTeleVoteIndex = 0;
    let isAnimating = false;
    let isVotingComplete = false;
    let inProgressStep = null; // null | { type: 'jury' | 'tele', index: number }
    const votedCountries = new Set();

    const scoreBoard = {};
    competingCountries.forEach(country => {
        scoreBoard[country] = { juryPoints: 0, telePoints: 0, totalPoints: 0 };
    });

    const sortedByJuryPoints = [...competingCountries].sort((a, b) => {
        return (results[a].juryTotal || 0) - (results[b].juryTotal || 0);
    });

    // Deterministic score calculation prevents any double-counting or drift on rapid clicks / skips
    function recomputeExactScoreBoard(completedJuries, completedTeles) {
        competingCountries.forEach(country => {
            scoreBoard[country] = { juryPoints: 0, telePoints: 0, totalPoints: 0 };
        });
        const jLimit = Math.min(completedJuries, juryVotingOrder.length);
        for (let i = 0; i < jLimit; i++) {
            const vc = juryVotingOrder[i];
            const juryVotes = results[vc]?.juryVotesGiven || {};
            Object.entries(juryVotes).forEach(([receiver, points]) => {
                if (scoreBoard[receiver]) {
                    scoreBoard[receiver].juryPoints += points;
                }
            });
        }
        const tLimit = Math.min(completedTeles, sortedByJuryPoints.length);
        for (let i = 0; i < tLimit; i++) {
            const c = sortedByJuryPoints[i];
            if (scoreBoard[c]) {
                scoreBoard[c].telePoints = results[c].teleTotal || 0;
            }
        }
        competingCountries.forEach(country => {
            const s = scoreBoard[country];
            s.totalPoints = s.juryPoints + s.telePoints;
        });
    }

    function clearVoteCell(cell) {
        if (!cell) return;
        cell.textContent = '';
        cell.className = 'current-jury';
    }

    function renderVotePill(cell, text, variant, animate = true) {
        if (!cell) return;
        cell.textContent = '';
        cell.className = 'current-jury';
        const pill = document.createElement('span');
        pill.className = `vote-pill${variant ? ` ${variant}` : ''}`;
        pill.textContent = String(text);
        cell.appendChild(pill);
        if (animate) {
            triggerMicroAnim(pill, 'vote-pop');
        }
    }

    function clearTransientEffects({ clearArrows = false, clearVotes = false } = {}) {
        boardWrapper.querySelectorAll('tbody tr').forEach(row => {
            row.classList.remove('twelve-point-flash', 'is-twelve-recipient', 'current-televote');
            if (clearArrows) {
                clearRowArrowTimer(row);
                row.classList.remove('moving-up', 'moving-down');
            }
            if (clearVotes) {
                clearVoteCell(row.querySelector('.current-jury'));
            }
        });
        boardWrapper.querySelectorAll('.vote-pop, .score-pulse').forEach(el => {
            el.classList.remove('vote-pop', 'score-pulse');
        });
    }

    function renderScores() {
        competingCountries.forEach(country => {
            const row = utils.findRowByCountry(boardWrapper, country);
            if (!row) return;
            const s = scoreBoard[country];
            row.querySelector('.jury-points').textContent = s.juryPoints;
            row.querySelector('.tele-points').textContent = s.telePoints;
            row.querySelector('.total-column').textContent = s.totalPoints;
        });
    }

    function commitInProgressStepImmediate() {
        if (!inProgressStep) return false;
        const step = inProgressStep;
        inProgressStep = null;

        activeRevealToken++;
        cancelActiveNumberTweens();
        clearBoardTimers();
        clearBoardFlipTimer(boardWrapper);

        if (step.type === 'jury') {
            const votingCountry = juryVotingOrder[step.index];
            const voteNum = step.index + 1;
            const totalJuries = juryVotingOrder.length;
            currentVotingIndex = Math.max(currentVotingIndex, step.index + 1);
            recomputeExactScoreBoard(currentVotingIndex, currentTeleVoteIndex);

            clearTransientEffects({ clearArrows: true, clearVotes: true });
            const juryVotes = results[votingCountry]?.juryVotesGiven || {};
            let twelveReceiver = null;
            Object.entries(juryVotes).forEach(([receiver, points]) => {
                const receiverRow = utils.findRowByCountry(boardWrapper, receiver);
                if (!receiverRow) return;
                let variant = 'is-low';
                if (points === 8) variant = 'is-8';
                else if (points === 10) variant = 'is-10';
                else if (points === 12) {
                    variant = 'is-12';
                    twelveReceiver = receiver;
                    receiverRow.classList.add('is-twelve-recipient');
                }
                renderVotePill(receiverRow.querySelector('.current-jury'), points, variant, false);
            });
            const voterRow = utils.findRowByCountry(boardWrapper, votingCountry);
            if (voterRow) {
                renderVotePill(voterRow.querySelector('.current-jury'), '●', 'is-voter', false);
            }
            if (twelveReceiver) {
                setHeaderTwelvePoints(votingCountry, twelveReceiver, voteNum, totalJuries);
            } else {
                setHeaderWithFlag('Voting Now:', votingCountry, `(${voteNum}/${totalJuries})`);
            }

            votedCountries.add(votingCountry);
            votedCountries.forEach(c => {
                utils.findRowByCountry(boardWrapper, c)?.classList.add('jury-voted');
            });

            if (currentVotingIndex >= juryVotingOrder.length) {
                isTelevotingMode = true;
                controls.disableSkip(false);
                nextVoteBtn.textContent = 'Reveal Next Televote';
            }
            isAnimating = false;
            updateTable(null, true, 0, true);
            return true;
        }

        if (step.type === 'tele') {
            const country = sortedByJuryPoints[step.index];
            currentTeleVoteIndex = Math.max(currentTeleVoteIndex, step.index + 1);
            recomputeExactScoreBoard(juryVotingOrder.length, currentTeleVoteIndex);
            clearTransientEffects({ clearArrows: true, clearVotes: true });
            const row = utils.findRowByCountry(boardWrapper, country);
            if (row) {
                row.classList.add('televoted');
                renderVotePill(row.querySelector('.current-jury'), `+${results[country].teleTotal || 0}`, 'is-tele', false);
            }
            if (currentTeleVoteIndex >= sortedByJuryPoints.length) {
                isVotingComplete = true;
            }
            isAnimating = false;
            updateTable(null, true, 0, true);
            if (currentTeleVoteIndex >= sortedByJuryPoints.length) {
                finishVotingUI();
            }
            return true;
        }
        return false;
    }

    function updateTable(callback = null, immediate = false, durationMs = 460, syncScores = true) {
        const topTableBody = boardWrapper.querySelector('#topHalfTable tbody');
        const bottomTableBody = boardWrapper.querySelector('#bottomHalfTable tbody');
        if (!topTableBody || !bottomTableBody) {
            if (callback) callback();
            return;
        }

        if (syncScores) {
            renderScores();
        }

        const topRows = Array.from(topTableBody.querySelectorAll('tr'));
        const bottomRows = Array.from(bottomTableBody.querySelectorAll('tr'));
        const allRows = [...topRows, ...bottomRows];

        const oldRankMap = new Map(allRows.map((row, index) => [row.dataset.country, index]));

        const sortedRows = [...allRows].sort((a, b) => compareLiveEntries(
            a.dataset.country, b.dataset.country, scoreBoard, results, isVotingComplete
        ));

        const newRankMap = new Map(sortedRows.map((row, index) => [row.dataset.country, index]));
        const newTopRows = sortedRows.slice(0, midPoint);
        const newBottomRows = sortedRows.slice(midPoint);

        animateFlipReorder({
            boardWrapper,
            allRows: sortedRows,
            oldRankMap,
            newRankMap,
            durationMs,
            directionClassDurationMs: 1100,
            immediate,
            applyReorder: () => {
                sortedRows.forEach((row, newIndex) => {
                    row.querySelector('.rank').textContent = newIndex + 1;
                });
                newTopRows.forEach(row => topTableBody.appendChild(row));
                newBottomRows.forEach(row => bottomTableBody.appendChild(row));
            },
            callback
        });
    }

    function updateTableAsync(token, durationMs = 460, syncScores = true) {
        if (token !== activeRevealToken) return Promise.resolve(false);
        return new Promise(resolve => {
            let settled = false;
            const done = (ok) => {
                if (settled) return;
                settled = true;
                pendingDelayResolvers.delete(done);
                resolve(ok);
            };
            pendingDelayResolvers.add(done);
            updateTable(() => done(token === activeRevealToken), false, durationMs, syncScores);
        });
    }

    const nextVoteBtn = document.getElementById('nextVoteButton');
    const votingHeader = document.getElementById('votingHeader');

    function setHeaderWithFlag(prefix, country, suffix) {
        votingHeader.innerHTML = '';
        votingHeader.appendChild(document.createTextNode(prefix + ' '));
        votingHeader.appendChild(utils.makeFlagSpan(country));
        votingHeader.appendChild(document.createTextNode(` ${country} ${suffix}`));
    }

    function setHeaderTwelvePoints(voter, receiver, idx, total) {
        votingHeader.innerHTML = '';
        votingHeader.appendChild(utils.makeFlagSpan(voter));
        votingHeader.appendChild(document.createTextNode(` ${voter} gives `));
        const badge = document.createElement('strong');
        badge.style.color = 'var(--gold)';
        badge.textContent = '12 POINTS';
        votingHeader.appendChild(badge);
        votingHeader.appendChild(document.createTextNode(' to '));
        votingHeader.appendChild(utils.makeFlagSpan(receiver));
        votingHeader.appendChild(document.createTextNode(` ${receiver} (${idx}/${total})`));
    }

    function finishVotingUI() {
        inProgressStep = null;
        isAnimating = false;
        clearTransientEffects({ clearArrows: true });
        nextVoteBtn.style.display = 'none';
        votingHeader.textContent = 'Voting Complete';
        controls.stop();
    }

    function getActiveProfile(fromAutoPlay) {
        return getSpeedProfile(fromAutoPlay ? controls.getSpeedMs() : 1300);
    }

    async function revealNextTelevote(fromAutoPlay = false) {
        const token = activeRevealToken;
        const profile = getActiveProfile(fromAutoPlay);

        if (currentTeleVoteIndex === 0) {
            competingCountries.forEach(country => {
                const row = utils.findRowByCountry(boardWrapper, country);
                if (row) {
                    clearVoteCell(row.querySelector('.current-jury'));
                    row.classList.remove('jury-voted', 'twelve-point-flash', 'is-twelve-recipient');
                }
            });
        }

        if (currentTeleVoteIndex >= sortedByJuryPoints.length) {
            inProgressStep = null;
            isAnimating = false;
            finishVotingUI();
            return;
        }

        const stepIndex = currentTeleVoteIndex;
        inProgressStep = { type: 'tele', index: stepIndex };

        const country = sortedByJuryPoints[stepIndex];
        const telePoints = results[country].teleTotal || 0;
        setHeaderWithFlag('Televoting Reveal:', country, `(${stepIndex + 1}/${sortedByJuryPoints.length})`);

        // Cleanly clear previous step highlights, arrows, and vote pills
        clearTransientEffects({ clearArrows: true, clearVotes: true });

        const row = utils.findRowByCountry(boardWrapper, country);
        if (!row) {
            currentTeleVoteIndex++;
            inProgressStep = null;
            isAnimating = false;
            return;
        }

        row.classList.add('current-televote');
        renderVotePill(row.querySelector('.current-jury'), `+${telePoints}`, 'is-tele', true);

        const leadOk = await waitBoardDelay(profile.teleLeadMs, token);
        if (!leadOk || token !== activeRevealToken) return;

        const prevTele = scoreBoard[country].telePoints;
        const prevTotal = scoreBoard[country].totalPoints;
        const nextTotal = scoreBoard[country].juryPoints + telePoints;

        scoreBoard[country].telePoints = telePoints;
        scoreBoard[country].totalPoints = nextTotal;

        const teleEl = row.querySelector('.tele-points');
        const totalEl = row.querySelector('.total-column');
        if (telePoints > 0) {
            triggerMicroAnim(totalEl, 'score-pulse');
        }

        await Promise.all([
            animateNumber(teleEl, prevTele, telePoints, profile.teleCountUpMs, token),
            animateNumber(totalEl, prevTotal, nextTotal, profile.teleCountUpMs, token)
        ]);
        if (token !== activeRevealToken) return;

        row.classList.remove('current-televote');
        row.classList.add('televoted');
        if (stepIndex >= sortedByJuryPoints.length - 1) {
            isVotingComplete = true;
        }

        const flipOk = await updateTableAsync(token, profile.flipMs, true);
        if (!flipOk || token !== activeRevealToken) return;

        currentTeleVoteIndex = stepIndex + 1;
        inProgressStep = null;
        isAnimating = false;
        if (currentTeleVoteIndex >= sortedByJuryPoints.length) {
            finishVotingUI();
        }
    }

    async function revealNextVote(fromAutoPlay = false) {
        if (isAnimating) {
            // Rapid manual click cleanly commits the in-flight step with exact deterministic scores
            if (!fromAutoPlay) {
                commitInProgressStepImmediate();
            }
            return;
        }

        if (!isTelevotingMode && currentVotingIndex < juryVotingOrder.length) {
            isAnimating = true;
            const stepIndex = currentVotingIndex;
            inProgressStep = { type: 'jury', index: stepIndex };
            const token = activeRevealToken;
            const profile = getActiveProfile(fromAutoPlay);

            // Guarantee baseline scoreBoard matches exact completed juries before starting
            recomputeExactScoreBoard(stepIndex, currentTeleVoteIndex);
            renderScores();

            const votingCountry = juryVotingOrder[stepIndex];
            const voteNum = stepIndex + 1;
            const totalJuries = juryVotingOrder.length;
            setHeaderWithFlag('Voting Now:', votingCountry, `(${voteNum}/${totalJuries})`);

            // Cleanly strip every previous vote pill, 12pt glow, and stale trend arrow
            clearTransientEffects({ clearArrows: true, clearVotes: true });

            const votingCountryRow = utils.findRowByCountry(boardWrapper, votingCountry);
            if (votingCountryRow) {
                renderVotePill(votingCountryRow.querySelector('.current-jury'), '●', 'is-voter', false);
            }

            const juryVotes = results[votingCountry]?.juryVotesGiven || {};
            const sortedEntries = Object.entries(juryVotes).sort((a, b) => a[1] - b[1]);
            const lowEntries = sortedEntries.filter(([, pts]) => pts < 12);
            const twelveEntries = sortedEntries.filter(([, pts]) => pts === 12);

            // Phase A: 1 -> 10 staggered cascade
            const phaseATweens = [];
            for (let i = 0; i < lowEntries.length; i++) {
                if (token !== activeRevealToken) return;
                const [receiver, points] = lowEntries[i];
                const s = scoreBoard[receiver];
                const receiverRow = utils.findRowByCountry(boardWrapper, receiver);

                if (s) {
                    const prevJury = s.juryPoints;
                    const prevTotal = s.totalPoints;
                    s.juryPoints += points;
                    s.totalPoints = s.juryPoints + s.telePoints;

                    if (receiverRow) {
                        let variant = 'is-low';
                        if (points === 8) variant = 'is-8';
                        else if (points === 10) variant = 'is-10';
                        renderVotePill(receiverRow.querySelector('.current-jury'), points, variant, true);

                        const juryEl = receiverRow.querySelector('.jury-points');
                        const totalEl = receiverRow.querySelector('.total-column');
                        triggerMicroAnim(totalEl, 'score-pulse');
                        phaseATweens.push(
                            animateNumber(juryEl, prevJury, s.juryPoints, profile.countUpMs, token),
                            animateNumber(totalEl, prevTotal, s.totalPoints, profile.countUpMs, token)
                        );
                    }
                }

                if (i < lowEntries.length - 1) {
                    const ok = await waitBoardDelay(profile.staggerMs, token);
                    if (!ok || token !== activeRevealToken) return;
                }
            }

            await Promise.all(phaseATweens);
            if (token !== activeRevealToken) return;

            if (lowEntries.length > 0) {
                const flipAOk = await updateTableAsync(token, profile.flipMs, true);
                if (!flipAOk || token !== activeRevealToken) return;
            }

            // Phase B: Dramatic 12 Points finale
            if (twelveEntries.length > 0) {
                const beatOk = await waitBoardDelay(profile.preTwelvePauseMs, token);
                if (!beatOk || token !== activeRevealToken) return;

                const phaseBTweens = [];
                for (const [receiver, points] of twelveEntries) {
                    setHeaderTwelvePoints(votingCountry, receiver, voteNum, totalJuries);
                    const s = scoreBoard[receiver];
                    const receiverRow = utils.findRowByCountry(boardWrapper, receiver);
                    if (s) {
                        const prevJury = s.juryPoints;
                        const prevTotal = s.totalPoints;
                        s.juryPoints += points;
                        s.totalPoints = s.juryPoints + s.telePoints;

                        if (receiverRow) {
                            renderVotePill(receiverRow.querySelector('.current-jury'), points, 'is-12', true);
                            receiverRow.classList.add('is-twelve-recipient');

                            const juryEl = receiverRow.querySelector('.jury-points');
                            const totalEl = receiverRow.querySelector('.total-column');
                            triggerMicroAnim(totalEl, 'score-pulse');
                            phaseBTweens.push(
                                animateNumber(juryEl, prevJury, s.juryPoints, profile.twelveCountUpMs, token),
                                animateNumber(totalEl, prevTotal, s.totalPoints, profile.twelveCountUpMs, token)
                            );
                        }
                    }
                }

                await Promise.all(phaseBTweens);
                if (token !== activeRevealToken) return;

                const flipBOk = await updateTableAsync(token, profile.flipMs, true);
                if (!flipBOk || token !== activeRevealToken) return;
            }

            votedCountries.add(votingCountry);
            votedCountries.forEach(country => {
                const row = utils.findRowByCountry(boardWrapper, country);
                if (row) row.classList.add('jury-voted');
            });

            currentVotingIndex = stepIndex + 1;
            inProgressStep = null;
            if (currentVotingIndex >= juryVotingOrder.length) {
                isTelevotingMode = true;
                controls.disableSkip(false);
                nextVoteBtn.textContent = 'Reveal Next Televote';
            }
            isAnimating = false;
        } else if (isTelevotingMode && currentTeleVoteIndex < sortedByJuryPoints.length) {
            isAnimating = true;
            await revealNextTelevote(fromAutoPlay);
        }
    }

    function applyRemainingJuryImmediate() {
        inProgressStep = null;
        for (let i = 0; i < juryVotingOrder.length; i++) {
            votedCountries.add(juryVotingOrder[i]);
        }
        currentVotingIndex = juryVotingOrder.length;
        recomputeExactScoreBoard(juryVotingOrder.length, currentTeleVoteIndex);

        clearTransientEffects({ clearArrows: true, clearVotes: true });
        competingCountries.forEach(country => {
            const row = utils.findRowByCountry(boardWrapper, country);
            if (row) {
                row.classList.remove('jury-voted');
            }
        });
        isTelevotingMode = true;
        isAnimating = false;
        nextVoteBtn.textContent = 'Reveal Next Televote';
        controls.disableSkip(false);
    }

    const controls = buildAutoPlayBar({
        canContinue: () => currentTeleVoteIndex < sortedByJuryPoints.length,
        onStep: (fromAutoPlay) => revealNextVote(fromAutoPlay),
        onSkipToTele: () => {
            activeRevealToken++;
            cancelActiveNumberTweens();
            clearBoardTimers();
            clearBoardFlipTimer(boardWrapper);
            applyRemainingJuryImmediate();
            votingHeader.textContent = `Televoting Ready (0/${sortedByJuryPoints.length})`;
            updateTable(null, true, 0, true);
        },
        onRevealAll: () => {
            activeRevealToken++;
            cancelActiveNumberTweens();
            clearBoardTimers();
            clearBoardFlipTimer(boardWrapper);
            applyRemainingJuryImmediate();
            currentTeleVoteIndex = sortedByJuryPoints.length;
            recomputeExactScoreBoard(juryVotingOrder.length, sortedByJuryPoints.length);
            competingCountries.forEach(c => {
                utils.findRowByCountry(boardWrapper, c)?.classList.add('televoted');
            });
            isVotingComplete = true;
            updateTable(finishVotingUI, true, 0, true);
        }
    });

    if (juryVotingOrder.length === 0) {
        controls.disableSkip(true);
        nextVoteBtn.textContent = 'Reveal Next Televote';
        votingHeader.textContent = `Televoting Ready (0/${sortedByJuryPoints.length})`;
    }

    votingHeader.insertAdjacentElement('afterend', controls.bar);
    nextVoteBtn.addEventListener('click', () => revealNextVote(false));
    state.activeExportTarget = dynamicVotingArea;
    dynamicVotingArea.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export function startClassicDynamicVoting() {
    if (!state.finalResults || !state.finalResults.results) {
        showToast('Please generate the contest results first.', 'warning');
        return;
    }

    cancelActiveAnimations();
    clearBroadcastHub();
    document.getElementById('simulationArea')?.remove();
    const dynamicVotingArea = document.getElementById('dynamicVotingArea');
    if (!dynamicVotingArea) return;

    const { results, votingOrder } = state.finalResults;
    const juryVotingOrder = votingOrder.filter(v => Object.keys(results[v]?.juryVotesGiven || {}).length > 0);
    const competingCountries = Object.keys(results).filter(country => results[country].isCompeting);

    dynamicVotingArea.innerHTML = '';

    const dynTpl = document.getElementById('tpl-dyn-voting-table');
    const rowTpl = document.getElementById('tpl-dyn-voting-row');
    const voterTpl = document.getElementById('tpl-voter-header');

    const boardWrapper = dynTpl.content.firstElementChild.cloneNode(true);
    const table = boardWrapper.querySelector('table');
    const theadRow = table.tHead.rows[0];
    const voterHeadersCell = theadRow.querySelector('.voter-headers-dyn');

    juryVotingOrder.forEach(country => {
        const vh = voterTpl.content.firstElementChild.cloneNode(true);
        vh.querySelector('.country-name').textContent = country;
        vh.querySelector('.flag-icon').className = `flag-icon flag-icon-${utils.getCountryCode(country)}`;
        voterHeadersCell.parentNode.insertBefore(vh, voterHeadersCell);
    });
    voterHeadersCell.remove();

    const tbody = table.tBodies[0];
    competingCountries.forEach((country, idx) => {
        const row = rowTpl.content.firstElementChild.cloneNode(true);
        row.dataset.country = country;
        row.querySelector('.rank').textContent = idx + 1;
        row.querySelector('.cname').textContent = country;
        row.querySelector('.flag-icon').className = `flag-icon flag-icon-${utils.getCountryCode(country)}`;
        row.querySelector('.song-col').textContent = results[country].songTitle || '-';
        row.querySelector('.artist-col').textContent = results[country].artistName || '-';
        row.querySelector('.lang-col').textContent = results[country].language || '-';
        row.querySelector('.genre').textContent = results[country].genre;

        const voteCellsCell = row.querySelector('.vote-cells-dyn');
        juryVotingOrder.forEach(voter => {
            const td = document.createElement('td');
            td.className = 'points-column';
            td.dataset.voter = voter;
            voteCellsCell.parentNode.insertBefore(td, voteCellsCell);
        });
        voteCellsCell.remove();
        tbody.appendChild(row);
    });

    dynamicVotingArea.appendChild(boardWrapper);

    const escScoreBoard = {};
    competingCountries.forEach(country => {
        escScoreBoard[country] = { juryPoints: 0, telePoints: 0, totalPoints: 0 };
    });

    let currentJuryIndex = 0;
    let isTelevotingMode = false;
    let teleRows = [];
    let currentTeleIndex = 0;
    let isAnimating = false;
    let isVotingComplete = false;

    const nextJuryBtn = document.getElementById('nextJuryButton');
    const revealTeleBtn = document.getElementById('revealTelevotingButton');

    function clearClassicTransient() {
        tbody.querySelectorAll('tr').forEach(r => {
            r.classList.remove('current-televote', 'highlight', 'twelve-point-flash');
        });
        tbody.querySelectorAll('.vote-pop, .score-pulse').forEach(el => {
            el.classList.remove('vote-pop', 'score-pulse');
        });
    }

    function renderEscScores() {
        competingCountries.forEach(country => {
            const row = utils.findRowByCountry(boardWrapper, country);
            if (!row) return;
            const s = escScoreBoard[country];
            row.querySelector('.jury-points').textContent = s.juryPoints;
            row.querySelector('.tele-points').textContent = s.telePoints;
            row.querySelector('.total-column').textContent = s.totalPoints;
        });
    }

    function updateTable(callback = null, immediate = false, durationMs = 460, syncScores = true) {
        if (syncScores) {
            renderEscScores();
        }
        const rows = Array.from(tbody.querySelectorAll('tr'));
        const oldRankMap = new Map(rows.map((row, index) => [row.dataset.country, index]));

        const sortedRows = [...rows].sort((a, b) => compareLiveEntries(
            a.dataset.country, b.dataset.country, escScoreBoard, results, isVotingComplete
        ));

        const newRankMap = new Map(sortedRows.map((row, index) => [row.dataset.country, index]));

        animateFlipReorder({
            boardWrapper,
            allRows: sortedRows,
            oldRankMap,
            newRankMap,
            durationMs,
            directionClassDurationMs: 1400,
            immediate,
            applyReorder: () => {
                sortedRows.forEach((row, newIndex) => {
                    row.querySelector('.rank').textContent = newIndex + 1;
                    tbody.appendChild(row);
                });
            },
            callback
        });
    }

    function updateTableAsync(token, durationMs = 460, syncScores = true) {
        if (token !== activeRevealToken) return Promise.resolve(false);
        return new Promise(resolve => {
            let settled = false;
            const done = (ok) => {
                if (settled) return;
                settled = true;
                pendingDelayResolvers.delete(done);
                resolve(ok);
            };
            pendingDelayResolvers.add(done);
            updateTable(() => done(token === activeRevealToken), false, durationMs, syncScores);
        });
    }

    function findVoterCell(row, votingCountry) {
        const cells = row.querySelectorAll('.points-column');
        for (const cell of cells) {
            if (cell.dataset.voter === votingCountry) return cell;
        }
        return null;
    }

    function applyVoterColumnImmediate(votingCountry) {
        const juryVotes = results[votingCountry]?.juryVotesGiven || {};
        Object.entries(juryVotes).forEach(([receiver, points]) => {
            if (escScoreBoard[receiver]) {
                escScoreBoard[receiver].juryPoints += points;
                escScoreBoard[receiver].totalPoints = escScoreBoard[receiver].juryPoints + escScoreBoard[receiver].telePoints;
            }
            const row = utils.findRowByCountry(boardWrapper, receiver);
            if (row) {
                const cell = findVoterCell(row, votingCountry);
                if (cell) {
                    cell.textContent = points;
                    cell.classList.add(`points-${points}`);
                    if (votingCountry === receiver) cell.classList.add('self-vote');
                }
            }
        });
    }

    function prepareTeleMode(hideSkip = false) {
        if (isTelevotingMode) return;
        isTelevotingMode = true;
        nextJuryBtn.style.display = 'none';
        revealTeleBtn.style.display = 'inline-block';
        revealTeleBtn.textContent = 'Reveal Next Televote';
        controls.disableSkip(hideSkip);

        teleRows = Array.from(tbody.querySelectorAll('tr')).sort((a, b) => {
            const aJury = escScoreBoard[a.dataset.country]?.juryPoints || 0;
            const bJury = escScoreBoard[b.dataset.country]?.juryPoints || 0;
            if (aJury !== bJury) return aJury - bJury;
            return (b.dataset.country || '').localeCompare(a.dataset.country || '');
        });
        currentTeleIndex = 0;
        const dbg = document.getElementById('debugInfo');
        if (dbg) dbg.textContent = `Jury complete — Televoting phase (0/${teleRows.length})`;
    }

    function getActiveProfile(fromAutoPlay) {
        return getSpeedProfile(fromAutoPlay ? controls.getSpeedMs() : 1300);
    }

    async function revealNextJury(fromAutoPlay = false) {
        if (isAnimating) return;
        if (currentJuryIndex >= juryVotingOrder.length) {
            prepareTeleMode(false);
            return;
        }

        isAnimating = true;
        nextJuryBtn.disabled = true;
        const token = activeRevealToken;
        const profile = getActiveProfile(fromAutoPlay);

        clearClassicTransient();

        const votingCountry = juryVotingOrder[currentJuryIndex];
        const juryNum = currentJuryIndex + 1;
        const totalJuries = juryVotingOrder.length;
        const dbg = document.getElementById('debugInfo');
        if (dbg) dbg.textContent = `Current Jury: ${votingCountry} (${juryNum}/${totalJuries})`;

        const juryVotes = results[votingCountry]?.juryVotesGiven || {};
        const sortedEntries = Object.entries(juryVotes).sort((a, b) => a[1] - b[1]);
        const lowEntries = sortedEntries.filter(([, pts]) => pts < 12);
        const twelveEntries = sortedEntries.filter(([, pts]) => pts === 12);

        // Phase A: 1 -> 10 staggered cascade into matrix column + score count-up
        const phaseATweens = [];
        for (let i = 0; i < lowEntries.length; i++) {
            if (token !== activeRevealToken) return;
            const [receiver, points] = lowEntries[i];
            const s = escScoreBoard[receiver];
            const row = utils.findRowByCountry(boardWrapper, receiver);

            if (s) {
                const prevJury = s.juryPoints;
                const prevTotal = s.totalPoints;
                s.juryPoints += points;
                s.totalPoints = s.juryPoints + s.telePoints;

                if (row) {
                    const cell = findVoterCell(row, votingCountry);
                    if (cell) {
                        cell.textContent = points;
                        cell.classList.add(`points-${points}`);
                        if (votingCountry === receiver) cell.classList.add('self-vote');
                        triggerMicroAnim(cell, 'vote-pop');
                    }
                    const juryEl = row.querySelector('.jury-points');
                    const totalEl = row.querySelector('.total-column');
                    triggerMicroAnim(totalEl, 'score-pulse');
                    phaseATweens.push(
                        animateNumber(juryEl, prevJury, s.juryPoints, profile.countUpMs, token),
                        animateNumber(totalEl, prevTotal, s.totalPoints, profile.countUpMs, token)
                    );
                }
            }

            if (i < lowEntries.length - 1) {
                const ok = await waitBoardDelay(profile.staggerMs, token);
                if (!ok || token !== activeRevealToken) return;
            }
        }

        await Promise.all(phaseATweens);
        if (token !== activeRevealToken) return;

        if (lowEntries.length > 0) {
            const flipAOk = await updateTableAsync(token, profile.flipMs, true);
            if (!flipAOk || token !== activeRevealToken) return;
        }

        // Phase B: Dramatic 12 Points
        if (twelveEntries.length > 0) {
            const beatOk = await waitBoardDelay(profile.preTwelvePauseMs, token);
            if (!beatOk || token !== activeRevealToken) return;

            const phaseBTweens = [];
            for (const [receiver, points] of twelveEntries) {
                if (dbg) dbg.textContent = `${votingCountry} gives 12 POINTS to ${receiver} (${juryNum}/${totalJuries})`;
                const s = escScoreBoard[receiver];
                const row = utils.findRowByCountry(boardWrapper, receiver);
                if (s) {
                    const prevJury = s.juryPoints;
                    const prevTotal = s.totalPoints;
                    s.juryPoints += points;
                    s.totalPoints = s.juryPoints + s.telePoints;

                    if (row) {
                        const cell = findVoterCell(row, votingCountry);
                        if (cell) {
                            cell.textContent = points;
                            cell.classList.add(`points-${points}`);
                            triggerMicroAnim(cell, 'vote-pop');
                        }
                        triggerMicroAnim(row, 'twelve-point-flash');

                        const juryEl = row.querySelector('.jury-points');
                        const totalEl = row.querySelector('.total-column');
                        triggerMicroAnim(totalEl, 'score-pulse');
                        phaseBTweens.push(
                            animateNumber(juryEl, prevJury, s.juryPoints, profile.twelveCountUpMs, token),
                            animateNumber(totalEl, prevTotal, s.totalPoints, profile.twelveCountUpMs, token)
                        );
                    }
                }
            }

            await Promise.all(phaseBTweens);
            if (token !== activeRevealToken) return;

            const flipBOk = await updateTableAsync(token, profile.flipMs, true);
            if (!flipBOk || token !== activeRevealToken) return;
        }

        currentJuryIndex++;
        isAnimating = false;
        nextJuryBtn.disabled = false;
        if (currentJuryIndex >= juryVotingOrder.length) {
            prepareTeleMode(false);
        }
    }

    async function revealNextTele(fromAutoPlay = false) {
        if (isAnimating) return;
        if (currentTeleIndex >= teleRows.length) {
            revealTeleBtn.style.display = 'none';
            controls.stop();
            return;
        }

        const row = teleRows[currentTeleIndex];
        const country = row.dataset.country;
        if (!country || !results[country]) {
            currentTeleIndex++;
            if (currentTeleIndex >= teleRows.length) revealTeleBtn.style.display = 'none';
            return;
        }

        isAnimating = true;
        revealTeleBtn.disabled = true;
        const token = activeRevealToken;
        const profile = getActiveProfile(fromAutoPlay);

        const telePoints = results[country].teleTotal;
        const dbg = document.getElementById('debugInfo');
        if (dbg) dbg.textContent = `Televote Reveal: ${country} (+${telePoints} pts) (${currentTeleIndex + 1}/${teleRows.length})`;

        tbody.querySelectorAll('tr.current-televote').forEach(r => r.classList.remove('current-televote'));
        row.classList.add('current-televote');

        const teleEl = row.querySelector('.tele-points');
        const totalEl = row.querySelector('.total-column');
        if (teleEl) {
            teleEl.textContent = `+${telePoints}`;
            triggerMicroAnim(teleEl, 'vote-pop');
        }

        const leadOk = await waitBoardDelay(profile.teleLeadMs, token);
        if (!leadOk || token !== activeRevealToken) return;

        const prevTele = escScoreBoard[country].telePoints;
        const prevTotal = escScoreBoard[country].totalPoints;
        const nextTotal = escScoreBoard[country].juryPoints + telePoints;

        escScoreBoard[country].telePoints = telePoints;
        escScoreBoard[country].totalPoints = nextTotal;

        teleEl?.classList.add('tele-points-revealed');
        row.querySelector('.receiving-country')?.classList.add('tele-points-revealed');
        if (telePoints > 0) {
            triggerMicroAnim(totalEl, 'score-pulse');
        }

        await Promise.all([
            animateNumber(teleEl, prevTele, telePoints, profile.teleCountUpMs, token),
            animateNumber(totalEl, prevTotal, nextTotal, profile.teleCountUpMs, token)
        ]);
        if (token !== activeRevealToken) return;

        row.classList.remove('current-televote');
        if (currentTeleIndex >= teleRows.length - 1) {
            isVotingComplete = true;
        }

        const flipOk = await updateTableAsync(token, profile.flipMs, true);
        if (!flipOk || token !== activeRevealToken) return;

        currentTeleIndex++;
        isAnimating = false;
        revealTeleBtn.disabled = false;
        if (currentTeleIndex >= teleRows.length) {
            revealTeleBtn.style.display = 'none';
            if (dbg) dbg.textContent = 'Voting Complete';
            controls.stop();
        }
    }

    const controls = buildAutoPlayBar({
        canContinue: () => !isTelevotingMode || currentTeleIndex < teleRows.length,
        onStep: async (fromAutoPlay) => {
            if (currentJuryIndex < juryVotingOrder.length) {
                await revealNextJury(fromAutoPlay);
            } else {
                if (!isTelevotingMode) prepareTeleMode(false);
                await revealNextTele(fromAutoPlay);
            }
        },
        onSkipToTele: () => {
            activeRevealToken++;
            cancelActiveNumberTweens();
            clearBoardTimers();
            clearClassicTransient();
            while (currentJuryIndex < juryVotingOrder.length) {
                applyVoterColumnImmediate(juryVotingOrder[currentJuryIndex]);
                currentJuryIndex++;
            }
            isAnimating = false;
            nextJuryBtn.disabled = false;
            updateTable(() => {
                prepareTeleMode(false);
                document.getElementById('debugInfo').textContent = 'All jury votes revealed — ready for Televoting';
            }, true, 0, true);
        },
        onRevealAll: () => {
            activeRevealToken++;
            cancelActiveNumberTweens();
            clearBoardTimers();
            clearClassicTransient();
            while (currentJuryIndex < juryVotingOrder.length) {
                applyVoterColumnImmediate(juryVotingOrder[currentJuryIndex]);
                currentJuryIndex++;
            }
            prepareTeleMode(false);
            while (currentTeleIndex < teleRows.length) {
                const r = teleRows[currentTeleIndex];
                const c = r.dataset.country;
                if (c && results[c]) {
                    escScoreBoard[c].telePoints = results[c].teleTotal;
                    escScoreBoard[c].totalPoints = escScoreBoard[c].juryPoints + results[c].teleTotal;
                    r.querySelector('.tele-points')?.classList.add('tele-points-revealed');
                    r.querySelector('.receiving-country')?.classList.add('tele-points-revealed');
                }
                currentTeleIndex++;
            }
            isAnimating = false;
            isVotingComplete = true;
            revealTeleBtn.disabled = false;
            revealTeleBtn.style.display = 'none';
            document.getElementById('debugInfo').textContent = 'Voting Complete';
            updateTable(null, true, 0, true);
        }
    });

    boardWrapper.querySelector('h2')?.insertAdjacentElement('afterend', controls.bar);
    nextJuryBtn.addEventListener('click', () => revealNextJury(false));
    revealTeleBtn.addEventListener('click', () => {
        if (!isTelevotingMode) prepareTeleMode(false);
        revealNextTele(false);
    });

    updateTable(null, true, 0, true);
    if (juryVotingOrder.length === 0) {
        prepareTeleMode(true);
    }

    state.activeExportTarget = dynamicVotingArea;
    dynamicVotingArea.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

let dynamicVotingInitialized = false;

export function initDynamicVoting() {
    if (dynamicVotingInitialized) return;
    dynamicVotingInitialized = true;

    document.getElementById('simulateButton')?.addEventListener('click', runSemiFinalReveal);
    document.getElementById('simulateSemiDrawButton')?.addEventListener('click', simulateSemiFinalesDrawn);
    document.getElementById('dynamicVotingButton')?.addEventListener('click', startClassicDynamicVoting);
    document.getElementById('dynamicESCVotingButton')?.addEventListener('click', () => {
        if (state.finalResults) {
            simulateDynamicESCVoting(state.finalResults);
        } else {
            showToast('Please generate the contest results first.', 'warning');
        }
    });

    document.addEventListener('click', (e) => {
        if (e.target && e.target.id === 'nextSemiFinalButton') {
            cancelActiveAnimations();
            state.currentSemiFinal = 2;
            hideSettingsShowSimulation();
            populateSemiFinalTable(state.semiFinal2Results.results);
            const simulateBtn = document.getElementById('simulateButton');
            if (simulateBtn) simulateBtn.disabled = false;
            runSemiFinalReveal();
        }
    });

    window.ESC = Object.assign(window.ESC || {}, {
        dynamicVoting: {
            cancelActiveAnimations,
            simulateDynamicESCVoting,
            simulateSemiFinalesDrawn,
            startClassicDynamicVoting
        }
    });
}
