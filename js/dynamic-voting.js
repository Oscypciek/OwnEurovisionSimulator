(() => {
    const ESC = window.ESC = window.ESC || {};
    const { state, utils } = ESC;

    let activeRevealToken = 0;
    let activeAutoPlayTimer = null;
    const pendingBoardTimers = new Set();

    function stopAutoPlay() {
        if (activeAutoPlayTimer) {
            clearInterval(activeAutoPlayTimer);
            activeAutoPlayTimer = null;
        }
    }

    function clearBoardTimers() {
        pendingBoardTimers.forEach(id => clearTimeout(id));
        pendingBoardTimers.clear();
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

    function cancelActiveAnimations() {
        activeRevealToken++;
        stopAutoPlay();
        clearBoardTimers();
    }

    function compareLiveEntries(aCountry, bCountry, scoreBoard, results, isVotingComplete) {
        const sa = scoreBoard[aCountry] || { juryPoints: 0, telePoints: 0, totalPoints: 0 };
        const sb = scoreBoard[bCountry] || { juryPoints: 0, telePoints: 0, totalPoints: 0 };
        if (sb.totalPoints !== sa.totalPoints) return sb.totalPoints - sa.totalPoints;
        if (isVotingComplete && results[aCountry] && results[bCountry]) {
            return ESC.voting.tiebreaker(results[aCountry], results[bCountry]);
        }
        if (sb.telePoints !== sa.telePoints) return sb.telePoints - sa.telePoints;
        if (sb.juryPoints !== sa.juryPoints) return sb.juryPoints - sa.juryPoints;
        return (aCountry || '').localeCompare(bCountry || '');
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
        const setPlaying = (playing) => {
            isPlaying = playing;
            stopAutoPlay();
            if (playing) {
                playBtn.className = 'btn btn-danger btn-sm';
                playBtn.innerHTML = '<i class="bi bi-pause-fill me-1"></i>Pause';
                const interval = parseInt(speedSel.value, 10) || 1300;
                onStep();
                activeAutoPlayTimer = setInterval(() => {
                    if (!canContinue()) {
                        setPlaying(false);
                        return;
                    }
                    onStep();
                }, interval);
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
            if (isPlaying) setPlaying(true);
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
        return { bar, stop: () => setPlaying(false), disableSkip: () => { skipBtn.disabled = true; } };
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

        const semiTable = document.createElement('table');
        semiTable.id = 'semiFinalTable';
        semiTable.className = 'table table-striped eurovision-table';
        semiTable.innerHTML = '<thead><tr><th>Country</th><th>Song Title</th><th>Artist</th><th>Language</th><th>Genre</th></tr></thead><tbody></tbody>';
        left.appendChild(semiTable);
        row.appendChild(left);

        const right = document.createElement('div');
        right.className = 'col-md-6';
        const h3Right = document.createElement('h3');
        h3Right.textContent = 'Qualified Countries';
        right.appendChild(h3Right);

        const qualTable = document.createElement('table');
        qualTable.id = 'qualifiedTable';
        qualTable.className = 'table table-striped eurovision-table';
        qualTable.innerHTML = '<thead><tr><th>Country</th><th>Song Title</th><th>Artist</th><th>Language</th><th>Genre</th></tr></thead><tbody></tbody>';
        right.appendChild(qualTable);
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
            alert('Please generate the contest results first.');
            return;
        }

        const token = ++activeRevealToken;
        stopAutoPlay();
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
            ESC.voting.getQualifiers(semiObj.results, 10).map(q => q.name)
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

    function simulateSemiFinalesDrawn() {
        if (!state.semiFinal1Results || !state.semiFinal2Results) {
            alert('Please generate contest results first.');
            return;
        }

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

    function simulateDynamicESCVoting(finalResults) {
        if (!finalResults || !finalResults.results) {
            alert('Please generate the contest results first.');
            return;
        }

        cancelActiveAnimations();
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

        const fillTable = (tableId, countries, rankOffset) => {
            const tbody = document.getElementById(tableId).tBodies[0];
            countries.forEach((country, idx) => {
                const row = rowTpl.content.firstElementChild.cloneNode(true);
                row.dataset.country = country;
                row.querySelector('.rank').textContent = rankOffset + idx + 1;
                row.querySelector('.cname').textContent = country;
                row.querySelector('.flag-icon').className = `flag-icon flag-icon-${utils.getCountryCode(country)}`;
                row.querySelector('.song-col').textContent = results[country].songTitle || '-';
                row.querySelector('.artist-col').textContent = results[country].artistName || '-';
                row.querySelector('.lang-col').textContent = results[country].language || '-';
                row.querySelector('.genre').textContent = results[country].genre;
                tbody.appendChild(row);
            });
        };
        fillTable('topHalfTable', topHalf, 0);
        fillTable('bottomHalfTable', bottomHalf, midPoint);

        let currentVotingIndex = 0;
        let isTelevotingRevealed = juryVotingOrder.length === 0;
        let isTelevotingStarted = false;
        let currentTeleVoteIndex = 0;
        let isAnimating = false;
        let isVotingComplete = false;
        const votedCountries = new Set();

        const scoreBoard = {};
        competingCountries.forEach(country => {
            scoreBoard[country] = { juryPoints: 0, telePoints: 0, totalPoints: 0 };
        });

        const sortedByJuryPoints = [...competingCountries].sort((a, b) => {
            return (results[a].juryTotal || 0) - (results[b].juryTotal || 0);
        });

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

        function updateTable(callback = null, immediate = false) {
            const topTableBody = boardWrapper.querySelector('#topHalfTable tbody');
            const bottomTableBody = boardWrapper.querySelector('#bottomHalfTable tbody');
            if (!topTableBody || !bottomTableBody) return;

            renderScores();

            const topRows = Array.from(topTableBody.querySelectorAll('tr'));
            const bottomRows = Array.from(bottomTableBody.querySelectorAll('tr'));
            const allRows = [...topRows, ...bottomRows];

            const topPositions = new Map(topRows.map((row, index) => [row.dataset.country, index]));
            const bottomPositions = new Map(bottomRows.map((row, index) => [row.dataset.country, index]));

            allRows.sort((a, b) => compareLiveEntries(
                a.dataset.country, b.dataset.country, scoreBoard, results, isVotingComplete
            ));

            allRows.forEach((row, newIndex) => {
                row.querySelector('.rank').textContent = newIndex + 1;
            });

            const newTopRows = allRows.slice(0, midPoint);
            const newBottomRows = allRows.slice(midPoint);

            if (immediate) {
                newTopRows.forEach(r => { r.style.transform = 'none'; r.classList.remove('moving-up', 'moving-down'); topTableBody.appendChild(r); });
                newBottomRows.forEach(r => { r.style.transform = 'none'; r.classList.remove('moving-up', 'moving-down'); bottomTableBody.appendChild(r); });
                if (callback) callback();
                return;
            }

            const animateRows = (rows, tableBody, positions) => {
                rows.forEach((row, newIndex) => {
                    const oldIndex = positions.get(row.dataset.country);
                    if (oldIndex !== undefined && newIndex !== oldIndex) {
                        const direction = newIndex > oldIndex ? 'moving-down' : 'moving-up';
                        row.classList.add(direction);
                        scheduleBoardTimer(() => row.classList.remove(direction), 1000);
                        const distance = (newIndex - oldIndex) * row.offsetHeight;
                        row.style.transform = `translateY(${distance}px)`;
                    }
                });

                scheduleBoardTimer(() => {
                    rows.forEach(row => {
                        row.style.transform = 'none';
                        tableBody.appendChild(row);
                    });
                }, 500);
            };

            animateRows(newTopRows, topTableBody, topPositions);
            animateRows(newBottomRows, bottomTableBody, bottomPositions);

            scheduleBoardTimer(() => {
                if (callback) callback();
            }, 520);
        }

        const nextVoteBtn = document.getElementById('nextVoteButton');
        const votingHeader = document.getElementById('votingHeader');

        function setHeaderWithFlag(prefix, country, suffix) {
            votingHeader.innerHTML = '';
            votingHeader.appendChild(document.createTextNode(prefix + ' '));
            votingHeader.appendChild(utils.makeFlagSpan(country));
            votingHeader.appendChild(document.createTextNode(` ${country} ${suffix}`));
        }

        function finishVotingUI() {
            nextVoteBtn.style.display = 'none';
            votingHeader.textContent = 'Voting Complete';
            controls.stop();
        }

        function revealNextTelevote() {
            if (currentTeleVoteIndex === 0) {
                competingCountries.forEach(country => {
                    const row = utils.findRowByCountry(boardWrapper, country);
                    if (row) {
                        const cell = row.querySelector('.current-jury');
                        cell.textContent = '';
                        cell.className = 'current-jury';
                        row.classList.remove('jury-voted');
                    }
                });
            }

            if (currentTeleVoteIndex < sortedByJuryPoints.length) {
                const country = sortedByJuryPoints[currentTeleVoteIndex];
                setHeaderWithFlag('Televoting Reveal:', country, `(${currentTeleVoteIndex + 1}/${sortedByJuryPoints.length})`);

                const row = utils.findRowByCountry(boardWrapper, country);
                if (!row) {
                    currentTeleVoteIndex++;
                    isAnimating = false;
                    nextVoteBtn.disabled = false;
                    return;
                }

                const telePoints = results[country].teleTotal;
                scoreBoard[country].telePoints = telePoints;
                scoreBoard[country].totalPoints = scoreBoard[country].juryPoints + telePoints;
                row.classList.add('televoted');
                if (currentTeleVoteIndex >= sortedByJuryPoints.length - 1) {
                    isVotingComplete = true;
                }

                updateTable(() => {
                    currentTeleVoteIndex++;
                    isAnimating = false;
                    nextVoteBtn.disabled = false;
                    if (currentTeleVoteIndex >= sortedByJuryPoints.length) {
                        finishVotingUI();
                    }
                });
            }
        }

        function revealNextVote() {
            if (isAnimating) return;

            if (currentVotingIndex < juryVotingOrder.length && !isTelevotingRevealed) {
                isAnimating = true;
                nextVoteBtn.disabled = true;

                const votingCountry = juryVotingOrder[currentVotingIndex];
                setHeaderWithFlag('Voting Now:', votingCountry, `(${currentVotingIndex + 1}/${juryVotingOrder.length})`);

                competingCountries.forEach(country => {
                    const row = utils.findRowByCountry(boardWrapper, country);
                    if (row) {
                        const cell = row.querySelector('.current-jury');
                        cell.textContent = '';
                        cell.className = 'current-jury';
                    }
                });

                const votingCountryRow = utils.findRowByCountry(boardWrapper, votingCountry);
                if (votingCountryRow) {
                    votingCountryRow.querySelector('.current-jury').classList.add('voting-country');
                }

                const juryVotes = results[votingCountry]?.juryVotesGiven || {};
                Object.entries(juryVotes)
                    .sort((a, b) => a[1] - b[1])
                    .forEach(([receiver, points]) => {
                        if (scoreBoard[receiver]) {
                            scoreBoard[receiver].juryPoints += points;
                            scoreBoard[receiver].totalPoints = scoreBoard[receiver].juryPoints + scoreBoard[receiver].telePoints;
                        }
                        const receiverRow = utils.findRowByCountry(boardWrapper, receiver);
                        if (receiverRow) {
                            const cell = receiverRow.querySelector('.current-jury');
                            let cls = 'current-jury';
                            if (points === 8) cls += ' jury-points-8';
                            else if (points === 10) cls += ' jury-points-10';
                            else if (points === 12) cls += ' jury-points-12';
                            cell.className = cls;
                            cell.textContent = points;
                        }
                    });

                updateTable(() => {
                    votedCountries.add(votingCountry);
                    votedCountries.forEach(country => {
                        const row = utils.findRowByCountry(boardWrapper, country);
                        if (row) row.classList.add('jury-voted');
                    });

                    currentVotingIndex++;
                    if (currentVotingIndex >= juryVotingOrder.length) {
                        isTelevotingRevealed = true;
                        controls.disableSkip();
                    }
                    isAnimating = false;
                    nextVoteBtn.disabled = false;
                });
            } else if (isTelevotingRevealed && !isTelevotingStarted) {
                votingHeader.textContent = `Preparing Televoting Results… (0/${sortedByJuryPoints.length})`;
                isTelevotingStarted = true;
                controls.disableSkip();
            } else if (isTelevotingStarted && currentTeleVoteIndex < sortedByJuryPoints.length) {
                isAnimating = true;
                nextVoteBtn.disabled = true;
                revealNextTelevote();
            }
        }

        function applyRemainingJuryImmediate() {
            while (currentVotingIndex < juryVotingOrder.length) {
                const vc = juryVotingOrder[currentVotingIndex];
                const juryVotes = results[vc]?.juryVotesGiven || {};
                Object.entries(juryVotes).forEach(([receiver, points]) => {
                    if (scoreBoard[receiver]) {
                        scoreBoard[receiver].juryPoints += points;
                        scoreBoard[receiver].totalPoints = scoreBoard[receiver].juryPoints + scoreBoard[receiver].telePoints;
                    }
                });
                votedCountries.add(vc);
                currentVotingIndex++;
            }
            competingCountries.forEach(country => {
                const row = utils.findRowByCountry(boardWrapper, country);
                if (row) {
                    const cell = row.querySelector('.current-jury');
                    cell.textContent = '';
                    cell.className = 'current-jury';
                    row.classList.remove('jury-voted');
                }
            });
            isTelevotingRevealed = true;
            isTelevotingStarted = true;
            isAnimating = false;
            nextVoteBtn.disabled = false;
            controls.disableSkip();
        }

        const controls = buildAutoPlayBar({
            canContinue: () => currentTeleVoteIndex < sortedByJuryPoints.length,
            onStep: revealNextVote,
            onSkipToTele: () => {
                activeRevealToken++;
                clearBoardTimers();
                applyRemainingJuryImmediate();
                votingHeader.textContent = `Televoting Ready (0/${sortedByJuryPoints.length})`;
                updateTable(null, true);
            },
            onRevealAll: () => {
                activeRevealToken++;
                clearBoardTimers();
                applyRemainingJuryImmediate();
                while (currentTeleVoteIndex < sortedByJuryPoints.length) {
                    const c = sortedByJuryPoints[currentTeleVoteIndex];
                    scoreBoard[c].telePoints = results[c].teleTotal;
                    scoreBoard[c].totalPoints = scoreBoard[c].juryPoints + results[c].teleTotal;
                    utils.findRowByCountry(boardWrapper, c)?.classList.add('televoted');
                    currentTeleVoteIndex++;
                }
                isVotingComplete = true;
                updateTable(finishVotingUI, true);
            }
        });

        votingHeader.insertAdjacentElement('afterend', controls.bar);
        nextVoteBtn.addEventListener('click', revealNextVote);
        state.activeExportTarget = dynamicVotingArea;
        dynamicVotingArea.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function startClassicDynamicVoting() {
        if (!state.finalResults || !state.finalResults.results) {
            alert('Please generate the contest results first.');
            return;
        }

        cancelActiveAnimations();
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

        function updateTable(callback = null, immediate = false) {
            renderEscScores();
            const rows = Array.from(tbody.querySelectorAll('tr'));
            const currentPositions = new Map(rows.map((row, index) => [row.dataset.country, index]));

            rows.sort((a, b) => compareLiveEntries(
                a.dataset.country, b.dataset.country, escScoreBoard, results, isVotingComplete
            ));

            rows.forEach((row, newIndex) => {
                const oldIndex = currentPositions.get(row.dataset.country);
                row.querySelector('.rank').textContent = newIndex + 1;

                if (!immediate && oldIndex !== undefined && newIndex !== oldIndex) {
                    const direction = newIndex > oldIndex ? 'moving-down' : 'moving-up';
                    row.classList.add(direction);
                    scheduleBoardTimer(() => row.classList.remove(direction), 2500);
                    const distance = (newIndex - oldIndex) * row.offsetHeight;
                    row.style.transform = `translateY(${distance}px)`;
                }
            });

            if (immediate) {
                rows.forEach(row => {
                    row.style.transform = 'none';
                    row.classList.remove('moving-up', 'moving-down');
                    tbody.appendChild(row);
                });
                if (callback) callback();
                return;
            }

            scheduleBoardTimer(() => {
                rows.forEach(row => {
                    row.style.transform = 'none';
                    tbody.appendChild(row);
                });
                if (callback) callback();
            }, 800);
        }

        function applyVoterColumn(votingCountry) {
            const juryVotes = results[votingCountry]?.juryVotesGiven || {};
            Object.entries(juryVotes).forEach(([receiver, points]) => {
                if (escScoreBoard[receiver]) {
                    escScoreBoard[receiver].juryPoints += points;
                    escScoreBoard[receiver].totalPoints = escScoreBoard[receiver].juryPoints + escScoreBoard[receiver].telePoints;
                }
                const row = utils.findRowByCountry(boardWrapper, receiver);
                if (row) {
                    const cells = row.querySelectorAll('.points-column');
                    for (const cell of cells) {
                        if (cell.dataset.voter === votingCountry) {
                            cell.textContent = points;
                            cell.classList.add(`points-${points}`, 'fade-in');
                            if (votingCountry === receiver) cell.classList.add('self-vote');
                            break;
                        }
                    }
                }
            });
        }

        function prepareTeleMode() {
            if (isTelevotingMode) return;
            isTelevotingMode = true;
            nextJuryBtn.style.display = 'none';
            revealTeleBtn.style.display = 'inline-block';
            revealTeleBtn.textContent = 'Reveal Next Televote';
            controls.disableSkip();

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

        function revealNextJury() {
            if (isAnimating) return;
            if (currentJuryIndex >= juryVotingOrder.length) {
                prepareTeleMode();
                return;
            }

            isAnimating = true;
            nextJuryBtn.disabled = true;

            const votingCountry = juryVotingOrder[currentJuryIndex];
            document.getElementById('debugInfo').textContent = `Current Jury: ${votingCountry} (${currentJuryIndex + 1}/${juryVotingOrder.length})`;
            applyVoterColumn(votingCountry);

            currentJuryIndex++;
            updateTable(() => {
                isAnimating = false;
                nextJuryBtn.disabled = false;
                if (currentJuryIndex >= juryVotingOrder.length) {
                    nextJuryBtn.style.display = 'none';
                    revealTeleBtn.style.display = 'inline-block';
                    controls.disableSkip();
                }
            });
        }

        async function revealNextTele() {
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

            const telePoints = results[country].teleTotal;
            escScoreBoard[country].telePoints = telePoints;
            escScoreBoard[country].totalPoints = escScoreBoard[country].juryPoints + telePoints;
            const dbg = document.getElementById('debugInfo');
            if (dbg) dbg.textContent = `Televote Reveal: ${country} (${currentTeleIndex + 1}/${teleRows.length})`;

            row.classList.add('current-televote');
            await utils.delay(900);
            if (token !== activeRevealToken) return;

            row.querySelector('.tele-points')?.classList.add('tele-points-revealed', 'fade-in');
            row.querySelector('.receiving-country')?.classList.add('tele-points-revealed', 'fade-in');
            row.classList.add('highlight');
            row.classList.remove('current-televote');

            await utils.delay(600);
            if (token !== activeRevealToken) return;

            row.classList.remove('highlight');
            if (currentTeleIndex >= teleRows.length - 1) {
                isVotingComplete = true;
            }
            updateTable(() => {
                currentTeleIndex++;
                isAnimating = false;
                revealTeleBtn.disabled = false;
                if (currentTeleIndex >= teleRows.length) {
                    revealTeleBtn.style.display = 'none';
                    if (dbg) dbg.textContent = 'Voting Complete';
                    controls.stop();
                }
            });
        }

        const controls = buildAutoPlayBar({
            canContinue: () => !isTelevotingMode || currentTeleIndex < teleRows.length,
            onStep: () => {
                if (currentJuryIndex < juryVotingOrder.length) {
                    revealNextJury();
                } else {
                    if (!isTelevotingMode) prepareTeleMode();
                    revealNextTele();
                }
            },
            onSkipToTele: () => {
                activeRevealToken++;
                clearBoardTimers();
                tbody.querySelectorAll('tr').forEach(r => r.classList.remove('current-televote', 'highlight'));
                while (currentJuryIndex < juryVotingOrder.length) {
                    applyVoterColumn(juryVotingOrder[currentJuryIndex]);
                    currentJuryIndex++;
                }
                isAnimating = false;
                nextJuryBtn.disabled = false;
                updateTable(() => {
                    prepareTeleMode();
                    document.getElementById('debugInfo').textContent = 'All jury votes revealed — ready for Televoting';
                }, true);
            },
            onRevealAll: () => {
                activeRevealToken++;
                clearBoardTimers();
                tbody.querySelectorAll('tr').forEach(r => r.classList.remove('current-televote', 'highlight'));
                while (currentJuryIndex < juryVotingOrder.length) {
                    applyVoterColumn(juryVotingOrder[currentJuryIndex]);
                    currentJuryIndex++;
                }
                prepareTeleMode();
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
                updateTable(null, true);
            }
        });

        boardWrapper.querySelector('h2')?.insertAdjacentElement('afterend', controls.bar);
        nextJuryBtn.addEventListener('click', revealNextJury);
        revealTeleBtn.addEventListener('click', () => {
            if (!isTelevotingMode) prepareTeleMode();
            revealNextTele();
        });

        updateTable(null, true);
        state.activeExportTarget = dynamicVotingArea;
        dynamicVotingArea.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    document.getElementById('simulateButton')?.addEventListener('click', runSemiFinalReveal);
    document.getElementById('simulateSemiDrawButton')?.addEventListener('click', simulateSemiFinalesDrawn);
    document.getElementById('dynamicVotingButton')?.addEventListener('click', startClassicDynamicVoting);
    document.getElementById('dynamicESCVotingButton')?.addEventListener('click', () => {
        if (state.finalResults) {
            simulateDynamicESCVoting(state.finalResults);
        } else {
            alert('Please generate the contest results first.');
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

    ESC.dynamicVoting = {
        cancelActiveAnimations,
        simulateDynamicESCVoting,
        simulateSemiFinalesDrawn,
        startClassicDynamicVoting
    };
})();
