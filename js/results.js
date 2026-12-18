(() => {
    const ESC = window.ESC = window.ESC || {};
    const { state, utils } = ESC;

    function formatPlacementCell(cell, placement, score, totalCount) {
        cell.innerHTML = '';
        if (score === 0) {
            cell.dataset.sortValue = String(totalCount);
            const span = document.createElement('span');
            span.className = 'text-danger fw-bold';
            span.textContent = `${totalCount} (0p)`;
            cell.appendChild(span);
        } else {
            delete cell.dataset.sortValue;
            cell.textContent = placement;
        }
    }

    function setResultRowCountry(row, countryName, runningOrder) {
        const countryCell = row.cells[1];
        const label = row.querySelector('.country-label');
        const flag = row.querySelector('.flag-icon');
        countryCell.dataset.sortValue = countryName;
        countryCell.querySelector('.ro-badge')?.remove();
        if (runningOrder && label) {
            const ro = document.createElement('span');
            ro.className = 'ro-badge';
            ro.title = 'Running Order';
            ro.textContent = `#${runningOrder}`;
            countryCell.insertBefore(ro, label);
        }
        if (label) label.textContent = countryName;
        if (flag) flag.className = `flag-icon flag-icon-${utils.getCountryCode(countryName)} ms-2`;
    }

    function createVotingChart(resultsObj, title, isTele = false) {
        if (!isTele && state.selectedVotingSystem === 'noJurySemi' && !title.includes('Final')) {
            return null;
        }

        const { results: voteResults, votingOrder } = resultsObj;
        const activeVoters = votingOrder.filter(voter => {
            const votes = isTele ? voteResults[voter]?.teleVotesGiven : voteResults[voter]?.juryVotesGiven;
            return votes && Object.keys(votes).length > 0;
        });
        if (activeVoters.length === 0) {
            return null;
        }

        const sortedCountries = Object.keys(voteResults)
            .filter(country => voteResults[country].isCompeting)
            .sort((a, b) => {
                const totalA = isTele ? voteResults[a].teleTotal : voteResults[a].juryTotal;
                const totalB = isTele ? voteResults[b].teleTotal : voteResults[b].juryTotal;
                return totalB - totalA;
            });

        const chartTpl = document.getElementById('tpl-voting-chart');
        const voterTpl = document.getElementById('tpl-voter-header');
        const rowTpl = document.getElementById('tpl-chart-row');

        const clone = chartTpl.content.firstElementChild.cloneNode(true);
        const table = clone.querySelector('table');
        const theadRow = table.tHead.rows[0];
        const voterHeadersCell = theadRow.querySelector('.voter-headers');

        activeVoters.forEach(country => {
            const vh = voterTpl.content.firstElementChild.cloneNode(true);
            vh.querySelector('.country-name').textContent = country;
            vh.querySelector('.flag-icon').className = `flag-icon flag-icon-${utils.getCountryCode(country)}`;
            voterHeadersCell.parentNode.insertBefore(vh, voterHeadersCell);
        });
        voterHeadersCell.remove();

        const tbody = table.tBodies[0];
        sortedCountries.forEach(receiver => {
            const row = rowTpl.content.firstElementChild.cloneNode(true);
            row.querySelector('.recv-name').textContent = receiver;
            row.querySelector('.flag-icon').className = `flag-icon flag-icon-${utils.getCountryCode(receiver)}`;
            row.querySelector('.song-col').textContent = voteResults[receiver].songTitle || '-';
            row.querySelector('.artist-col').textContent = voteResults[receiver].artistName || '-';
            row.querySelector('.lang-col').textContent = voteResults[receiver].language || '-';
            row.querySelector('.genre-col').textContent = voteResults[receiver].genre;

            const voteCellsCell = row.querySelector('.vote-cells');
            activeVoters.forEach(voter => {
                const td = document.createElement('td');
                if (!voteResults[voter]) {
                    voteCellsCell.parentNode.insertBefore(td, voteCellsCell);
                    return;
                }
                const points = voter !== receiver
                    ? (isTele ? voteResults[voter].teleVotesGiven[receiver] : voteResults[voter].juryVotesGiven[receiver]) || ''
                    : '';
                td.className = voter === receiver ? 'self-vote' : (points ? `points-${points}` : '');
                td.textContent = points;
                voteCellsCell.parentNode.insertBefore(td, voteCellsCell);
            });
            voteCellsCell.remove();

            row.querySelector('.total-column').textContent = isTele ? voteResults[receiver].teleTotal : voteResults[receiver].juryTotal;
            tbody.appendChild(row);
        });

        const wrapper = document.createElement('div');
        const heading = document.createElement('h3');
        heading.className = 'results-headline mt-3';
        heading.textContent = title;
        wrapper.append(heading, clone);
        return wrapper;
    }

    function createSummaryTable(sortedCountries, results) {
        const totalCountries = sortedCountries.length;
        const midPoint = Math.ceil(totalCountries / 2);
        const topHalf = sortedCountries.slice(0, midPoint);
        const bottomHalf = sortedCountries.slice(midPoint);

        const buildTable = (countries, startRank) => {
            const table = document.createElement('table');
            table.className = 'table table-striped eurovision-table';
            table.innerHTML = '<thead><tr><th>Rank</th><th>Country</th><th>Song Title</th><th>Total Points</th></tr></thead><tbody></tbody>';
            const tbody = table.tBodies[0];

            countries.forEach((country, i) => {
                const totalPoints = results[country].juryTotal + results[country].teleTotal;
                const rank = String(startRank + i + 1).padStart(2, '0');
                const tr = document.createElement('tr');

                const tdRank = document.createElement('td');
                const rankBox = document.createElement('span');
                rankBox.className = 'rank-box';
                rankBox.textContent = rank;
                tdRank.appendChild(rankBox);

                const tdCountry = document.createElement('td');
                tdCountry.appendChild(utils.makeFlagSpan(country, 'me-1'));
                tdCountry.appendChild(document.createTextNode(' ' + country));

                const tdSong = document.createElement('td');
                tdSong.style.fontStyle = 'italic';
                tdSong.textContent = results[country].songTitle || '-';

                const tdTotal = document.createElement('td');
                tdTotal.textContent = String(totalPoints);

                tr.append(tdRank, tdCountry, tdSong, tdTotal);
                tbody.appendChild(tr);
            });
            return table;
        };

        const wrapper = document.createElement('div');
        wrapper.className = 'mt-4';
        const heading = document.createElement('h2');
        heading.className = 'results-headline';
        heading.textContent = 'Final Summary';
        wrapper.appendChild(heading);

        const row = document.createElement('div');
        row.className = 'row';
        const left = document.createElement('div');
        left.className = 'col-md-6';
        left.appendChild(buildTable(topHalf, 0));
        const right = document.createElement('div');
        right.className = 'col-md-6';
        right.appendChild(buildTable(bottomHalf, midPoint));
        row.append(left, right);
        wrapper.appendChild(row);
        return wrapper;
    }

    async function exportElementAsPng(targetEl, filenamePrefix) {
        if (typeof html2canvas !== 'function') {
            alert('html2canvas failed to load (offline?). Cannot export to PNG.');
            return;
        }
        const isDark = document.body.classList.contains('dark-mode');
        try {
            const canvas = await html2canvas(targetEl, {
                backgroundColor: isDark ? '#131311' : '#F7F6F2',
                scale: 2
            });
            canvas.toBlob(blob => {
                if (!blob) {
                    alert('Could not create PNG.');
                    return;
                }
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `${filenamePrefix}_${new Date().toISOString().slice(0, 10)}.png`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
            }, 'image/png');
        } catch (err) {
            console.error('PNG export error:', err);
            alert('PNG export failed: ' + err.message);
        }
    }

    function buildRecapTile(label, country, mainText, subText) {
        const tile = document.createElement('div');
        tile.className = 'recap-tile';

        const lbl = document.createElement('div');
        lbl.className = 'recap-tile-label';
        lbl.textContent = label;
        tile.appendChild(lbl);

        const val = document.createElement('div');
        val.className = 'recap-tile-value';
        if (country) {
            val.appendChild(utils.makeFlagSpan(country, 'me-2'));
        }
        val.appendChild(document.createTextNode(mainText));
        tile.appendChild(val);

        if (subText) {
            const sub = document.createElement('div');
            sub.className = 'recap-tile-sub';
            sub.textContent = subText;
            tile.appendChild(sub);
        }
        return tile;
    }

    function createRecapCard(sortedCountryNames, results) {
        if (!sortedCountryNames || sortedCountryNames.length === 0) return null;

        const card = document.createElement('div');
        card.className = 'recap-card';

        const header = document.createElement('div');
        header.className = 'd-flex flex-wrap justify-content-between align-items-center gap-2';
        const title = document.createElement('h3');
        title.className = 'm-0 results-headline';
        title.textContent = 'Contest Recap & Highlights';

        const exportBtn = document.createElement('button');
        exportBtn.type = 'button';
        exportBtn.className = 'btn btn-outline-secondary btn-sm';
        exportBtn.innerHTML = '<i class="bi bi-image" aria-hidden="true"></i>Export Recap PNG';
        exportBtn.addEventListener('click', () => exportElementAsPng(card, 'eurovision_recap'));
        header.append(title, exportBtn);
        card.appendChild(header);

        const grid = document.createElement('div');
        grid.className = 'recap-grid';

        const medals = ['Winner · 1st', 'Runner-Up · 2nd', 'Third Place · 3rd'];
        sortedCountryNames.slice(0, 3).forEach((country, idx) => {
            const r = results[country];
            const total = r.juryTotal + r.teleTotal;
            const songLine = r.songTitle ? `"${r.songTitle}"` + (r.artistName ? ` — ${r.artistName}` : '') : r.genre;
            grid.appendChild(buildRecapTile(
                medals[idx],
                country,
                `${country} (${total} pts)`,
                `${songLine} · J: ${r.juryTotal} / T: ${r.teleTotal}`
            ));
        });

        // Fan favorite (tele > jury) & Jury darling (jury > tele)
        let bestTeleDiff = { name: null, diff: 0 };
        let bestJuryDiff = { name: null, diff: 0 };
        sortedCountryNames.forEach(c => {
            const r = results[c];
            const teleAdv = r.teleTotal - r.juryTotal;
            const juryAdv = r.juryTotal - r.teleTotal;
            if (teleAdv > bestTeleDiff.diff) bestTeleDiff = { name: c, diff: teleAdv };
            if (juryAdv > bestJuryDiff.diff) bestJuryDiff = { name: c, diff: juryAdv };
        });

        if (bestTeleDiff.name) {
            const r = results[bestTeleDiff.name];
            grid.appendChild(buildRecapTile(
                'Televote Favorite',
                bestTeleDiff.name,
                `${bestTeleDiff.name} (+${bestTeleDiff.diff} vs Jury)`,
                `Tele: ${r.teleTotal} pts · Jury: ${r.juryTotal} pts`
            ));
        }

        if (bestJuryDiff.name) {
            const r = results[bestJuryDiff.name];
            grid.appendChild(buildRecapTile(
                'Jury Darling',
                bestJuryDiff.name,
                `${bestJuryDiff.name} (+${bestJuryDiff.diff} vs Tele)`,
                `Jury: ${r.juryTotal} pts · Tele: ${r.teleTotal} pts`
            ));
        }

        // Semi-final shocks if semi-finals were played
        if (state.semiFinal1Results && state.semiFinal2Results) {
            const finalSet = new Set(sortedCountryNames);
            const allSemiEntries = [
                ...Object.entries(state.semiFinal1Results.results),
                ...Object.entries(state.semiFinal2Results.results)
            ].filter(([, d]) => d.isCompeting);

            const qualifiers = allSemiEntries.filter(([name]) => finalSet.has(name));
            const nonQualifiers = allSemiEntries.filter(([name]) => !finalSet.has(name));

            if (qualifiers.length > 0) {
                const underdogQ = qualifiers.reduce((best, cur) => {
                    const bAvg = ((best[1].baseJuryOdds ?? best[1].juryOdds) + (best[1].baseTeleOdds ?? best[1].teleOdds)) / 2;
                    const cAvg = ((cur[1].baseJuryOdds ?? cur[1].juryOdds) + (cur[1].baseTeleOdds ?? cur[1].teleOdds)) / 2;
                    return cAvg > bAvg ? cur : best;
                });
                grid.appendChild(buildRecapTile(
                    'Underdog Qualifier',
                    underdogQ[0],
                    underdogQ[0],
                    `Qualified with ${underdogQ[1].juryTotal + underdogQ[1].teleTotal} SF pts`
                ));
            }

            if (nonQualifiers.length > 0) {
                const shockNQ = nonQualifiers.reduce((best, cur) => {
                    const bAvg = ((best[1].baseJuryOdds ?? best[1].juryOdds) + (best[1].baseTeleOdds ?? best[1].teleOdds)) / 2;
                    const cAvg = ((cur[1].baseJuryOdds ?? cur[1].juryOdds) + (cur[1].baseTeleOdds ?? cur[1].teleOdds)) / 2;
                    return cAvg < bAvg ? cur : best;
                });
                grid.appendChild(buildRecapTile(
                    'Shock Non-Qualifier',
                    shockNQ[0],
                    shockNQ[0],
                    `Eliminated with ${shockNQ[1].juryTotal + shockNQ[1].teleTotal} SF pts`
                ));
            }
        }

        card.appendChild(grid);
        return card;
    }

    function displayResults(results, countries, votingOrder, includeSummary = false) {
        const resultsDiv = document.getElementById('results');
        if (!resultsDiv) return;

        const countryNames = countries.map(c => typeof c === 'string' ? c : c.name);
        const sortedCountryNames = [...countryNames].sort((a, b) => ESC.voting.tiebreaker(results[a], results[b]));

        resultsDiv.innerHTML = '';

        const recap = createRecapCard(sortedCountryNames, results);
        if (recap) resultsDiv.appendChild(recap);

        const juryChart = createVotingChart({ results, votingOrder }, 'Jury Voting - Final', false);
        const teleChart = createVotingChart({ results, votingOrder }, 'Televoting - Final', true);
        if (juryChart) resultsDiv.appendChild(juryChart);
        if (teleChart) resultsDiv.appendChild(teleChart);

        const heading = document.createElement('h2');
        heading.className = 'results-headline mt-3';
        heading.textContent = 'Final Results';
        resultsDiv.appendChild(heading);

        const tableWrap = document.createElement('div');
        tableWrap.className = 'table-responsive';
        const table = document.createElement('table');
        table.className = 'table table-striped eurovision-table';
        table.innerHTML = '<thead><tr><th class="text-center">Rank</th><th>Country</th><th>Song Title</th><th>Artist</th><th>Language</th><th>Genre</th><th>Scenography</th><th class="points">Jury</th><th class="points">Tele</th><th class="points">Total</th><th class="placement">Jury Pos.</th><th class="placement">Tele Pos.</th></tr></thead><tbody></tbody>';

        const tbody = table.tBodies[0];
        const rowTpl = document.getElementById('tpl-result-row');
        const totalCompeting = sortedCountryNames.length;

        sortedCountryNames.forEach((country, index) => {
            const row = rowTpl.content.firstElementChild.cloneNode(true);
            const r = results[country];
            if (r.isAQ) row.classList.add('auto-qualifier');

            row.querySelector('.rank-col').textContent = index + 1;
            setResultRowCountry(row, country, r.runningOrder);

            row.querySelector('.song-col').textContent = r.songTitle || '-';
            row.querySelector('.artist-col').textContent = r.artistName || '-';
            row.querySelector('.lang-col').textContent = r.language || '-';
            row.querySelector('.genre-col').textContent = r.genre;
            row.querySelector('.sceno-col').textContent = r.scenography || 'Minimal';
            row.querySelector('.jury-pts-col').textContent = r.juryTotal;
            row.querySelector('.tele-pts-col').textContent = r.teleTotal;
            row.querySelector('.total-pts-col').textContent = r.juryTotal + r.teleTotal;
            formatPlacementCell(row.querySelector('.jury-place-col'), r.juryPlacement, r.juryTotal, totalCompeting);
            formatPlacementCell(row.querySelector('.tele-place-col'), r.telePlacement, r.teleTotal, totalCompeting);
            tbody.appendChild(row);
        });

        tableWrap.appendChild(table);
        resultsDiv.appendChild(tableWrap);

        if (includeSummary) {
            resultsDiv.appendChild(createSummaryTable(sortedCountryNames, results));
        }

        state.activeExportTarget = resultsDiv;
    }

    function displayFinalResults(finalResults) {
        const { results, votingOrder } = finalResults;
        const competingCountries = Object.keys(results).filter(country => results[country].isCompeting);
        displayResults(results, competingCountries, votingOrder, true);
        document.getElementById('results')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function createSemiFinalTable(semiFinal) {
        const isCurrent = state.selectedVotingSystem === 'current';
        const sortedCountries = Object.keys(semiFinal.results)
            .filter(c => semiFinal.results[c].isCompeting)
            .sort((a, b) => {
                const ra = semiFinal.results[a];
                const rb = semiFinal.results[b];
                if (isCurrent) {
                    const totalA = ra.juryTotal + ra.teleTotal;
                    const totalB = rb.juryTotal + rb.teleTotal;
                    if (totalA !== totalB) return totalB - totalA;
                }
                if (rb.teleTotal !== ra.teleTotal) return rb.teleTotal - ra.teleTotal;
                return ESC.voting.tiebreaker(ra, rb);
            });

        const tableWrap = document.createElement('div');
        tableWrap.className = 'table-responsive';
        const table = document.createElement('table');
        table.className = 'table table-striped eurovision-table';

        if (isCurrent) {
            table.innerHTML = '<thead><tr><th class="text-center">Rank</th><th>Country</th><th>Song Title</th><th>Artist</th><th>Language</th><th>Genre</th><th>Scenography</th><th class="points">Jury</th><th class="points">Tele</th><th class="points">Total</th><th class="placement">Jury Pos.</th><th class="placement">Tele Pos.</th></tr></thead><tbody></tbody>';
        } else {
            table.innerHTML = '<thead><tr><th class="text-center">Rank</th><th>Country</th><th>Song Title</th><th>Artist</th><th>Language</th><th>Genre</th><th>Scenography</th><th class="points">Tele Points</th></tr></thead><tbody></tbody>';
        }

        const tbody = table.tBodies[0];
        const rowTpl = document.getElementById('tpl-result-row');
        const totalCount = sortedCountries.length;

        sortedCountries.forEach((country, index) => {
            const r = semiFinal.results[country];
            const row = rowTpl.content.firstElementChild.cloneNode(true);
            if (index >= 10) row.classList.add('non-qualifier');

            row.querySelector('.rank-col').textContent = index + 1;
            setResultRowCountry(row, country, r.runningOrder);

            row.querySelector('.song-col').textContent = r.songTitle || '-';
            row.querySelector('.artist-col').textContent = r.artistName || '-';
            row.querySelector('.lang-col').textContent = r.language || '-';
            row.querySelector('.genre-col').textContent = r.genre;
            row.querySelector('.sceno-col').textContent = r.scenography || 'Minimal';
            row.querySelector('.tele-pts-col').textContent = r.teleTotal;

            if (isCurrent) {
                row.querySelector('.jury-pts-col').textContent = r.juryTotal;
                row.querySelector('.total-pts-col').textContent = r.juryTotal + r.teleTotal;
                formatPlacementCell(row.querySelector('.jury-place-col'), r.juryPlacement, r.juryTotal, totalCount);
                formatPlacementCell(row.querySelector('.tele-place-col'), r.telePlacement, r.teleTotal, totalCount);
            } else {
                row.querySelector('.jury-pts-col')?.remove();
                row.querySelector('.total-pts-col')?.remove();
                row.querySelector('.jury-place-col')?.remove();
                row.querySelector('.tele-place-col')?.remove();
            }
            tbody.appendChild(row);
        });

        tableWrap.appendChild(table);
        return tableWrap;
    }

    function displaySemiFinals(semiFinal, title) {
        const chartContainer = document.getElementById('chartContainer');
        if (!chartContainer || !semiFinal) return;

        chartContainer.style.display = 'block';
        chartContainer.innerHTML = '';

        const heading = document.createElement('h3');
        heading.className = 'results-headline';
        heading.textContent = `${title} Results`;
        chartContainer.appendChild(heading);
        chartContainer.appendChild(createSemiFinalTable(semiFinal));

        if (state.selectedVotingSystem === 'current') {
            const juryChart = createVotingChart(semiFinal, `Jury Voting - ${title}`, false);
            if (juryChart) chartContainer.appendChild(juryChart);
        }
        const teleChart = createVotingChart(semiFinal, `Televoting - ${title}`, true);
        if (teleChart) chartContainer.appendChild(teleChart);

        state.activeExportTarget = chartContainer;
        chartContainer.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    // ---- Sortable static result/chart tables ----
    function makeTableSortable(table) {
        if (!table || table.dataset.sortableInitialized === '1') return;
        table.dataset.sortableInitialized = '1';
        const tbody = table.tBodies[0];
        if (!tbody) return;
        const headers = table.tHead ? table.tHead.rows[0]?.cells : null;
        if (!headers) return;

        Array.from(headers).forEach((th, colIndex) => {
            th.style.cursor = 'pointer';
            th.title = th.title ? `${th.title} (click to sort)` : 'Click to sort';
            th.addEventListener('click', () => {
                const rows = Array.from(tbody.rows);
                if (rows.length < 2) return;

                const currentDir = table.dataset.sortCol === String(colIndex)
                    ? (table.dataset.sortDir === 'asc' ? 'desc' : 'asc')
                    : 'asc';
                table.dataset.sortCol = String(colIndex);
                table.dataset.sortDir = currentDir;
                const dir = currentDir === 'asc' ? 1 : -1;

                const cellValue = (row) => {
                    const c = row.cells[colIndex];
                    if (!c) return '';
                    const raw = c.dataset.sortValue !== undefined ? c.dataset.sortValue : c.textContent;
                    return raw.trim();
                };
                const isNumericColumn = rows.every(r => {
                    const v = cellValue(r).replace(/[,\s]/g, '');
                    return v === '' || !Number.isNaN(Number(v));
                });

                rows.sort((a, b) => {
                    const va = cellValue(a);
                    const vb = cellValue(b);
                    if (isNumericColumn) {
                        const na = parseFloat(va.replace(/[,\s]/g, '')) || 0;
                        const nb = parseFloat(vb.replace(/[,\s]/g, '')) || 0;
                        return (na - nb) * dir;
                    }
                    return va.localeCompare(vb) * dir;
                });
                rows.forEach(r => tbody.appendChild(r));

                Array.from(headers).forEach(h => {
                    h.dataset.sortArrow = '';
                    h.querySelector('.sort-indicator')?.remove();
                });
                const arrow = currentDir === 'asc' ? '▲' : '▼';
                th.dataset.sortArrow = arrow;
                const indicator = document.createElement('span');
                indicator.className = 'sort-indicator';
                indicator.textContent = ` ${arrow}`;
                th.appendChild(indicator);
            });
        });
    }

    (function setupTableObserver() {
        const observer = new MutationObserver(() => {
            document.querySelectorAll('#results .eurovision-table, #chartContainer .eurovision-table')
                .forEach(makeTableSortable);
        });
        ['results', 'chartContainer'].forEach(id => {
            const el = document.getElementById(id);
            if (el) observer.observe(el, { childList: true, subtree: true });
        });
    })();

    // ---- Export CSV & PNG ----
    function buildResultsCsv() {
        if (!state.finalResults || !state.finalResults.results) return null;
        const { results } = state.finalResults;
        const competing = Object.keys(results)
            .filter(c => results[c].isCompeting)
            .sort((a, b) => ESC.voting.tiebreaker(results[a], results[b]));

        const headers = ['Rank', 'Running Order', 'Country', 'Song Title', 'Artist', 'Language', 'Genre', 'Scenography', 'Jury Points', 'Tele Points', 'Total Points'];
        const escapeCsv = v => {
            const s = (v === null || v === undefined) ? '' : String(v);
            return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        };

        const lines = [headers.join(',')];
        competing.forEach((c, i) => {
            const r = results[c];
            lines.push([
                i + 1, r.runningOrder || '', c, r.songTitle, r.artistName, r.language,
                r.genre, r.scenography, r.juryTotal, r.teleTotal,
                r.juryTotal + r.teleTotal
            ].map(escapeCsv).join(','));
        });
        return lines.join('\n');
    }

    function refreshExportButtons() {
        const hasResults = Boolean(state.finalResults && state.finalResults.results);
        const csvBtn = document.getElementById('exportCsvButton');
        const pngBtn = document.getElementById('exportPngButton');
        if (csvBtn) csvBtn.disabled = !hasResults;
        if (pngBtn) pngBtn.disabled = !hasResults;
    }

    document.getElementById('exportCsvButton')?.addEventListener('click', () => {
        const csv = buildResultsCsv();
        if (!csv) {
            alert('Generate the contest first — there are no results to export yet.');
            return;
        }
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `eurovision_results_${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    });

    document.getElementById('exportPngButton')?.addEventListener('click', async () => {
        const candidates = [
            state.activeExportTarget,
            document.getElementById('dynamicVotingArea'),
            document.getElementById('chartContainer'),
            document.getElementById('results')
        ];
        const target = candidates.find(el => el && el.children.length > 0 && el.offsetWidth > 0);
        if (!target) {
            alert('Nothing visible to export yet. Generate or open a results view first.');
            return;
        }
        await exportElementAsPng(target, 'eurovision_results');
    });

    ESC.results = {
        displayResults,
        displayFinalResults,
        displaySemiFinals,
        createVotingChart,
        refreshExportButtons
    };
})();
