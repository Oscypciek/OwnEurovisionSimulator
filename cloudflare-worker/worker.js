import { handleApiRequest, authenticateRequest } from './lib/api.js';

const ALLOWED_EXTENDED_KEYS = new Set([
    'lastPlace',
    'most12s',
    'most0pts',
    'biggestJuryFlop',
    'biggestTeleFlop',
    'biggestGap',
    'juryTeleMismatch',
    'highestTeleScore',
    'highestJuryScore',
    'mostCountriesVoted'
]);

const SUBMIT_COOLDOWN_MS = 25000; // 25s rate limit per IP
const CACHE_TTL_SECONDS = 60;
const CONTEST_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const MAX_CONTEST_ENTRIES = 40;
const MAX_IP_ENTRIES_PER_CONTEST = 2;

const CORS_HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Host-Token, X-Voter-Token'
};

function jsonResponse(data, status = 200, extraHeaders = {}) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            'Content-Type': 'application/json; charset=utf-8',
            ...CORS_HEADERS,
            ...extraHeaders
        }
    });
}

function isValidCountryName(name) {
    return typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 60;
}

async function hashIp(ip) {
    const data = new TextEncoder().encode(ip || 'unknown');
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
        .slice(0, 12)
        .map(b => b.toString(16).padStart(2, '0'))
        .join('');
}

async function sha256Hex(value) {
    const data = new TextEncoder().encode(String(value || ''));
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
        .map(b => b.toString(16).padStart(2, '0'))
        .join('');
}

function generateContestCode(length = 6) {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    let out = '';
    for (let i = 0; i < length; i++) {
        out += alphabet[bytes[i] % alphabet.length];
    }
    return out;
}

function generateSecretToken(byteLen = 16) {
    const bytes = new Uint8Array(byteLen);
    crypto.getRandomValues(bytes);
    return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

function cleanText(val, maxLen) {
    return typeof val === 'string' ? val.replace(/[\x00-\x1F\x7F]/g, '').trim().slice(0, maxLen) : '';
}

function extractYoutubeId(raw) {
    const input = cleanText(raw, 300);
    if (!input) return '';
    if (/^[a-zA-Z0-9_-]{11}$/.test(input)) return input;
    try {
        const u = new URL(input);
        const host = u.hostname.replace(/^www\./, '').toLowerCase();
        if (host === 'youtu.be') {
            const id = u.pathname.replace(/^\/+/, '').split('/')[0];
            return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : '';
        }
        if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com' || host === 'youtube-nocookie.com') {
            const v = u.searchParams.get('v');
            if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
            const parts = u.pathname.split('/').filter(Boolean);
            if ((parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live') && /^[a-zA-Z0-9_-]{11}$/.test(parts[1] || '')) {
                return parts[1];
            }
        }
    } catch {
        return '';
    }
    return '';
}

function safeParseJsonArray(str) {
    if (!str) return [];
    try {
        const parsed = JSON.parse(str);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

let fanSchemaPromise = null;

async function ensureFanContestSchema(env) {
    if (!fanSchemaPromise) {
        fanSchemaPromise = (async () => {
            await env.DB.batch([
                env.DB.prepare(`CREATE TABLE IF NOT EXISTS fan_contests (
                    code TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    theme TEXT NOT NULL DEFAULT '',
                    host_token_hash TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'submissions',
                    require_approval INTEGER NOT NULL DEFAULT 1,
                    voting_mode TEXT NOT NULL DEFAULT 'both',
                    is_public INTEGER NOT NULL DEFAULT 1,
                    is_closed INTEGER NOT NULL DEFAULT 0,
                    results_json TEXT,
                    created_at INTEGER NOT NULL,
                    expires_at INTEGER NOT NULL
                )`),
                env.DB.prepare(`CREATE TABLE IF NOT EXISTS fan_entries (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    contest_code TEXT NOT NULL,
                    country TEXT NOT NULL,
                    submitter TEXT NOT NULL,
                    artist TEXT NOT NULL,
                    song_title TEXT NOT NULL,
                    genre TEXT NOT NULL DEFAULT 'Pop',
                    youtube_id TEXT NOT NULL,
                    voter_token_hash TEXT NOT NULL,
                    ip_hash TEXT NOT NULL,
                    approved INTEGER NOT NULL DEFAULT 0,
                    jury_ballot_json TEXT,
                    tele_ballot_json TEXT,
                    voted_at INTEGER,
                    created_at INTEGER NOT NULL,
                    UNIQUE(contest_code, country),
                    UNIQUE(contest_code, youtube_id)
                )`),
                env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_fan_entries_contest ON fan_entries(contest_code)')
            ]);

            const info = await env.DB.prepare('PRAGMA table_info(fan_contests)').all();
            const cols = new Set((info.results || []).map(r => r.name));
            if (!cols.has('is_public')) {
                await env.DB.prepare('ALTER TABLE fan_contests ADD COLUMN is_public INTEGER NOT NULL DEFAULT 1').run();
            }
            if (!cols.has('is_closed')) {
                await env.DB.prepare('ALTER TABLE fan_contests ADD COLUMN is_closed INTEGER NOT NULL DEFAULT 0').run();
            }
            if (!cols.has('host_user_id')) {
                await env.DB.prepare('ALTER TABLE fan_contests ADD COLUMN host_user_id TEXT').run();
            }

            const entryInfo = await env.DB.prepare('PRAGMA table_info(fan_entries)').all();
            const entryCols = new Set((entryInfo.results || []).map(r => r.name));
            if (!entryCols.has('user_id')) {
                await env.DB.prepare('ALTER TABLE fan_entries ADD COLUMN user_id TEXT').run();
            }

            await env.DB.batch([
                env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_fan_contests_host_user ON fan_contests(host_user_id)'),
                env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_fan_entries_user_id ON fan_entries(user_id)')
            ]);
        })().catch(err => {
            fanSchemaPromise = null;
            throw err;
        });
    }
    return fanSchemaPromise;
}

async function tryAuthenticateRequest(request, env) {
    try {
        return await authenticateRequest(request, env);
    } catch {
        return null;
    }
}

async function tryLinkUserFanContest(env, userId, contestCode, role, contestName, now) {
    if (!userId || !contestCode) return;
    try {
        await env.DB.prepare(
            `INSERT INTO user_fan_contests (user_id, contest_code, role, contest_name, linked_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(user_id, contest_code) DO UPDATE SET
                role = CASE WHEN user_fan_contests.role = 'host' THEN 'host' ELSE excluded.role END,
                contest_name = CASE WHEN excluded.contest_name != '' THEN excluded.contest_name ELSE user_fan_contests.contest_name END,
                linked_at = excluded.linked_at`
        ).bind(userId, contestCode, role, cleanText(contestName || '', 100), now).run();
    } catch {
        // Ignore if user_fan_contests table is not migrated yet
    }
}

async function isContestHost(env, contest, hostToken, authedUser = null) {
    if (!contest) return false;
    if (authedUser && contest.host_user_id && contest.host_user_id === authedUser.id) return true;
    if (!hostToken) return false;
    if (env.ADMIN_SECRET && hostToken === env.ADMIN_SECRET) return true;
    return (await sha256Hex(hostToken)) === contest.host_token_hash;
}

async function getActiveContest(env, code) {
    const cleanCode = cleanText(code, 12).toUpperCase();
    if (!/^[A-Z0-9]{4,12}$/.test(cleanCode)) return null;
    let contest = null;
    try {
        contest = await env.DB.prepare(
            `SELECT fc.*, u.username AS host_username, u.avatar_flag AS host_avatar_flag
             FROM fan_contests fc
             LEFT JOIN users u ON u.id = fc.host_user_id
             WHERE fc.code = ?`
        ).bind(cleanCode).first();
    } catch {
        contest = await env.DB.prepare('SELECT * FROM fan_contests WHERE code = ?').bind(cleanCode).first();
    }
    if (!contest || contest.expires_at < Date.now()) return null;
    return contest;
}

async function handleListFanContests(env) {
    const now = Date.now();
    let res;
    try {
        res = await env.DB.prepare(
            `SELECT fc.code, fc.title, fc.theme, fc.status, fc.voting_mode, fc.is_closed, fc.created_at, fc.expires_at,
                    u.username AS host_username, u.avatar_flag AS host_avatar_flag,
                    (SELECT COUNT(*) FROM fan_entries fe WHERE fe.contest_code = fc.code AND fe.approved = 1) AS entry_count
             FROM fan_contests fc
             LEFT JOIN users u ON u.id = fc.host_user_id
             WHERE (fc.is_public = 1 OR fc.is_public IS NULL) AND fc.expires_at > ?
             ORDER BY fc.created_at DESC
             LIMIT 50`
        ).bind(now).all();
    } catch {
        res = await env.DB.prepare(
            `SELECT fc.code, fc.title, fc.theme, fc.status, fc.voting_mode, fc.is_closed, fc.created_at, fc.expires_at,
                    (SELECT COUNT(*) FROM fan_entries fe WHERE fe.contest_code = fc.code AND fe.approved = 1) AS entry_count
             FROM fan_contests fc
             WHERE (fc.is_public = 1 OR fc.is_public IS NULL) AND fc.expires_at > ?
             ORDER BY fc.created_at DESC
             LIMIT 50`
        ).bind(now).all();
    }

    const contests = (res.results || []).map(r => ({
        code: r.code,
        title: r.title,
        theme: r.theme,
        status: r.status,
        votingMode: r.voting_mode,
        isClosed: Boolean(r.is_closed),
        entryCount: Number(r.entry_count || 0),
        host_username: r.host_username || null,
        host_avatar_flag: r.host_avatar_flag || null,
        createdAt: r.created_at,
        expiresAt: r.expires_at
    }));

    return jsonResponse({ contests });
}

async function handleCreateFanContest(request, env) {
    let body;
    try {
        body = await request.json();
    } catch {
        return jsonResponse({ error: 'Invalid JSON body' }, 400);
    }

    const title = cleanText(body?.title, 80);
    const theme = cleanText(body?.theme, 140);
    const votingMode = ['both', 'tele', 'jury'].includes(body?.votingMode) ? body.votingMode : 'both';
    const requireApproval = body?.requireApproval === false ? 0 : 1;
    const isPublic = body?.isPublic === false ? 0 : 1;
    const isClosed = body?.isClosed === true ? 1 : 0;
    const customPasscode = cleanText(body?.hostPasscode || '', 64);

    if (title.length < 2) {
        return jsonResponse({ error: 'Contest title must be at least 2 characters.' }, 400);
    }
    if (customPasscode && customPasscode.length < 6) {
        return jsonResponse({ error: 'Custom host passcode must be at least 6 characters (or leave empty for auto-generated).' }, 400);
    }

    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const rateKey = `${await hashIp(ip)}:fc_create`;
    const now = Date.now();
    const rateRow = await env.DB.prepare('SELECT last_submit_ms FROM rate_limits WHERE ip_hash = ?').bind(rateKey).first();
    if (rateRow && (now - rateRow.last_submit_ms) < 30000) {
        return jsonResponse({ error: 'Please wait 30s before creating another contest.' }, 429);
    }

    let code = '';
    for (let attempt = 0; attempt < 6; attempt++) {
        const candidate = generateContestCode(6);
        const existing = await env.DB.prepare('SELECT code FROM fan_contests WHERE code = ?').bind(candidate).first();
        if (!existing) {
            code = candidate;
            break;
        }
    }
    if (!code) {
        return jsonResponse({ error: 'Could not allocate contest code, try again.' }, 503);
    }

    const auth = await tryAuthenticateRequest(request, env);
    const hostUserId = auth?.user?.id || null;
    const hostToken = customPasscode || generateSecretToken(16);
    const hostTokenHash = await sha256Hex(hostToken);
    const expiresAt = now + CONTEST_TTL_MS;

    const stmts = [
        env.DB.prepare(
            'INSERT INTO rate_limits (ip_hash, last_submit_ms) VALUES (?, ?) ON CONFLICT(ip_hash) DO UPDATE SET last_submit_ms = excluded.last_submit_ms'
        ).bind(rateKey, now),
        env.DB.prepare(
            'INSERT INTO fan_contests (code, title, theme, host_token_hash, host_user_id, status, require_approval, voting_mode, is_public, is_closed, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        ).bind(code, title, theme, hostTokenHash, hostUserId, 'submissions', requireApproval, votingMode, isPublic, isClosed, now, expiresAt)
    ];

    if (Math.random() < 0.1) {
        stmts.push(env.DB.prepare('DELETE FROM fan_entries WHERE contest_code IN (SELECT code FROM fan_contests WHERE expires_at < ?)').bind(now));
        stmts.push(env.DB.prepare('DELETE FROM fan_contests WHERE expires_at < ?').bind(now));
    }

    await env.DB.batch(stmts);
    if (hostUserId) {
        await tryLinkUserFanContest(env, hostUserId, code, 'host', title, now);
    }

    return jsonResponse({
        code,
        hostToken,
        expiresAt,
        host_username: auth?.user?.username || null,
        host_avatar_flag: auth?.user?.avatar_flag || null
    }, 201);
}

async function handleGetFanContest(request, env, code) {
    const contest = await getActiveContest(env, code);
    if (!contest) {
        return jsonResponse({ error: 'Fan contest not found or expired.' }, 404);
    }

    const auth = await tryAuthenticateRequest(request, env);
    const authedUser = auth?.user || null;
    const hostToken = cleanText(request.headers.get('X-Host-Token') || '', 128);
    const voterToken = cleanText(request.headers.get('X-Voter-Token') || '', 128);
    const isHost = await isContestHost(env, contest, hostToken, authedUser);
    const isAccountHost = Boolean(authedUser && contest.host_user_id && contest.host_user_id === authedUser.id);
    const voterHash = voterToken ? await sha256Hex(voterToken) : '';

    const entriesRes = await env.DB.prepare(
        'SELECT id, country, submitter, artist, song_title, genre, youtube_id, voter_token_hash, user_id, approved, jury_ballot_json, tele_ballot_json, voted_at, created_at FROM fan_entries WHERE contest_code = ? ORDER BY id ASC'
    ).bind(contest.code).all();

    const rows = entriesRes.results || [];
    let myEntry = null;
    const publicEntries = [];

    for (const row of rows) {
        const isMineByToken = Boolean(voterHash && row.voter_token_hash === voterHash);
        const isMineByAccount = Boolean(authedUser && row.user_id && row.user_id === authedUser.id);
        const isMine = isMineByToken || isMineByAccount;
        if (isMine && !myEntry) {
            myEntry = {
                id: row.id,
                country: row.country,
                submitter: row.submitter,
                artist: row.artist,
                songTitle: row.song_title,
                genre: row.genre,
                youtubeId: row.youtube_id,
                approved: Boolean(row.approved),
                hasVoted: Boolean(row.voted_at),
                linkedToAccount: isMineByAccount,
                jury: safeParseJsonArray(row.jury_ballot_json),
                tele: safeParseJsonArray(row.tele_ballot_json)
            };
        }
        if (isHost || row.approved === 1 || isMine) {
            publicEntries.push({
                id: row.id,
                country: row.country,
                submitter: row.submitter,
                artist: row.artist,
                songTitle: row.song_title,
                genre: row.genre,
                youtubeId: row.youtube_id,
                approved: Boolean(row.approved),
                hasVoted: Boolean(row.voted_at),
                isMine
            });
        }
    }

    let parsedResults = null;
    if (contest.status === 'finished' && contest.results_json) {
        try {
            parsedResults = JSON.parse(contest.results_json);
        } catch {
            parsedResults = null;
        }
    }

    return jsonResponse({
        code: contest.code,
        title: contest.title,
        theme: contest.theme,
        status: contest.status,
        requireApproval: Boolean(contest.require_approval),
        votingMode: contest.voting_mode,
        isPublic: contest.is_public === null || contest.is_public === undefined ? true : Boolean(contest.is_public),
        isClosed: Boolean(contest.is_closed),
        expiresAt: contest.expires_at,
        host_username: contest.host_username || null,
        host_avatar_flag: contest.host_avatar_flag || null,
        isHost,
        isAccountHost,
        myEntry,
        entries: publicEntries,
        results: parsedResults
    });
}

async function handleSubmitFanEntry(request, env, code) {
    const contest = await getActiveContest(env, code);
    if (!contest) {
        return jsonResponse({ error: 'Fan contest not found or expired.' }, 404);
    }

    const auth = await tryAuthenticateRequest(request, env);
    const authedUser = auth?.user || null;
    const hostToken = cleanText(request.headers.get('X-Host-Token') || '', 128);
    const isHost = await isContestHost(env, contest, hostToken, authedUser);

    if (contest.is_closed === 1 && !isHost) {
        return jsonResponse({ error: 'This contest is closed to new entries (Spectator Mode).' }, 403);
    }
    if (contest.status !== 'submissions' && !isHost) {
        return jsonResponse({ error: 'Submissions are closed for this contest.' }, 400);
    }

    let body;
    try {
        body = await request.json();
    } catch {
        return jsonResponse({ error: 'Invalid JSON body' }, 400);
    }

    const country = cleanText(body?.country, 60);
    const submitter = cleanText(body?.submitter, 40);
    const artist = cleanText(body?.artist, 80);
    const songTitle = cleanText(body?.songTitle, 100);
    const genre = cleanText(body?.genre, 30) || 'Pop';
    const youtubeId = extractYoutubeId(body?.youtubeUrl || '');

    if (!country || !submitter || !artist || !songTitle) {
        return jsonResponse({ error: 'Country, nickname, artist, and song title are all required.' }, 400);
    }
    if (!youtubeId) {
        return jsonResponse({ error: 'Please provide a valid YouTube video URL or 11-character video ID.' }, 400);
    }

    const countRow = await env.DB.prepare('SELECT COUNT(*) as cnt FROM fan_entries WHERE contest_code = ?').bind(contest.code).first();
    if ((countRow?.cnt || 0) >= MAX_CONTEST_ENTRIES) {
        return jsonResponse({ error: `Contest is full (max ${MAX_CONTEST_ENTRIES} entries).` }, 400);
    }

    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const ipHash = await hashIp(ip);
    const now = Date.now();

    if (!isHost) {
        const rateKey = `${ipHash}:fc_entry`;
        const rateRow = await env.DB.prepare('SELECT last_submit_ms FROM rate_limits WHERE ip_hash = ?').bind(rateKey).first();
        if (rateRow && (now - rateRow.last_submit_ms) < 15000) {
            return jsonResponse({ error: 'Please wait 15s before submitting another entry.' }, 429);
        }

        const ipCount = await env.DB.prepare('SELECT COUNT(*) as cnt FROM fan_entries WHERE contest_code = ? AND ip_hash = ?')
            .bind(contest.code, ipHash)
            .first();
        if ((ipCount?.cnt || 0) >= MAX_IP_ENTRIES_PER_CONTEST) {
            return jsonResponse({ error: `Limit reached: max ${MAX_IP_ENTRIES_PER_CONTEST} entries per network in this contest.` }, 429);
        }

        await env.DB.prepare(
            'INSERT INTO rate_limits (ip_hash, last_submit_ms) VALUES (?, ?) ON CONFLICT(ip_hash) DO UPDATE SET last_submit_ms = excluded.last_submit_ms'
        ).bind(rateKey, now).run();
    }

    const voterToken = generateSecretToken(16);
    const voterTokenHash = await sha256Hex(voterToken);
    const approved = (contest.require_approval === 0 || isHost) ? 1 : 0;

    // Bind entry to authenticated user's account (if host is adding extra entries for guests,
    // bind only the host's own first entry so subsequent guest entries stay separate).
    let entryUserId = null;
    if (authedUser) {
        if (!isHost) {
            entryUserId = authedUser.id;
        } else {
            const existingOwn = await env.DB.prepare(
                'SELECT id FROM fan_entries WHERE contest_code = ? AND user_id = ? LIMIT 1'
            ).bind(contest.code, authedUser.id).first();
            if (!existingOwn) {
                entryUserId = authedUser.id;
            }
        }
    }

    try {
        const res = await env.DB.prepare(
            'INSERT INTO fan_entries (contest_code, country, submitter, artist, song_title, genre, youtube_id, voter_token_hash, user_id, ip_hash, approved, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        ).bind(contest.code, country, submitter, artist, songTitle, genre, youtubeId, voterTokenHash, entryUserId, ipHash, approved, now).run();

        if (authedUser) {
            await tryLinkUserFanContest(env, authedUser.id, contest.code, isHost ? 'host' : 'participant', contest.title, now);
        }

        return jsonResponse({
            entryId: res.meta?.last_row_id || null,
            country,
            voterToken,
            approved: Boolean(approved),
            linkedToAccount: Boolean(entryUserId)
        }, 201);
    } catch (err) {
        const msg = String(err?.message || '');
        if (msg.includes('UNIQUE')) {
            return jsonResponse({ error: 'That country or YouTube song has already been submitted to this contest.' }, 409);
        }
        throw err;
    }
}

async function handleSubmitFanVote(request, env, code) {
    const contest = await getActiveContest(env, code);
    if (!contest) {
        return jsonResponse({ error: 'Fan contest not found or expired.' }, 404);
    }
    if (contest.status !== 'voting') {
        return jsonResponse({ error: 'Voting is not currently open for this contest.' }, 400);
    }

    let body;
    try {
        body = await request.json();
    } catch {
        return jsonResponse({ error: 'Invalid JSON body' }, 400);
    }

    const auth = await tryAuthenticateRequest(request, env);
    const authedUser = auth?.user || null;
    const voterToken = cleanText(request.headers.get('X-Voter-Token') || body?.voterToken || '', 128);
    if (!voterToken && !authedUser) {
        return jsonResponse({ error: 'Voter code or signed-in account is required to cast a ballot.' }, 401);
    }

    const voterHash = voterToken ? await sha256Hex(voterToken) : '';
    const entriesRes = await env.DB.prepare(
        'SELECT id, country, voter_token_hash, user_id, approved FROM fan_entries WHERE contest_code = ?'
    ).bind(contest.code).all();
    const entries = entriesRes.results || [];

    const myEntry = entries.find(e =>
        (voterHash && e.voter_token_hash === voterHash) ||
        (authedUser && e.user_id && e.user_id === authedUser.id)
    );
    if (!myEntry) {
        return jsonResponse({ error: 'Invalid voter code or no linked entry found for this contest.' }, 403);
    }
    if (myEntry.approved !== 1) {
        return jsonResponse({ error: 'Your entry is not approved yet and cannot vote.' }, 403);
    }

    const approvedCountries = new Set(entries.filter(e => e.approved === 1).map(e => e.country));
    const maxSlots = Math.min(10, Math.max(0, approvedCountries.size - 1));
    if (maxSlots === 0) {
        return jsonResponse({ error: 'Not enough approved entries to vote.' }, 400);
    }

    const validateBallot = (arr, label) => {
        if (!Array.isArray(arr)) return { error: `${label} ballot is required.` };
        const clean = [];
        const seen = new Set();
        for (const item of arr.slice(0, maxSlots)) {
            const c = cleanText(item, 60);
            if (!c) continue;
            if (c === myEntry.country) return { error: `You cannot vote for your own country (${myEntry.country}).` };
            if (!approvedCountries.has(c)) return { error: `Unknown or unapproved country in ${label}: ${c}` };
            if (seen.has(c)) return { error: `Duplicate country in ${label}: ${c}` };
            seen.add(c);
            clean.push(c);
        }
        if (clean.length < maxSlots) {
            return { error: `Please fill all ${maxSlots} slots in your ${label} ballot.` };
        }
        return { picks: clean };
    };

    let juryPicks = [];
    let telePicks = [];

    if (contest.voting_mode === 'both' || contest.voting_mode === 'jury') {
        const res = validateBallot(body?.jury, 'Jury');
        if (res.error) return jsonResponse({ error: res.error }, 400);
        juryPicks = res.picks;
    }
    if (contest.voting_mode === 'both' || contest.voting_mode === 'tele') {
        const res = validateBallot(body?.tele, 'Televote');
        if (res.error) return jsonResponse({ error: res.error }, 400);
        telePicks = res.picks;
    }

    const now = Date.now();
    await env.DB.prepare(
        'UPDATE fan_entries SET jury_ballot_json = ?, tele_ballot_json = ?, voted_at = ? WHERE id = ?'
    ).bind(JSON.stringify(juryPicks), JSON.stringify(telePicks), now, myEntry.id).run();

    if (authedUser) {
        const isHost = contest.host_user_id === authedUser.id;
        await tryLinkUserFanContest(env, authedUser.id, contest.code, isHost ? 'host' : 'participant', contest.title, now);
    }

    return jsonResponse({ ok: true, country: myEntry.country, votedAt: now });
}

async function handleHostAction(request, env, code) {
    const contest = await getActiveContest(env, code);
    if (!contest) {
        return jsonResponse({ error: 'Fan contest not found or expired.' }, 404);
    }

    const auth = await tryAuthenticateRequest(request, env);
    const hostToken = cleanText(request.headers.get('X-Host-Token') || '', 128);
    if (!(await isContestHost(env, contest, hostToken, auth?.user || null))) {
        return jsonResponse({ error: 'Host authorization failed.' }, 403);
    }

    let body;
    try {
        body = await request.json();
    } catch {
        return jsonResponse({ error: 'Invalid JSON body' }, 400);
    }

    const action = body?.action;
    if (action === 'approve' || action === 'reject') {
        const entryId = parseInt(body?.entryId, 10);
        if (!Number.isFinite(entryId)) return jsonResponse({ error: 'Invalid entryId' }, 400);
        if (action === 'approve') {
            await env.DB.prepare('UPDATE fan_entries SET approved = 1 WHERE id = ? AND contest_code = ?').bind(entryId, contest.code).run();
        } else {
            await env.DB.prepare('DELETE FROM fan_entries WHERE id = ? AND contest_code = ?').bind(entryId, contest.code).run();
        }
        return jsonResponse({ ok: true });
    }

    if (action === 'set_status') {
        const nextStatus = body?.status;
        if (!['submissions', 'voting', 'finished'].includes(nextStatus)) {
            return jsonResponse({ error: 'Invalid status' }, 400);
        }
        if (nextStatus === 'voting') {
            const cntRow = await env.DB.prepare('SELECT COUNT(*) as cnt FROM fan_entries WHERE contest_code = ? AND approved = 1').bind(contest.code).first();
            if ((cntRow?.cnt || 0) < 3) {
                return jsonResponse({ error: 'Need at least 3 approved entries before opening voting.' }, 400);
            }
        }
        await env.DB.prepare('UPDATE fan_contests SET status = ? WHERE code = ?').bind(nextStatus, contest.code).run();
        return jsonResponse({ ok: true, status: nextStatus });
    }

    if (action === 'update_settings') {
        const nextPublic = typeof body?.isPublic === 'boolean' ? (body.isPublic ? 1 : 0) : contest.is_public;
        const nextClosed = typeof body?.isClosed === 'boolean' ? (body.isClosed ? 1 : 0) : contest.is_closed;
        await env.DB.prepare('UPDATE fan_contests SET is_public = ?, is_closed = ? WHERE code = ?')
            .bind(nextPublic, nextClosed, contest.code).run();
        return jsonResponse({ ok: true, isPublic: Boolean(nextPublic), isClosed: Boolean(nextClosed) });
    }

    if (action === 'delete_contest') {
        await env.DB.batch([
            env.DB.prepare('DELETE FROM fan_entries WHERE contest_code = ?').bind(contest.code),
            env.DB.prepare('DELETE FROM fan_contests WHERE code = ?').bind(contest.code)
        ]);
        return jsonResponse({ ok: true, deleted: true });
    }

    if (action === 'publish_results') {
        if (!body?.results || typeof body.results !== 'object') {
            return jsonResponse({ error: 'Missing results payload' }, 400);
        }
        const raw = JSON.stringify(body.results);
        if (raw.length > 131072) {
            return jsonResponse({ error: 'Results payload too large' }, 400);
        }
        await env.DB.prepare('UPDATE fan_contests SET status = ?, results_json = ? WHERE code = ?')
            .bind('finished', raw, contest.code).run();
        return jsonResponse({ ok: true, status: 'finished' });
    }

    return jsonResponse({ error: 'Unknown host action' }, 400);
}

async function handleGetHostBallots(request, env, code) {
    const contest = await getActiveContest(env, code);
    if (!contest) {
        return jsonResponse({ error: 'Fan contest not found or expired.' }, 404);
    }
    const auth = await tryAuthenticateRequest(request, env);
    const hostToken = cleanText(request.headers.get('X-Host-Token') || '', 128);
    if (!(await isContestHost(env, contest, hostToken, auth?.user || null))) {
        return jsonResponse({ error: 'Host authorization failed.' }, 403);
    }

    const res = await env.DB.prepare(
        'SELECT id, country, submitter, artist, song_title, genre, youtube_id, jury_ballot_json, tele_ballot_json, voted_at FROM fan_entries WHERE contest_code = ? AND approved = 1 ORDER BY id ASC'
    ).bind(contest.code).all();

    const entries = (res.results || []).map(r => ({
        id: r.id,
        country: r.country,
        submitter: r.submitter,
        artist: r.artist,
        songTitle: r.song_title,
        genre: r.genre,
        youtubeId: r.youtube_id,
        hasVoted: Boolean(r.voted_at),
        jury: safeParseJsonArray(r.jury_ballot_json),
        tele: safeParseJsonArray(r.tele_ballot_json)
    }));

    return jsonResponse({ code: contest.code, votingMode: contest.voting_mode, entries });
}

async function handleGetLeaderboard(request, env, ctx) {
    const cacheKey = new Request(new URL('/leaderboard', request.url).toString(), { method: 'GET' });
    const cache = caches.default;
    const cached = await cache.match(cacheKey);
    if (cached) {
        return cached;
    }

    const [metaRow, winsRes, extRes] = await env.DB.batch([
        env.DB.prepare("SELECT value FROM meta WHERE key = 'total_sims'"),
        env.DB.prepare('SELECT country, wins FROM country_wins ORDER BY wins DESC LIMIT 100'),
        env.DB.prepare('SELECT category, country, count FROM extended_stats')
    ]);

    const totalSims = metaRow.results?.[0]?.value ?? 0;
    const winCounts = {};
    for (const row of winsRes.results || []) {
        winCounts[row.country] = row.wins;
    }

    const extended = {};
    for (const row of extRes.results || []) {
        if (!extended[row.category]) extended[row.category] = {};
        extended[row.category][row.country] = row.count;
    }

    const response = jsonResponse(
        { totalSims, winCounts, extended },
        200,
        { 'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}` }
    );

    ctx.waitUntil(cache.put(cacheKey, response.clone()));
    return response;
}

async function handleSubmit(request, env, ctx) {
    let body;
    try {
        body = await request.json();
    } catch {
        return jsonResponse({ error: 'Invalid JSON body' }, 400);
    }

    const winner = typeof body?.winner === 'string' ? body.winner.trim() : '';
    if (!isValidCountryName(winner)) {
        return jsonResponse({ error: 'Invalid winner' }, 400);
    }

    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const ipHash = await hashIp(ip);
    const now = Date.now();

    const rateRow = await env.DB.prepare('SELECT last_submit_ms FROM rate_limits WHERE ip_hash = ?')
        .bind(ipHash)
        .first();

    if (rateRow && (now - rateRow.last_submit_ms) < SUBMIT_COOLDOWN_MS) {
        return jsonResponse({ error: 'Rate limit exceeded. Try again shortly.' }, 429);
    }

    const statements = [
        env.DB.prepare(
            'INSERT INTO rate_limits (ip_hash, last_submit_ms) VALUES (?, ?) ON CONFLICT(ip_hash) DO UPDATE SET last_submit_ms = excluded.last_submit_ms'
        ).bind(ipHash, now),
        env.DB.prepare(
            "INSERT INTO meta (key, value) VALUES ('total_sims', 1) ON CONFLICT(key) DO UPDATE SET value = value + 1"
        ),
        env.DB.prepare(
            'INSERT INTO country_wins (country, wins) VALUES (?, 1) ON CONFLICT(country) DO UPDATE SET wins = wins + 1'
        ).bind(winner)
    ];

    if (body.extended && typeof body.extended === 'object') {
        for (const [category, country] of Object.entries(body.extended)) {
            if (!ALLOWED_EXTENDED_KEYS.has(category)) continue;
            if (!isValidCountryName(country)) continue;
            statements.push(
                env.DB.prepare(
                    'INSERT INTO extended_stats (category, country, count) VALUES (?, ?, 1) ON CONFLICT(category, country) DO UPDATE SET count = count + 1'
                ).bind(category, country.trim())
            );
        }
    }

    if (Math.random() < 0.05) {
        statements.push(
            env.DB.prepare('DELETE FROM rate_limits WHERE last_submit_ms < ?').bind(now - 600000)
        );
    }

    await env.DB.batch(statements);

    // Purge edge cache so next fetch reflects the new win
    const cacheKey = new Request(new URL('/leaderboard', request.url).toString(), { method: 'GET' });
    ctx.waitUntil(caches.default.delete(cacheKey));

    return jsonResponse({ ok: true });
}

export default {
    async fetch(request, env, ctx) {
        if (request.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: CORS_HEADERS });
        }

        if (!env.DB) {
            return jsonResponse({ error: 'D1 binding "DB" is not configured' }, 500);
        }

        const url = new URL(request.url);
        const path = url.pathname.replace(/\/+$/, '') || '/';
        try {
            if (path.startsWith('/api/')) {
                return await handleApiRequest(request, env, ctx, url, path, CORS_HEADERS);
            }

            if (request.method === 'GET' && (path === '/' || path === '/leaderboard')) {
                return await handleGetLeaderboard(request, env, ctx);
            }
            if (request.method === 'POST' && path === '/submit') {
                return await handleSubmit(request, env, ctx);
            }

            // Fan Contest endpoints (Beta)
            if (path === '/fan-contests' || path.startsWith('/fan-contests/')) {
                await ensureFanContestSchema(env);
            }
            if (request.method === 'GET' && path === '/fan-contests') {
                return await handleListFanContests(env);
            }
            if (request.method === 'POST' && path === '/fan-contests') {
                return await handleCreateFanContest(request, env);
            }
            const fcMatch = path.match(/^\/fan-contests\/([A-Za-z0-9]{4,12})(?:\/([a-z-]+))?$/);
            if (fcMatch) {
                const code = fcMatch[1];
                const sub = fcMatch[2] || '';
                if (request.method === 'GET' && !sub) {
                    return await handleGetFanContest(request, env, code);
                }
                if (request.method === 'GET' && sub === 'ballots') {
                    return await handleGetHostBallots(request, env, code);
                }
                if (request.method === 'POST' && sub === 'entries') {
                    return await handleSubmitFanEntry(request, env, code);
                }
                if (request.method === 'POST' && sub === 'vote') {
                    return await handleSubmitFanVote(request, env, code);
                }
                if (request.method === 'POST' && sub === 'host') {
                    return await handleHostAction(request, env, code);
                }
            }

            return jsonResponse({ error: 'Not found' }, 404);
        } catch (err) {
            return jsonResponse({ error: err.message || 'Internal error' }, 500);
        }
    }
};
