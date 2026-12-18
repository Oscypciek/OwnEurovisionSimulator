(() => {
    const ESC = window.ESC = window.ESC || {};
    const { state, utils } = ESC;

    const POINTS = [12, 10, 8, 7, 6, 5, 4, 3, 2, 1];
    const RECENT_KEY = 'esc_fc_recent_v1';

    let activeContest = null;
    let draftBallot = { jury: Array(10).fill(''), tele: Array(10).fill('') };
    let draftContestCode = '';
    let browseContestsCache = [];

    function getApiBase() {
        return String(ESC.API_BASE_URL || '').trim().replace(/\/+$/, '');
    }

    function getHostToken(code) {
        return localStorage.getItem(`esc_fc_host_${code}`) || '';
    }

    function setHostToken(code, token) {
        if (token) localStorage.setItem(`esc_fc_host_${code}`, token);
    }

    function getVoterToken(code) {
        return localStorage.getItem(`esc_fc_voter_${code}`) || '';
    }

    function setVoterToken(code, token) {
        if (token) localStorage.setItem(`esc_fc_voter_${code}`, token);
    }

    function extractYoutubeId(raw) {
        const input = String(raw || '').trim();
        if (!input) return '';
        if (/^[a-zA-Z0-9_-]{11}$/.test(input)) return input;
        try {
            const u = new URL(input);
            const host = u.hostname.replace(/^www\./, '').toLowerCase();
            if (host === 'youtu.be') {
                const id = u.pathname.replace(/^\/+/, '').split('/')[0];
                return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : '';
            }
            if (['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com'].includes(host)) {
                const v = u.searchParams.get('v');
                if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
                const parts = u.pathname.split('/').filter(Boolean);
                if (['shorts', 'embed', 'live'].includes(parts[0]) && /^[a-zA-Z0-9_-]{11}$/.test(parts[1] || '')) {
                    return parts[1];
                }
            }
        } catch {
            return '';
        }
        return '';
    }

    function saveRecentContest(code, title) {
        try {
            const raw = localStorage.getItem(RECENT_KEY);
            const list = raw ? JSON.parse(raw) : [];
            const filtered = Array.isArray(list) ? list.filter(x => x && x.code !== code) : [];
            filtered.unshift({ code, title: title || code });
            localStorage.setItem(RECENT_KEY, JSON.stringify(filtered.slice(0, 5)));
            renderRecentContests();
        } catch {
            // Ignore storage errors
        }
    }

    function renderRecentContests() {
        const container = document.getElementById('fcRecentList');
        if (!container) return;
        container.innerHTML = '';
        let list = [];
        try {
            const raw = localStorage.getItem(RECENT_KEY);
            list = raw ? JSON.parse(raw) : [];
        } catch {
            list = [];
        }
        if (!Array.isArray(list) || list.length === 0) return;

        const lbl = document.createElement('div');
        lbl.className = 'text-muted fw-bold mb-1';
        lbl.textContent = 'Recent Contests:';
        container.appendChild(lbl);

        const wrap = document.createElement('div');
        wrap.className = 'd-flex flex-wrap gap-1';
        list.forEach(item => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn btn-outline-secondary btn-sm';
            btn.textContent = `${item.code} — ${item.title}`;
            btn.addEventListener('click', () => openContest(item.code));
            wrap.appendChild(btn);
        });
        container.appendChild(wrap);
    }

    async function apiFetch(path, options = {}, codeForAuth = '') {
        const base = getApiBase();
        if (!base) throw new Error('API URL is not configured.');

        const headers = { ...(options.headers || {}) };
        if (options.body && !headers['Content-Type']) {
            headers['Content-Type'] = 'application/json';
        }
        if (codeForAuth) {
            const ht = getHostToken(codeForAuth);
            const vt = getVoterToken(codeForAuth);
            if (ht && !headers['X-Host-Token']) headers['X-Host-Token'] = ht;
            if (vt && !headers['X-Voter-Token']) headers['X-Voter-Token'] = vt;
        }

        const resp = await fetch(`${base}${path}`, { ...options, headers });
        const json = await resp.json().catch(() => ({}));
        if (!resp.ok) {
            throw new Error(json.error || `HTTP ${resp.status}`);
        }
        return json;
    }

    function stopYoutubePlayer() {
        const box = document.getElementById('fcPlayerBox');
        const iframe = document.getElementById('fcYoutubeIframe');
        if (iframe) iframe.src = '';
        if (box) box.style.display = 'none';
    }

    function playYoutubeEntry(entry) {
        if (!entry || !/^[a-zA-Z0-9_-]{11}$/.test(entry.youtubeId || '')) return;
        const box = document.getElementById('fcPlayerBox');
        const iframe = document.getElementById('fcYoutubeIframe');
        const label = document.getElementById('fcPlayerLabel');
        if (!box || !iframe) return;

        if (label) {
            label.textContent = '';
            label.appendChild(utils.makeFlagSpan(entry.country, 'me-2'));
            label.appendChild(document.createTextNode(`${entry.country}: ${entry.artist} — "${entry.songTitle}"`));
        }
        iframe.src = `https://www.youtube-nocookie.com/embed/${entry.youtubeId}?autoplay=1`;
        box.style.display = 'block';
        box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    function populateSubmissionSelectors(entries) {
        const countrySel = document.getElementById('fcCountrySelect');
        const genreSel = document.getElementById('fcGenreSelect');
        if (countrySel) {
            const claimed = new Set((entries || []).map(e => e.country));
            const allCountries = Object.keys(state.countryCodeMapData || {}).sort((a, b) => a.localeCompare(b));
            countrySel.innerHTML = '';

            const placeholder = document.createElement('option');
            placeholder.value = '';
            placeholder.textContent = 'Select a country…';
            countrySel.appendChild(placeholder);

            allCountries.forEach(name => {
                const opt = document.createElement('option');
                opt.value = name;
                const isTaken = claimed.has(name);
                opt.textContent = isTaken ? `${name} (claimed)` : name;
                opt.disabled = isTaken;
                countrySel.appendChild(opt);
            });
        }
        if (genreSel && genreSel.options.length === 0) {
            (state.genres || ['Pop']).forEach(g => {
                const opt = document.createElement('option');
                opt.value = g;
                opt.textContent = g;
                genreSel.appendChild(opt);
            });
        }
    }

    function renderBallotSlots(data) {
        const votePanel = document.getElementById('fcVotePanel');
        if (!votePanel) return;

        const canVote = data.status === 'voting' && data.myEntry && data.myEntry.approved;
        if (!canVote) {
            votePanel.style.display = 'none';
            return;
        }

        const approvedEntries = data.entries.filter(e => e.approved);
        const candidates = approvedEntries
            .map(e => e.country)
            .filter(c => c !== data.myEntry.country)
            .sort((a, b) => a.localeCompare(b));
        const maxSlots = Math.min(10, candidates.length);

        if (draftContestCode !== data.code) {
            draftContestCode = data.code;
            draftBallot = {
                jury: Array(10).fill('').map((_, i) => data.myEntry.jury?.[i] || ''),
                tele: Array(10).fill('').map((_, i) => data.myEntry.tele?.[i] || '')
            };
        }

        votePanel.style.display = 'block';
        document.getElementById('fcVotingAsBadge').textContent = `Voting as ${data.myEntry.country} (${data.myEntry.submitter})`;
        document.querySelectorAll('.fc-max-slots').forEach(el => { el.textContent = String(maxSlots); });

        const juryCol = document.getElementById('fcJuryCol');
        const teleCol = document.getElementById('fcTeleCol');
        if (juryCol) juryCol.style.display = (data.votingMode === 'tele') ? 'none' : '';
        if (teleCol) teleCol.style.display = (data.votingMode === 'jury') ? 'none' : '';

        const buildColumn = (containerId, key) => {
            const container = document.getElementById(containerId);
            if (!container) return;
            container.innerHTML = '';

            for (let idx = 0; idx < maxSlots; idx++) {
                const pts = POINTS[idx];
                const slot = document.createElement('div');
                slot.className = 'player-vote-slot';

                const badge = document.createElement('span');
                badge.className = `player-vote-pts${pts >= 8 ? ` player-vote-pts--${pts}` : ''}`;
                badge.textContent = String(pts);

                const select = document.createElement('select');
                select.className = 'form-select form-select-sm';

                const emptyOpt = document.createElement('option');
                emptyOpt.value = '';
                emptyOpt.textContent = '— Choose Country —';
                select.appendChild(emptyOpt);

                candidates.forEach(c => {
                    const opt = document.createElement('option');
                    opt.value = c;
                    opt.textContent = c;
                    select.appendChild(opt);
                });

                const cur = draftBallot[key][idx] || '';
                select.value = candidates.includes(cur) ? cur : '';

                select.addEventListener('change', (e) => {
                    const val = e.target.value;
                    if (val) {
                        for (let other = 0; other < maxSlots; other++) {
                            if (other !== idx && draftBallot[key][other] === val) {
                                draftBallot[key][other] = '';
                            }
                        }
                    }
                    draftBallot[key][idx] = val;
                    renderBallotSlots(data);
                });

                slot.append(badge, select);
                container.appendChild(slot);
            }
        };

        if (data.votingMode !== 'tele') buildColumn('fcJurySlots', 'jury');
        if (data.votingMode !== 'jury') buildColumn('fcTeleSlots', 'tele');
    }

    function renderHostControls(data) {
        const panel = document.getElementById('fcHostPanel');
        if (!panel) return;
        if (!data.isHost) {
            panel.style.display = 'none';
            return;
        }
        panel.style.display = 'block';

        const openSubBtn = document.getElementById('fcOpenSubmissionsBtn');
        const openVoteBtn = document.getElementById('fcOpenVotingBtn');
        const finishBtn = document.getElementById('fcFinishContestBtn');
        const togglePubBtn = document.getElementById('fcTogglePublicBtn');
        const toggleClosedBtn = document.getElementById('fcToggleClosedBtn');

        if (openSubBtn) openSubBtn.style.display = data.status === 'voting' ? '' : 'none';
        if (openVoteBtn) openVoteBtn.style.display = data.status === 'submissions' ? '' : 'none';
        if (finishBtn) finishBtn.style.display = data.status === 'voting' ? '' : 'none';
        if (togglePubBtn) {
            togglePubBtn.textContent = data.isPublic ? 'Hide from Browse (Unlisted)' : 'Show in Browse (Public)';
        }
        if (toggleClosedBtn) {
            toggleClosedBtn.textContent = data.isClosed ? 'Reopen to New Entries' : 'Close to New Entries (Watch Only)';
        }

        const codeBox = document.getElementById('fcHostCodeBox');
        const codeVal = document.getElementById('fcHostCodeValue');
        const revealBtn = document.getElementById('fcRevealHostCodeBtn');
        if (codeBox) codeBox.style.display = 'none';
        if (codeVal) codeVal.textContent = getHostToken(data.code) || '(Admin)';
        if (revealBtn) revealBtn.textContent = 'Show Host Code';

        const pendingWrap = document.getElementById('fcPendingWrap');
        const pendingList = document.getElementById('fcPendingList');
        const pending = data.entries.filter(e => !e.approved);

        if (pending.length === 0) {
            pendingWrap.style.display = 'none';
            pendingList.innerHTML = '';
        } else {
            pendingWrap.style.display = 'block';
            pendingList.innerHTML = '';
            pending.forEach(entry => {
                const row = document.createElement('div');
                row.className = 'd-flex flex-wrap justify-content-between align-items-center gap-2 p-2 rounded fc-pending-row';

                const info = document.createElement('div');
                info.className = 'small';
                info.appendChild(utils.makeFlagSpan(entry.country, 'me-2'));
                const strong = document.createElement('strong');
                strong.textContent = `${entry.country}: `;
                info.appendChild(strong);
                info.appendChild(document.createTextNode(`${entry.artist} — "${entry.songTitle}" (by ${entry.submitter})`));

                const actions = document.createElement('div');
                actions.className = 'd-flex gap-1';

                const listenBtn = document.createElement('button');
                listenBtn.type = 'button';
                listenBtn.className = 'btn btn-outline-danger btn-sm';
                listenBtn.textContent = 'Listen';
                listenBtn.addEventListener('click', () => playYoutubeEntry(entry));

                const approveBtn = document.createElement('button');
                approveBtn.type = 'button';
                approveBtn.className = 'btn btn-success btn-sm';
                approveBtn.textContent = 'Approve';
                approveBtn.addEventListener('click', async () => {
                    try {
                        await apiFetch(`/fan-contests/${data.code}/host`, {
                            method: 'POST',
                            body: JSON.stringify({ action: 'approve', entryId: entry.id })
                        }, data.code);
                        await openContest(data.code);
                    } catch (err) {
                        alert(err.message);
                    }
                });

                const rejectBtn = document.createElement('button');
                rejectBtn.type = 'button';
                rejectBtn.className = 'btn btn-outline-danger btn-sm';
                rejectBtn.textContent = 'Reject';
                rejectBtn.addEventListener('click', async () => {
                    if (!confirm(`Reject and remove ${entry.country}'s submission?`)) return;
                    try {
                        await apiFetch(`/fan-contests/${data.code}/host`, {
                            method: 'POST',
                            body: JSON.stringify({ action: 'reject', entryId: entry.id })
                        }, data.code);
                        await openContest(data.code);
                    } catch (err) {
                        alert(err.message);
                    }
                });

                actions.append(listenBtn, approveBtn, rejectBtn);
                row.append(info, actions);
                pendingList.appendChild(row);
            });
        }
    }

    function renderEntriesTable(data) {
        const tbody = document.querySelector('#fcEntriesTable tbody');
        const countEl = document.getElementById('fcEntryCount');
        const playlistLink = document.getElementById('fcPlaylistLink');
        if (!tbody) return;

        const visible = data.entries.filter(e => e.approved || e.isMine);
        if (countEl) countEl.textContent = String(visible.length);
        tbody.innerHTML = '';

        const playlistIds = visible.filter(e => e.approved && /^[a-zA-Z0-9_-]{11}$/.test(e.youtubeId)).map(e => e.youtubeId);
        if (playlistLink) {
            if (playlistIds.length > 0) {
                playlistLink.href = `https://www.youtube.com/watch_videos?video_ids=${playlistIds.join(',')}`;
                playlistLink.style.display = '';
            } else {
                playlistLink.style.display = 'none';
            }
        }

        if (visible.length === 0) {
            const tr = document.createElement('tr');
            const td = document.createElement('td');
            td.colSpan = 7;
            td.className = 'text-center text-muted py-3';
            td.textContent = 'No approved submissions yet — be the first to claim a country!';
            tr.appendChild(td);
            tbody.appendChild(tr);
            return;
        }

        visible.forEach(entry => {
            const tr = document.createElement('tr');

            const tdCountry = document.createElement('td');
            tdCountry.appendChild(utils.makeFlagSpan(entry.country, 'me-2'));
            tdCountry.appendChild(document.createTextNode(entry.country));

            const tdArtist = document.createElement('td');
            tdArtist.textContent = entry.artist;

            const tdSong = document.createElement('td');
            tdSong.style.fontStyle = 'italic';
            tdSong.textContent = entry.songTitle;

            const tdGenre = document.createElement('td');
            tdGenre.textContent = entry.genre || 'Pop';

            const tdSub = document.createElement('td');
            tdSub.textContent = entry.submitter;

            const tdListen = document.createElement('td');
            const playBtn = document.createElement('button');
            playBtn.type = 'button';
            playBtn.className = 'btn btn-outline-danger btn-sm';
            playBtn.innerHTML = '<i class="bi bi-play-fill"></i> Play';
            playBtn.addEventListener('click', () => playYoutubeEntry(entry));
            tdListen.appendChild(playBtn);

            const tdStatus = document.createElement('td');
            if (!entry.approved) {
                const b = document.createElement('span');
                b.className = 'badge bg-warning text-dark';
                b.textContent = 'Pending Approval';
                tdStatus.appendChild(b);
            } else if (data.status === 'submissions') {
                const b = document.createElement('span');
                b.className = 'badge bg-success';
                b.textContent = 'Approved';
                tdStatus.appendChild(b);
            } else {
                const b = document.createElement('span');
                b.className = entry.hasVoted ? 'badge bg-success' : 'badge bg-secondary';
                b.textContent = entry.hasVoted ? 'Voted' : 'Waiting';
                tdStatus.appendChild(b);
            }

            if (data.isHost && entry.approved && data.status !== 'finished') {
                const kickBtn = document.createElement('button');
                kickBtn.type = 'button';
                kickBtn.className = 'btn btn-link text-danger btn-sm py-0 ms-1';
                kickBtn.title = 'Remove entry';
                kickBtn.textContent = 'Remove';
                kickBtn.addEventListener('click', async () => {
                    if (!confirm(`Remove ${entry.country} from this contest?`)) return;
                    try {
                        await apiFetch(`/fan-contests/${data.code}/host`, {
                            method: 'POST',
                            body: JSON.stringify({ action: 'reject', entryId: entry.id })
                        }, data.code);
                        await openContest(data.code);
                    } catch (err) {
                        alert(err.message);
                    }
                });
                tdStatus.appendChild(kickBtn);
            }

            tr.append(tdCountry, tdArtist, tdSong, tdGenre, tdSub, tdListen, tdStatus);
            tbody.appendChild(tr);
        });
    }

    function clearLiveResultsAreas() {
        ESC.dynamicVoting?.cancelActiveAnimations?.();
        const dyn = document.getElementById('dynamicVotingArea');
        if (dyn) dyn.innerHTML = '';
        const res = document.getElementById('results');
        if (res) res.innerHTML = '';
        const chart = document.getElementById('chartContainer');
        if (chart) {
            chart.innerHTML = '';
            chart.style.display = 'none';
        }
    }

    function applyFinishedResultsToSimulator(data) {
        const liveBar = document.getElementById('fcLiveShowBar');
        const finBtn = document.getElementById('finaleButton');
        const dynBtn = document.getElementById('dynamicVotingButton');
        const escBtn = document.getElementById('dynamicESCVotingButton');

        if (data.status !== 'finished' || !data.results || !data.results.results) {
            if (liveBar) liveBar.style.display = 'none';
            if (finBtn) finBtn.disabled = true;
            if (dynBtn) dynBtn.disabled = true;
            if (escBtn) escBtn.disabled = true;
            state.finalResults = null;
            ESC.results.refreshExportButtons();
            clearLiveResultsAreas();
            return;
        }

        state.semiFinal1Results = null;
        state.semiFinal2Results = null;
        state.finalResults = data.results;
        state.selectedVotingSystem = data.votingMode === 'tele' ? 'noJurySemi' : 'current';

        if (liveBar) liveBar.style.display = 'block';
        if (finBtn) finBtn.disabled = false;
        if (dynBtn) dynBtn.disabled = false;
        if (escBtn) escBtn.disabled = false;
        ESC.results.refreshExportButtons();
        ESC.results.displayFinalResults(data.results);
    }

    function renderContest(data) {
        activeContest = data;
        document.getElementById('fcLobbyView').style.display = 'none';
        document.getElementById('fcActiveView').style.display = 'block';

        document.getElementById('fcActiveTitle').textContent = data.title;
        document.getElementById('fcCodeBadge').textContent = `Code: ${data.code}`;
        const themeEl = document.getElementById('fcActiveTheme');
        themeEl.textContent = data.theme ? `Rules / Theme: ${data.theme}` : 'Open Fan Contest';

        const statusBadge = document.getElementById('fcStatusBadge');
        const statusMap = {
            submissions: ['Submissions Open', 'bg-success'],
            voting: ['Voting Open', 'bg-warning text-dark'],
            finished: ['Finished', 'bg-primary']
        };
        const [label, cls] = statusMap[data.status] || ['Active', 'bg-secondary'];
        statusBadge.className = `badge ${cls}`;
        statusBadge.textContent = label;

        const closedBadge = document.getElementById('fcClosedBadge');
        if (closedBadge) closedBadge.style.display = data.isClosed ? '' : 'none';

        const visBadge = document.getElementById('fcVisibilityBadge');
        if (visBadge) {
            if (data.isPublic === undefined) {
                visBadge.className = 'badge bg-danger';
                visBadge.textContent = 'Worker Outdated (Redeploy worker.js)';
            } else {
                visBadge.className = data.isPublic ? 'badge bg-info text-dark' : 'badge bg-secondary';
                visBadge.textContent = data.isPublic ? 'Public' : 'Unlisted';
            }
        }

        const specBanner = document.getElementById('fcSpectatorBanner');
        if (specBanner) {
            const isSpectator = Boolean(data.isClosed && !data.isHost && !data.myEntry);
            specBanner.style.display = isSpectator ? 'block' : 'none';
        }

        const submitPanel = document.getElementById('fcSubmitPanel');
        if (submitPanel) {
            const showSubmit = data.status === 'submissions' && (data.isHost || (!data.isClosed && !data.myEntry));
            submitPanel.style.display = showSubmit ? 'block' : 'none';
            if (showSubmit) populateSubmissionSelectors(data.entries);
        }

        const myStatus = document.getElementById('fcMyEntryStatus');
        if (myStatus) {
            myStatus.innerHTML = '';
            if (data.myEntry) {
                const vToken = getVoterToken(data.code);
                myStatus.appendChild(document.createTextNode(
                    `Your entry: ${data.myEntry.country} — ${data.myEntry.artist} ("${data.myEntry.songTitle}") · `
                ));
                const stateSpan = document.createElement('strong');
                stateSpan.textContent = data.myEntry.approved
                    ? (data.myEntry.hasVoted ? 'Ballot Submitted' : 'Approved')
                    : 'Waiting for Host Approval';
                myStatus.appendChild(stateSpan);

                if (vToken) {
                    const copyBtn = document.createElement('button');
                    copyBtn.type = 'button';
                    copyBtn.className = 'btn btn-outline-secondary btn-sm ms-2 py-0';
                    copyBtn.textContent = 'Copy My Voter Code';
                    copyBtn.addEventListener('click', async () => {
                        try {
                            await navigator.clipboard.writeText(vToken);
                            alert('Voter code copied! Keep it safe if you want to vote from another device.');
                        } catch {
                            prompt('Your Voter Code:', vToken);
                        }
                    });
                    myStatus.appendChild(copyBtn);
                }
            } else {
                myStatus.textContent = data.status === 'submissions'
                    ? 'Submit a song above to claim your country, or paste an existing Host/Voter code below.'
                    : 'Viewing as spectator. If you already submitted an entry, paste your Voter Code below to vote.';
            }
        }

        renderHostControls(data);
        renderBallotSlots(data);
        renderEntriesTable(data);
        applyFinishedResultsToSimulator(data);
    }

    function formatVotingModeLabel(mode) {
        if (mode === 'tele') return 'Televote Only';
        if (mode === 'jury') return 'Jury Only';
        return 'Jury & Televote';
    }

    function renderBrowseList() {
        const container = document.getElementById('fcBrowseList');
        if (!container) return;

        const q = (document.getElementById('fcBrowseSearch')?.value || '').trim().toLowerCase();
        const filter = document.getElementById('fcBrowseFilter')?.value || 'all';

        const filtered = browseContestsCache.filter(item => {
            if (filter === 'open' && !(item.status === 'submissions' && !item.isClosed)) return false;
            if (filter === 'spectate' && !item.isClosed) return false;
            if (filter === 'voting' && item.status !== 'voting') return false;
            if (filter === 'finished' && item.status !== 'finished') return false;
            if (q) {
                const hay = `${item.title} ${item.theme} ${item.code}`.toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });

        container.innerHTML = '';
        if (filtered.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'text-center text-muted py-3';
            empty.textContent = browseContestsCache.length === 0
                ? 'No public contests yet — create the first one above!'
                : 'No public contests match your filter.';
            container.appendChild(empty);
            return;
        }

        const grid = document.createElement('div');
        grid.className = 'fc-browse-grid';

        filtered.forEach(item => {
            const card = document.createElement('div');
            card.className = 'fc-browse-item';

            const top = document.createElement('div');
            const titleRow = document.createElement('div');
            titleRow.className = 'd-flex justify-content-between align-items-start gap-2';

            const h3 = document.createElement('h3');
            h3.className = 'h6 fw-bold m-0';
            h3.textContent = item.title;

            const codeBadge = document.createElement('span');
            codeBadge.className = 'badge bg-dark';
            codeBadge.textContent = item.code;

            titleRow.append(h3, codeBadge);
            top.appendChild(titleRow);

            if (item.theme) {
                const themeDiv = document.createElement('div');
                themeDiv.className = 'text-muted small mt-1';
                themeDiv.textContent = item.theme;
                top.appendChild(themeDiv);
            }

            const badges = document.createElement('div');
            badges.className = 'd-flex flex-wrap gap-1 mt-2';

            const st = document.createElement('span');
            if (item.status === 'submissions' && item.isClosed) {
                st.className = 'badge bg-secondary';
                st.textContent = 'Closed · Watch Only';
            } else if (item.status === 'submissions') {
                st.className = 'badge bg-success';
                st.textContent = 'Open to Join';
            } else if (item.status === 'voting') {
                st.className = 'badge bg-warning text-dark';
                st.textContent = 'Voting Live';
            } else {
                st.className = 'badge bg-primary';
                st.textContent = 'Finished';
            }

            const fmt = document.createElement('span');
            fmt.className = 'badge bg-info text-dark';
            fmt.textContent = formatVotingModeLabel(item.votingMode);

            const cnt = document.createElement('span');
            cnt.className = 'badge bg-light text-dark border';
            cnt.textContent = `${item.entryCount} entries`;

            badges.append(st, fmt, cnt);
            top.appendChild(badges);

            const btn = document.createElement('button');
            btn.type = 'button';
            if (item.status === 'submissions' && !item.isClosed) {
                btn.className = 'btn btn-success btn-sm w-100';
                btn.textContent = 'Join & Submit Song';
            } else if (item.isClosed && item.status === 'submissions') {
                btn.className = 'btn btn-outline-secondary btn-sm w-100';
                btn.textContent = 'Watch (Spectator)';
            } else if (item.status === 'voting') {
                btn.className = 'btn btn-warning btn-sm w-100';
                btn.textContent = item.isClosed ? 'Listen & Watch' : 'Listen & Vote';
            } else {
                btn.className = 'btn btn-primary btn-sm w-100';
                btn.textContent = 'View Results';
            }
            btn.addEventListener('click', () => openContest(item.code));

            card.append(top, btn);
            grid.appendChild(card);
        });

        container.appendChild(grid);
    }

    async function loadBrowseContests() {
        const container = document.getElementById('fcBrowseList');
        if (container) {
            container.innerHTML = '<div class="text-center text-muted py-3">Loading public contests…</div>';
        }
        try {
            const data = await apiFetch('/fan-contests');
            browseContestsCache = Array.isArray(data.contests) ? data.contests : [];
            renderBrowseList();
        } catch (err) {
            if (container) {
                container.innerHTML = '';
                const div = document.createElement('div');
                div.className = 'text-center text-danger py-3 small';
                div.textContent = `Could not load public contests (${err.message}). Make sure the latest cloudflare-worker/worker.js is deployed and D1 has is_public/is_closed columns.`;
                container.appendChild(div);
            }
        }
    }

    async function openContest(rawCode) {
        const code = String(rawCode || '').trim().toUpperCase();
        if (!code) return;
        try {
            const data = await apiFetch(`/fan-contests/${encodeURIComponent(code)}`, {}, code);
            saveRecentContest(data.code, data.title);
            history.replaceState(null, '', `#contest=${data.code}`);
            renderContest(data);
        } catch (err) {
            alert(`Could not open contest "${code}": ${err.message}`);
        }
    }

    function bindEvents() {
        document.getElementById('fcBrowseSearch')?.addEventListener('input', renderBrowseList);
        document.getElementById('fcBrowseFilter')?.addEventListener('change', renderBrowseList);
        document.getElementById('fcBrowseRefreshBtn')?.addEventListener('click', loadBrowseContests);

        document.getElementById('finaleButton')?.addEventListener('click', () => {
            if (state.finalResults && state.finalResults.results) {
                ESC.results.displayFinalResults(state.finalResults);
            }
        });

        document.getElementById('fcBackToLobbyBtn')?.addEventListener('click', () => {
            stopYoutubePlayer();
            clearLiveResultsAreas();
            activeContest = null;
            draftContestCode = '';
            const liveBar = document.getElementById('fcLiveShowBar');
            if (liveBar) liveBar.style.display = 'none';
            document.getElementById('fcActiveView').style.display = 'none';
            document.getElementById('fcLobbyView').style.display = 'block';
            if (location.hash.startsWith('#contest=')) {
                history.replaceState(null, '', location.pathname + location.search);
            }
            renderRecentContests();
            loadBrowseContests();
        });

        document.getElementById('fcClosePlayerBtn')?.addEventListener('click', stopYoutubePlayer);

        const createBtn = document.getElementById('fcCreateBtn');
        createBtn?.addEventListener('click', async () => {
            const title = document.getElementById('fcTitleInput')?.value.trim() || '';
            const theme = document.getElementById('fcThemeInput')?.value.trim() || '';
            const votingMode = document.getElementById('fcVotingModeSelect')?.value || 'both';
            const requireApproval = Boolean(document.getElementById('fcRequireApproval')?.checked);
            const isPublic = Boolean(document.getElementById('fcIsPublic')?.checked);
            const isClosed = Boolean(document.getElementById('fcIsClosed')?.checked);
            const hostPasscode = document.getElementById('fcCustomHostCodeInput')?.value.trim() || '';

            if (title.length < 2) {
                alert('Please enter a contest title (at least 2 characters).');
                return;
            }
            if (hostPasscode && hostPasscode.length < 6) {
                alert('Custom Host Passcode must be at least 6 characters (or leave blank for a random code).');
                return;
            }
            createBtn.disabled = true;
            try {
                const created = await apiFetch('/fan-contests', {
                    method: 'POST',
                    body: JSON.stringify({ title, theme, votingMode, requireApproval, isPublic, isClosed, hostPasscode })
                });
                setHostToken(created.code, created.hostToken);
                const passEl = document.getElementById('fcCustomHostCodeInput');
                if (passEl) passEl.value = '';
                await openContest(created.code);
                alert(
                    `Contest "${title}" created! (Code: ${created.code})\n\n` +
                    `SAVE YOUR HOST RECOVERY CODE (in case you clear your browser):\n` +
                    `${created.hostToken}`
                );
            } catch (err) {
                alert(`Failed to create contest: ${err.message}`);
            } finally {
                createBtn.disabled = false;
            }
        });

        document.getElementById('fcJoinBtn')?.addEventListener('click', () => {
            const code = document.getElementById('fcJoinCodeInput')?.value.trim().toUpperCase();
            if (!code) {
                alert('Enter a contest code.');
                return;
            }
            openContest(code);
        });

        document.getElementById('fcRefreshBtn')?.addEventListener('click', () => {
            if (activeContest) openContest(activeContest.code);
        });

        document.getElementById('fcCopyInviteBtn')?.addEventListener('click', async () => {
            if (!activeContest) return;
            const url = `${location.origin}${location.pathname}#contest=${activeContest.code}`;
            try {
                await navigator.clipboard.writeText(url);
                alert(`Invite link copied!\n${url}`);
            } catch {
                prompt('Copy this invite link:', url);
            }
        });

        document.getElementById('fcRevealHostCodeBtn')?.addEventListener('click', () => {
            const box = document.getElementById('fcHostCodeBox');
            const btn = document.getElementById('fcRevealHostCodeBtn');
            if (!box || !btn) return;
            const show = box.style.display === 'none';
            box.style.display = show ? 'block' : 'none';
            btn.textContent = show ? 'Hide Host Code' : 'Show Host Code';
        });

        document.getElementById('fcDeleteContestBtn')?.addEventListener('click', async () => {
            if (!activeContest) return;
            if (!confirm(`Permanently delete "${activeContest.title}" (${activeContest.code}) and all its entries?`)) return;
            try {
                await apiFetch(`/fan-contests/${activeContest.code}/host`, {
                    method: 'POST',
                    body: JSON.stringify({ action: 'delete_contest' })
                }, activeContest.code);
                localStorage.removeItem(`esc_fc_host_${activeContest.code}`);
                document.getElementById('fcBackToLobbyBtn')?.click();
            } catch (err) {
                alert(`Could not delete contest: ${err.message}`);
            }
        });

        document.getElementById('fcCopyHostCodeBtn')?.addEventListener('click', async () => {
            if (!activeContest) return;
            const ht = getHostToken(activeContest.code);
            if (!ht) return;
            try {
                await navigator.clipboard.writeText(ht);
                alert('Host code copied! Keep it private — anyone with this code can manage the contest.');
            } catch {
                prompt('Copy your private Host Code:', ht);
            }
        });

        document.getElementById('fcSubmitEntryBtn')?.addEventListener('click', async () => {
            if (!activeContest) return;
            const country = document.getElementById('fcCountrySelect')?.value || '';
            const submitter = document.getElementById('fcSubmitterInput')?.value.trim() || '';
            const artist = document.getElementById('fcArtistInput')?.value.trim() || '';
            const songTitle = document.getElementById('fcSongInput')?.value.trim() || '';
            const genre = document.getElementById('fcGenreSelect')?.value || 'Pop';
            const youtubeUrl = document.getElementById('fcYoutubeInput')?.value.trim() || '';

            if (!country || !submitter || !artist || !songTitle) {
                alert('Please choose a country and fill in your nickname, artist, and song title.');
                return;
            }
            if (!extractYoutubeId(youtubeUrl)) {
                alert('Please paste a valid YouTube link (youtube.com/watch?v=... or youtu.be/...).');
                return;
            }

            try {
                const res = await apiFetch(`/fan-contests/${activeContest.code}/entries`, {
                    method: 'POST',
                    body: JSON.stringify({ country, submitter, artist, songTitle, genre, youtubeUrl })
                }, activeContest.code);

                if (res.voterToken && !getVoterToken(activeContest.code)) {
                    setVoterToken(activeContest.code, res.voterToken);
                }
                document.getElementById('fcArtistInput').value = '';
                document.getElementById('fcSongInput').value = '';
                document.getElementById('fcYoutubeInput').value = '';
                if (activeContest.isHost && res.voterToken) {
                    alert(`${country} added!\n\nVoter Code for ${submitter} (${country}):\n${res.voterToken}\n\nShare this code with them if they will vote from their own device.`);
                } else {
                    alert(res.approved
                        ? `${country} submitted! Save your Voter Code shown below so you can vote later.`
                        : `${country} submitted and waiting for host approval!`);
                }
                await openContest(activeContest.code);
            } catch (err) {
                alert(`Submission failed: ${err.message}`);
            }
        });

        document.getElementById('fcRestoreTokenBtn')?.addEventListener('click', async () => {
            if (!activeContest) return;
            const pasted = document.getElementById('fcRestoreTokenInput')?.value.trim() || '';
            if (!pasted) return;
            try {
                const probe = await apiFetch(`/fan-contests/${activeContest.code}`, {
                    headers: { 'X-Host-Token': pasted, 'X-Voter-Token': pasted }
                });
                let recognized = false;
                if (probe.isHost) {
                    setHostToken(activeContest.code, pasted);
                    recognized = true;
                }
                if (probe.myEntry) {
                    setVoterToken(activeContest.code, pasted);
                    recognized = true;
                }
                if (!recognized) {
                    alert('That code does not match any host or entry in this contest.');
                    return;
                }
                document.getElementById('fcRestoreTokenInput').value = '';
                await openContest(activeContest.code);
            } catch (err) {
                alert(err.message);
            }
        });

        document.getElementById('fcSubmitBallotBtn')?.addEventListener('click', async () => {
            if (!activeContest || !activeContest.myEntry) return;
            const approvedCount = activeContest.entries.filter(e => e.approved).length;
            const maxSlots = Math.min(10, Math.max(0, approvedCount - 1));

            const jury = draftBallot.jury.slice(0, maxSlots);
            const tele = draftBallot.tele.slice(0, maxSlots);

            if ((activeContest.votingMode === 'both' || activeContest.votingMode === 'jury') && jury.some(v => !v)) {
                alert(`Please fill all ${maxSlots} Jury slots before submitting.`);
                return;
            }
            if ((activeContest.votingMode === 'both' || activeContest.votingMode === 'tele') && tele.some(v => !v)) {
                alert(`Please fill all ${maxSlots} Televote slots before submitting.`);
                return;
            }

            try {
                await apiFetch(`/fan-contests/${activeContest.code}/vote`, {
                    method: 'POST',
                    body: JSON.stringify({ jury, tele })
                }, activeContest.code);
                alert('Official ballot saved!');
                await openContest(activeContest.code);
            } catch (err) {
                alert(`Could not save ballot: ${err.message}`);
            }
        });

        document.getElementById('fcTogglePublicBtn')?.addEventListener('click', async () => {
            if (!activeContest) return;
            try {
                await apiFetch(`/fan-contests/${activeContest.code}/host`, {
                    method: 'POST',
                    body: JSON.stringify({ action: 'update_settings', isPublic: !activeContest.isPublic })
                }, activeContest.code);
                await openContest(activeContest.code);
            } catch (err) {
                alert(err.message);
            }
        });

        document.getElementById('fcToggleClosedBtn')?.addEventListener('click', async () => {
            if (!activeContest) return;
            try {
                await apiFetch(`/fan-contests/${activeContest.code}/host`, {
                    method: 'POST',
                    body: JSON.stringify({ action: 'update_settings', isClosed: !activeContest.isClosed })
                }, activeContest.code);
                await openContest(activeContest.code);
            } catch (err) {
                alert(err.message);
            }
        });

        document.getElementById('fcOpenVotingBtn')?.addEventListener('click', async () => {
            if (!activeContest) return;
            try {
                await apiFetch(`/fan-contests/${activeContest.code}/host`, {
                    method: 'POST',
                    body: JSON.stringify({ action: 'set_status', status: 'voting' })
                }, activeContest.code);
                await openContest(activeContest.code);
            } catch (err) {
                alert(err.message);
            }
        });

        document.getElementById('fcOpenSubmissionsBtn')?.addEventListener('click', async () => {
            if (!activeContest) return;
            try {
                await apiFetch(`/fan-contests/${activeContest.code}/host`, {
                    method: 'POST',
                    body: JSON.stringify({ action: 'set_status', status: 'submissions' })
                }, activeContest.code);
                await openContest(activeContest.code);
            } catch (err) {
                alert(err.message);
            }
        });

        document.getElementById('fcFinishContestBtn')?.addEventListener('click', async () => {
            if (!activeContest) return;
            try {
                const payload = await apiFetch(`/fan-contests/${activeContest.code}/ballots`, {}, activeContest.code);
                const entries = payload.entries || [];
                if (entries.length < 3) {
                    alert('Need at least 3 approved entries to publish results.');
                    return;
                }
                const missingVotes = entries.filter(e => !e.hasVoted).length;
                if (missingVotes > 0) {
                    const proceed = confirm(
                        `${missingVotes} of ${entries.length} entries have not voted yet.\n\nFinish and publish results anyway? (Non-voters will award 0 points.)`
                    );
                    if (!proceed) return;
                }
                const computed = ESC.voting.computeManualContestResults(entries, payload.votingMode);
                await apiFetch(`/fan-contests/${activeContest.code}/host`, {
                    method: 'POST',
                    body: JSON.stringify({ action: 'publish_results', results: computed })
                }, activeContest.code);
                await openContest(activeContest.code);
                alert('Results published! Use the Results & Live Scoreboard Show bar above to watch ESC Voting or Final Voting.');
            } catch (err) {
                alert(`Could not publish results: ${err.message}`);
            }
        });
    }

    bindEvents();
    renderRecentContests();
    loadBrowseContests();
    ESC.loadData();

    ESC.ready.then(ok => {
        if (!ok) return;
        const hash = location.hash || '';
        const match = hash.match(/^#contest=([A-Za-z0-9]{4,12})$/);
        if (match) {
            openContest(match[1]);
        }
    });

    ESC.fanContest = {
        openContest,
        loadBrowseContests
    };
})();
