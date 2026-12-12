(() => {
    const ESC = window.ESC = window.ESC || {};
    const { state, utils } = ESC;

    // Cloudflare Worker + D1 API endpoint for global leaderboard & stats
    const LEADERBOARD_API_URL = 'https://eurovision-leaderboard.tvgunwo69.workers.dev';

    const SUBMIT_COOLDOWN_MS = 30000;
    const LEADERBOARD_CACHE_KEY = 'esc_lb_cache_v1';
    const LOCAL_STATS_KEY = 'esc_local_stats_v1';
    const CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes client cache
    const REFRESH_COOLDOWN_MS = 15000;

    let lastManualRefreshTs = 0;

    function isKnownCountry(name) {
        return typeof name === 'string' && Boolean(state.countryCodeMapData && state.countryCodeMapData[name]);
    }

    function getApiBase() {
        return LEADERBOARD_API_URL.trim().replace(/\/+$/, '');
    }

    function canSubmit(quiet = false) {
        const lastSubmit = localStorage.getItem('esc_last_submit_ts');
        if (!lastSubmit) return true;
        const elapsed = Date.now() - parseInt(lastSubmit, 10);
        if (elapsed < SUBMIT_COOLDOWN_MS) {
            if (!quiet) {
                const remaining = Math.ceil((SUBMIT_COOLDOWN_MS - elapsed) / 1000);
                alert(`Cooldown: wait ${remaining}s before submitting again.`);
            }
            return false;
        }
        return true;
    }

    function markSubmitted() {
        localStorage.setItem('esc_last_submit_ts', Date.now().toString());
    }

    function readLocalStats() {
        try {
            const raw = localStorage.getItem(LOCAL_STATS_KEY);
            if (!raw) return { source: 'local', totalSims: 0, winCounts: {}, extended: {} };
            const parsed = JSON.parse(raw);
            return {
                source: 'local',
                totalSims: parsed.totalSims || 0,
                winCounts: parsed.winCounts || {},
                extended: parsed.extended || {}
            };
        } catch {
            return { source: 'local', totalSims: 0, winCounts: {}, extended: {} };
        }
    }

    function saveResultLocally(winner, extendedStats) {
        const current = readLocalStats();
        current.totalSims += 1;
        current.winCounts[winner] = (current.winCounts[winner] || 0) + 1;
        if (extendedStats && typeof extendedStats === 'object') {
            Object.entries(extendedStats).forEach(([catKey, country]) => {
                if (typeof country === 'string' && country.trim()) {
                    current.extended[catKey] = current.extended[catKey] || {};
                    current.extended[catKey][country] = (current.extended[catKey][country] || 0) + 1;
                }
            });
        }
        try {
            localStorage.setItem(LOCAL_STATS_KEY, JSON.stringify(current));
        } catch {
            // Ignore quota errors
        }
    }

    async function saveResult(winner, countryCount, votingSystem, extendedStats) {
        if (typeof winner !== 'string' || !winner.trim()) return false;

        // Always update local stats (even when global API is offline or unconfigured)
        saveResultLocally(winner, extendedStats);

        const apiBase = getApiBase();
        if (!apiBase || !isKnownCountry(winner)) return true;
        if (!canSubmit(true)) return false;

        try {
            const payload = { winner };
            if (extendedStats && typeof extendedStats === 'object') {
                const cleanExt = {};
                Object.entries(extendedStats).forEach(([catKey, countryName]) => {
                    if (isKnownCountry(countryName)) {
                        cleanExt[catKey] = countryName;
                    }
                });
                if (Object.keys(cleanExt).length > 0) {
                    payload.extended = cleanExt;
                }
            }

            const resp = await fetch(`${apiBase}/submit`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            if (resp.ok) {
                markSubmitted();
                localStorage.removeItem(LEADERBOARD_CACHE_KEY);
                return true;
            }
            console.warn('Global leaderboard submit returned:', resp.status);
            return false;
        } catch (err) {
            console.warn('Global leaderboard submit skipped:', err.message);
            return false;
        }
    }

    function computeExtendedStats(results, competing) {
        const stats = {
            lastPlace: null,
            most12s: null,
            most0pts: null,
            biggestJuryFlop: null,
            biggestTeleFlop: null,
            biggestGap: null,
            juryTeleMismatch: null,
            highestTeleScore: null,
            highestJuryScore: null,
            mostCountriesVoted: null
        };

        if (!competing || competing.length === 0) return stats;

        const entries = competing.map(name => {
            const r = results[name];
            const total = r.juryTotal + r.teleTotal;
            const teleReceived = Object.values(r.teleVotesReceived || {});
            const juryReceived = Object.values(r.juryVotesReceived || {});
            const total12s = teleReceived.filter(v => v === 12).length + juryReceived.filter(v => v === 12).length;
            const votersGavePts = new Set([
                ...Object.entries(r.teleVotesReceived || {}).filter(([, v]) => v > 0).map(([k]) => k),
                ...Object.entries(r.juryVotesReceived || {}).filter(([, v]) => v > 0).map(([k]) => k)
            ]).size;
            const gap = Math.abs(r.juryTotal - r.teleTotal);
            return {
                name,
                total,
                juryTotal: r.juryTotal,
                teleTotal: r.teleTotal,
                total12s,
                votersGavePts,
                gap,
                juryPlacement: r.juryPlacement,
                telePlacement: r.telePlacement
            };
        });

        stats.lastPlace = entries.reduce((worst, c) => c.total < worst.total ? c : worst).name;

        const best12s = entries.reduce((best, c) => c.total12s > best.total12s ? c : best);
        if (best12s.total12s > 0) stats.most12s = best12s.name;

        const zeros = entries.filter(c => c.total === 0);
        if (zeros.length > 0) stats.most0pts = zeros[0].name;

        const juryFlop = entries.reduce((worst, c) => {
            const worstRatio = worst.juryTotal > 0 ? worst.teleTotal / worst.juryTotal : worst.teleTotal;
            const cRatio = c.juryTotal > 0 ? c.teleTotal / c.juryTotal : c.teleTotal;
            return cRatio > worstRatio ? c : worst;
        });
        if (juryFlop.teleTotal > juryFlop.juryTotal) {
            stats.biggestJuryFlop = juryFlop.name;
        }

        const teleFlop = entries.reduce((worst, c) => {
            const worstRatio = worst.teleTotal > 0 ? worst.juryTotal / worst.teleTotal : worst.juryTotal;
            const cRatio = c.teleTotal > 0 ? c.juryTotal / c.teleTotal : c.juryTotal;
            return cRatio > worstRatio ? c : worst;
        });
        if (teleFlop.juryTotal > teleFlop.teleTotal) {
            stats.biggestTeleFlop = teleFlop.name;
        }

        stats.biggestGap = entries.reduce((worst, c) => c.gap > worst.gap ? c : worst).name;

        let maxMismatch = -1;
        let mismatchName = null;
        entries.forEach(c => {
            if (typeof c.juryPlacement === 'number' && typeof c.telePlacement === 'number') {
                const m = Math.abs(c.juryPlacement - c.telePlacement);
                if (m > maxMismatch) {
                    maxMismatch = m;
                    mismatchName = c.name;
                }
            }
        });
        stats.juryTeleMismatch = mismatchName;

        stats.highestTeleScore = entries.reduce((best, c) => c.teleTotal > best.teleTotal ? c : best).name;
        stats.highestJuryScore = entries.reduce((best, c) => c.juryTotal > best.juryTotal ? c : best).name;

        const mostVotes = entries.reduce((best, c) => c.votersGavePts > best.votersGavePts ? c : best);
        if (mostVotes.votersGavePts > 0) stats.mostCountriesVoted = mostVotes.name;

        return stats;
    }

    function readLeaderboardCache() {
        try {
            const raw = localStorage.getItem(LEADERBOARD_CACHE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed || (Date.now() - parsed.cachedAt) > CACHE_TTL_MS) return null;
            return parsed.data;
        } catch {
            return null;
        }
    }

    function writeLeaderboardCache(data) {
        try {
            localStorage.setItem(LEADERBOARD_CACHE_KEY, JSON.stringify({
                cachedAt: Date.now(),
                data
            }));
        } catch {
            // Ignore quota errors
        }
    }

    async function fetchAggregatedStats(forceRefresh = false) {
        if (!forceRefresh) {
            const cached = readLeaderboardCache();
            if (cached) return cached;
        }

        const apiBase = getApiBase();
        if (!apiBase) {
            return readLocalStats();
        }

        const resp = await fetch(`${apiBase}/leaderboard`);
        if (!resp.ok) {
            throw new Error(`Leaderboard API HTTP ${resp.status}`);
        }
        const json = await resp.json();
        const result = {
            source: 'global',
            totalSims: json.totalSims || 0,
            winCounts: json.winCounts || {},
            extended: json.extended || {}
        };
        writeLeaderboardCache(result);
        return result;
    }

    function buildRankingTable(rows, countHeader, rateHeader, footerNote) {
        const table = document.createElement('table');
        table.className = 'table table-striped eurovision-table';
        const thead = document.createElement('thead');
        thead.innerHTML = `<tr><th>#</th><th>Country</th><th>${utils.escapeHtml(countHeader)}</th><th>${utils.escapeHtml(rateHeader)}</th></tr>`;
        table.appendChild(thead);

        const tbody = document.createElement('tbody');
        rows.forEach(({ country, count, rate }, i) => {
            const tr = document.createElement('tr');
            const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : '';

            const tdRank = document.createElement('td');
            const strongRank = document.createElement('strong');
            strongRank.textContent = String(i + 1);
            tdRank.appendChild(strongRank);
            if (medal) tdRank.appendChild(document.createTextNode(' ' + medal));

            const tdCountry = document.createElement('td');
            tdCountry.appendChild(utils.makeFlagSpan(country, 'me-2'));
            tdCountry.appendChild(document.createTextNode(country));

            const tdCount = document.createElement('td');
            const strongCount = document.createElement('strong');
            strongCount.textContent = String(count);
            tdCount.appendChild(strongCount);

            const tdRate = document.createElement('td');
            tdRate.textContent = `${rate}%`;

            tr.append(tdRank, tdCountry, tdCount, tdRate);
            tbody.appendChild(tr);
        });
        table.appendChild(tbody);

        const frag = document.createDocumentFragment();
        frag.appendChild(table);
        if (footerNote) {
            const small = document.createElement('small');
            small.className = 'text-muted';
            small.textContent = footerNote;
            frag.appendChild(small);
        }
        return frag;
    }

    async function loadLeaderboard(forceRefresh = false) {
        const container = document.getElementById('leaderboardTable');
        const badge = document.getElementById('totalSimsBadge');
        if (!container || !badge) return;

        if (forceRefresh) {
            const now = Date.now();
            if (now - lastManualRefreshTs < REFRESH_COOLDOWN_MS) {
                forceRefresh = false;
            } else {
                lastManualRefreshTs = now;
            }
        }

        container.innerHTML = '<div class="text-center text-muted py-4">Loading leaderboard…</div>';
        try {
            const stats = await fetchAggregatedStats(forceRefresh);
            const totalSims = stats.totalSims;
            badge.textContent = stats.source === 'local'
                ? `${totalSims} local sims`
                : `${totalSims} simulations`;

            const sorted = Object.entries(stats.winCounts)
                .sort(([, a], [, b]) => b - a)
                .slice(0, 10)
                .map(([country, wins]) => ({
                    country,
                    count: wins,
                    rate: totalSims > 0 ? ((wins / totalSims) * 100).toFixed(1) : '0.0'
                }));

            container.innerHTML = '';
            if (sorted.length === 0) {
                const msg = stats.source === 'local'
                    ? 'No simulations run yet — generate a contest! (Local mode active until Worker URL is set.)'
                    : 'No simulations yet — be the first!';
                const empty = document.createElement('div');
                empty.className = 'text-center text-muted py-4';
                empty.textContent = msg;
                container.appendChild(empty);
                return;
            }

            const footerNote = stats.source === 'local'
                ? `Based on your ${totalSims} local simulations (deploy cloudflare-worker/ and set LEADERBOARD_API_URL in js/leaderboard.js for global sync)`
                : `Based on all ${totalSims} global simulations (Cloudflare Workers + D1)`;
            container.appendChild(buildRankingTable(sorted, 'Wins', 'Win Rate', footerNote));
        } catch (err) {
            console.error('Leaderboard load failed:', err);
            container.innerHTML = '';
            const div = document.createElement('div');
            div.className = 'text-center text-danger py-4';
            div.textContent = `Failed to load global leaderboard (${err.message}).`;
            container.appendChild(div);
        }
    }

    // ===== SECRET STATS (Konami ↑↑↓↓←→←→BA or window._sc()) =====
    const _kseq = [];
    const _ktarget = ['arrowup', 'arrowup', 'arrowdown', 'arrowdown', 'arrowleft', 'arrowright', 'arrowleft', 'arrowright', 'b', 'a'];
    let _secretActive = false;

    document.addEventListener('keydown', (e) => {
        if (!e.key) return;
        _kseq.push(e.key.toLowerCase());
        if (_kseq.length > _ktarget.length) _kseq.shift();
        if (_kseq.length === _ktarget.length && _kseq.every((k, i) => k === _ktarget[i]) && !_secretActive) {
            _secretActive = true;
            _kseq.length = 0;
            _showSecretLeaderboard();
        }
    });

    async function _loadSecretLeaderboard() {
        const container = document.getElementById('secretLeaderboardTable');
        const nav = document.getElementById('secretStatsNav');
        if (!container || !nav) return;

        container.innerHTML = '<div class="text-center text-muted py-4">Loading secret stats…</div>';

        const categories = [
            { key: 'lastPlace', label: '💀 Most Last Places', desc: 'Most often finishing in last place' },
            { key: 'most12s', label: '🌟 Most 12-Point Receives', desc: 'Most 12-point scores received from other countries' },
            { key: 'most0pts', label: '🫥 Most 0-Point Results', desc: 'Most often scoring zero total points' },
            { key: 'biggestJuryFlop', label: '📉 Biggest Jury Flop', desc: 'High televote but low jury score' },
            { key: 'biggestTeleFlop', label: '📊 Biggest Tele Flop', desc: 'High jury but low televote score' },
            { key: 'biggestGap', label: '⚡ Biggest Jury-Tele Gap', desc: 'Largest absolute difference between jury and televote' },
            { key: 'juryTeleMismatch', label: '🔀 Jury-Tele Mismatch', desc: 'Biggest placement difference between jury and televote' },
            { key: 'highestTeleScore', label: '📺 Highest Televote Score', desc: 'Most times topping the televote in a simulation' },
            { key: 'highestJuryScore', label: '🎵 Highest Jury Score', desc: 'Most times topping the jury in a simulation' },
            { key: 'mostCountriesVoted', label: '🌍 Most Countries Giving Points', desc: 'Most countries awarding points to this entry' }
        ];

        let activeCat = categories[0].key;
        nav.innerHTML = '';
        categories.forEach((c, i) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `btn btn-sm ${i === 0 ? 'btn-warning' : 'btn-outline-warning'} me-1 mb-1`;
            btn.dataset.cat = c.key;
            btn.textContent = c.label;
            btn.addEventListener('click', () => renderCategory(c.key));
            nav.appendChild(btn);
        });

        async function renderCategory(catKey) {
            activeCat = catKey;
            nav.querySelectorAll('button').forEach(b => {
                b.className = b.dataset.cat === catKey ? 'btn btn-sm btn-warning me-1 mb-1' : 'btn btn-sm btn-outline-warning me-1 mb-1';
            });
            container.innerHTML = '<div class="text-center text-muted py-4">Loading stats…</div>';

            try {
                const stats = await fetchAggregatedStats(false);
                const counts = stats.extended[catKey] || {};
                const totalWithExtended = Object.values(counts).reduce((sum, n) => sum + n, 0);

                const cat = categories.find(c => c.key === catKey);
                const sorted = Object.entries(counts)
                    .sort(([, a], [, b]) => b - a)
                    .slice(0, 15)
                    .map(([country, cnt]) => ({
                        country,
                        count: cnt,
                        rate: totalWithExtended > 0 ? ((cnt / totalWithExtended) * 100).toFixed(1) : '0.0'
                    }));

                container.innerHTML = '';
                if (sorted.length === 0) {
                    const empty = document.createElement('div');
                    empty.className = 'text-center text-muted py-4';
                    empty.textContent = `No data yet for this stat (${stats.totalSims} sims checked).`;
                    container.appendChild(empty);
                    return;
                }

                const p = document.createElement('p');
                p.className = 'text-muted small mb-2';
                p.textContent = cat.desc + ' ';
                const badge = document.createElement('span');
                badge.className = 'badge bg-dark';
                badge.textContent = `${totalWithExtended} records`;
                p.appendChild(badge);
                container.appendChild(p);
                container.appendChild(buildRankingTable(sorted, 'Count', 'Rate'));
            } catch (err) {
                console.error('Secret leaderboard load failed:', err);
                container.innerHTML = '';
                const div = document.createElement('div');
                div.className = 'text-center text-danger py-4';
                div.textContent = `Failed to load secret stats (${err.message}).`;
                container.appendChild(div);
            }
        }

        renderCategory(activeCat);
    }

    function _showSecretLeaderboard() {
        const existing = document.getElementById('secretLeaderboardRow');
        if (existing) {
            const isHidden = existing.style.display === 'none';
            existing.style.display = isHidden ? '' : 'none';
            if (isHidden) {
                _loadSecretLeaderboard();
                existing.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
            return;
        }

        const row = document.createElement('div');
        row.id = 'secretLeaderboardRow';
        row.className = 'row mb-4';
        row.innerHTML = `<div class="col-12"><div class="card settings-card" style="border: 2px solid #ff6600;"><div class="card-body">
            <div class="d-flex justify-content-between align-items-center">
                <h2 style="margin:0;color:#ff6600;">&#128293; SECRET STATS</h2>
                <button id="closeSecretLB" type="button" class="btn btn-outline-danger btn-sm">&#10005; Hide</button>
            </div>
            <small class="text-muted">Hidden leaderboard statistics &#8212; top countries by various metrics</small>
            <div id="secretStatsNav" class="mt-2 mb-3"></div>
            <div id="secretLeaderboardTable" style="max-height: 500px; overflow-y: auto;"></div>
        </div></div></div>`;

        const insertPoint = document.getElementById('leaderboardRow');
        if (insertPoint && insertPoint.parentNode) {
            insertPoint.parentNode.insertBefore(row, insertPoint.nextSibling);
        } else {
            document.querySelector('.eurovision-simulator')?.appendChild(row);
        }

        document.getElementById('closeSecretLB')?.addEventListener('click', () => {
            row.style.display = 'none';
            _secretActive = false;
        });

        _loadSecretLeaderboard();
        row.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    window._sc = () => {
        _secretActive = false;
        _showSecretLeaderboard();
    };

    const api = {
        saveResult,
        saveResultToFirebase: saveResult,
        computeExtendedStats,
        loadLeaderboard,
        isAvailable: () => true
    };

    ESC.leaderboard = api;
    ESC.firebase = api;
})();
