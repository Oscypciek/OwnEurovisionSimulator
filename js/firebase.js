(() => {
    const ESC = window.ESC = window.ESC || {};
    const { utils } = ESC;

    // ===== FIREBASE INIT (guarded so blocked/offline SDK never breaks the app) =====
    const firebaseConfig = {
        apiKey: "AIzaSyDm3zZwNifczN6wesBJNqsM9aA8-2LOd7Q",
        authDomain: "eurovision-simulator.firebaseapp.com",
        projectId: "eurovision-simulator",
        storageBucket: "eurovision-simulator.firebasestorage.app",
        messagingSenderId: "619727891514",
        appId: "1:619727891514:web:cb8e0ca1351cb7e0acd903"
    };

    let db = null;
    try {
        if (typeof firebase !== 'undefined' && firebase.initializeApp) {
            if (!firebase.apps || firebase.apps.length === 0) {
                firebase.initializeApp(firebaseConfig);
            }
            db = firebase.firestore();
        } else {
            console.warn('Firebase SDK not loaded; leaderboard features disabled.');
        }
    } catch (err) {
        console.warn('Firebase initialization failed; leaderboard disabled:', err);
        db = null;
    }

    const SUBMIT_COOLDOWN_MS = 30000;
    const CACHE_TTL_MS = 60000;
    let cachedDocs = null;
    let cachedAt = 0;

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

    async function saveResultToFirebase(winner, countryCount, votingSystem, extendedStats) {
        if (!db) return false;
        if (!canSubmit(true)) return false;
        try {
            const payload = {
                winner,
                countryCount,
                votingSystem,
                timestamp: firebase.firestore.FieldValue.serverTimestamp(),
                sessionId: localStorage.getItem('esc_session_id') || 'unknown'
            };
            if (extendedStats) {
                payload.extended = extendedStats;
            }
            await db.collection('simulations').add(payload);
            markSubmitted();
            cachedDocs = null; // Invalidate cache after new write
            return true;
        } catch (err) {
            console.error('Firebase save failed:', err);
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
            const tele12s = teleReceived.filter(v => v === 12).length;
            const jury12s = juryReceived.filter(v => v === 12).length;
            const total12s = tele12s + jury12s;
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

    async function fetchAllDocs(collectionName, orderByField = 'timestamp', forceRefresh = false) {
        if (!db) {
            throw new Error('Firebase is unavailable (blocked or offline).');
        }
        if (!forceRefresh && collectionName === 'simulations' && cachedDocs && (Date.now() - cachedAt) < CACHE_TTL_MS) {
            return cachedDocs;
        }

        const allDocs = [];
        const RECENT_SIMS_LIMIT = 2000;
        const BATCH_SIZE = 500;
        let lastDoc = null;
        let fetched = 0;

        while (fetched < RECENT_SIMS_LIMIT) {
            let q = db.collection(collectionName).orderBy(orderByField, 'desc').limit(BATCH_SIZE);
            if (lastDoc) q = q.startAfter(lastDoc);
            const snap = await q.get();
            if (snap.empty) break;
            snap.forEach(d => allDocs.push(d));
            fetched += snap.size;
            lastDoc = snap.docs[snap.docs.length - 1];
            if (snap.size < BATCH_SIZE) break;
        }

        if (collectionName === 'simulations') {
            cachedDocs = allDocs;
            cachedAt = Date.now();
        }
        return allDocs;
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

    function formatFirebaseError(err) {
        const code = err && err.code ? err.code : '';
        if (code === 'permission-denied') {
            return 'Firestore access denied (check Firestore Security Rules in Firebase Console).';
        }
        if (code === 'resource-exhausted') {
            return 'Firestore quota exceeded for today.';
        }
        if (!db) {
            return 'Firebase SDK did not load (check network or adblocker).';
        }
        return 'Failed to load leaderboard. Check connection or Firebase config.';
    }

    async function loadLeaderboard(forceRefresh = false) {
        const container = document.getElementById('leaderboardTable');
        const badge = document.getElementById('totalSimsBadge');
        if (!container || !badge) return;

        container.innerHTML = '<div class="text-center text-muted py-4">Loading simulations…</div>';
        try {
            const allDocs = await fetchAllDocs('simulations', 'timestamp', forceRefresh);
            const totalSims = allDocs.length;
            badge.textContent = `${totalSims} simulations`;

            const winCounts = {};
            allDocs.forEach(doc => {
                const w = doc.data().winner;
                if (typeof w === 'string' && w.trim()) {
                    winCounts[w] = (winCounts[w] || 0) + 1;
                }
            });

            const sorted = Object.entries(winCounts)
                .sort(([, a], [, b]) => b - a)
                .slice(0, 10)
                .map(([country, wins]) => ({
                    country,
                    count: wins,
                    rate: totalSims > 0 ? ((wins / totalSims) * 100).toFixed(1) : '0.0'
                }));

            container.innerHTML = '';
            if (sorted.length === 0) {
                container.innerHTML = '<div class="text-center text-muted py-4">No simulations yet — be the first!</div>';
                return;
            }
            const footerNote = totalSims >= 2000
                ? `Based on the latest ${totalSims} simulations`
                : `Based on all ${totalSims} simulations`;
            container.appendChild(buildRankingTable(sorted, 'Wins', 'Win Rate', footerNote));
        } catch (err) {
            console.error('Leaderboard load failed:', err);
            container.innerHTML = '';
            const div = document.createElement('div');
            div.className = 'text-center text-danger py-4';
            div.textContent = formatFirebaseError(err);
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
            container.innerHTML = '<div class="text-center text-muted py-4">Loading simulations…</div>';

            try {
                const allDocs = await fetchAllDocs('simulations');
                const counts = {};
                let totalWithExtended = 0;

                allDocs.forEach(doc => {
                    const d = doc.data();
                    if (d.extended && typeof d.extended[catKey] === 'string' && d.extended[catKey].trim()) {
                        totalWithExtended++;
                        const val = d.extended[catKey];
                        counts[val] = (counts[val] || 0) + 1;
                    }
                });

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
                    empty.textContent = `No data yet for this stat (${allDocs.length} sims scanned). Extended stats are saved from new simulations.`;
                    container.appendChild(empty);
                    return;
                }

                const p = document.createElement('p');
                p.className = 'text-muted small mb-2';
                p.textContent = cat.desc + ' ';
                const badge = document.createElement('span');
                badge.className = 'badge bg-dark';
                badge.textContent = `${totalWithExtended} sims with data`;
                p.appendChild(badge);
                container.appendChild(p);
                container.appendChild(buildRankingTable(sorted, 'Count', 'Rate'));
            } catch (err) {
                console.error('Secret leaderboard load failed:', err);
                container.innerHTML = '';
                const div = document.createElement('div');
                div.className = 'text-center text-danger py-4';
                div.textContent = formatFirebaseError(err);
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

    ESC.firebase = {
        saveResultToFirebase,
        computeExtendedStats,
        loadLeaderboard,
        isAvailable: () => Boolean(db)
    };
})();
