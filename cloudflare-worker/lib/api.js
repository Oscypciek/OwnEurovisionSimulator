// =============================================================================
// User Accounts, Cloud Sync, Simulation History, Followers, Community Hub &
// Custom Themes API Handlers (`/api/*`)
// =============================================================================

import {
    SESSION_TTL_MS,
    MAX_SCENARIO_BYTES,
    MAX_RESULTS_BYTES,
    MAX_CUSTOM_COUNTRIES_BYTES,
    getClientIp,
    hashIp,
    sha256Hex,
    generateSessionToken,
    generateId,
    hashPassword,
    verifyPassword,
    dummyPasswordVerify,
    cleanText,
    cleanMultilineText,
    validateUsername,
    validatePassword,
    validateEmail,
    sanitizeAvatarFlag,
    parseAndValidateJsonPayload,
    safeJsonParse,
    checkRateLimit,
    sanitizeThemeJson
} from './security.js';
import {
    getUserOAuthMeta,
    handleGetAuthProviders,
    handleOAuthStart,
    handleOAuthCallback,
    handleOAuthExchange
} from './oauth.js';

const MAX_SCENARIOS_PER_USER = 100;
const MAX_THEMES_PER_USER = 50;
const REGISTER_RATE_LIMIT = { max: 5, windowMs: 15 * 60 * 1000 }; // 5 / 15 min per IP
const LOGIN_RATE_LIMIT = { max: 15, windowMs: 15 * 60 * 1000 };   // 15 / 15 min per IP

const LIKE_TARGET_TABLES = {
    scenario: 'cloud_scenarios',
    history: 'sim_history',
    theme: 'user_themes'
};

function makeJsonResponse(corsHeaders) {
    return (data, status = 200, extraHeaders = {}) =>
        new Response(JSON.stringify(data), {
            status,
            headers: {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'no-store',
                ...corsHeaders,
                ...extraHeaders
            }
        });
}

async function readJsonBody(request) {
    try {
        const body = await request.json();
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
            return { error: 'JSON body must be an object.' };
        }
        return { body };
    } catch {
        return { error: 'Invalid JSON body.' };
    }
}

function extractBearerToken(request) {
    const auth = request.headers.get('Authorization') || '';
    const match = auth.match(/^Bearer\s+([A-Za-z0-9._~+/=-]{16,256})$/i);
    return match ? match[1] : null;
}

export async function authenticateRequest(request, env) {
    const token = extractBearerToken(request);
    if (!token) return null;

    const tokenHash = await sha256Hex(token);
    const now = Date.now();
    const row = await env.DB.prepare(
        `SELECT s.token_hash, s.expires_at,
                u.id, u.username, u.username_lower, u.email, u.avatar_flag, u.bio, u.created_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?`
    ).bind(tokenHash, now).first();

    if (!row) return null;

    return {
        tokenHash: row.token_hash,
        user: {
            id: row.id,
            username: row.username,
            username_lower: row.username_lower,
            email: row.email || null,
            avatar_flag: row.avatar_flag || 'eu',
            bio: row.bio || '',
            created_at: Number(row.created_at)
        }
    };
}

async function getFollowCounts(env, userId) {
    const [followersRes, followingRes] = await env.DB.batch([
        env.DB.prepare('SELECT COUNT(*) AS cnt FROM follows WHERE following_id = ?').bind(userId),
        env.DB.prepare('SELECT COUNT(*) AS cnt FROM follows WHERE follower_id = ?').bind(userId)
    ]);
    return {
        followers_count: Number(followersRes.results?.[0]?.cnt || 0),
        following_count: Number(followingRes.results?.[0]?.cnt || 0)
    };
}

async function getPersonalSimStats(env, userId, publicOnly = false) {
    const publicClause = publicOnly ? ' AND is_public = 1' : '';
    const [totalRes, winnersRes, lastPlaceRes] = await env.DB.batch([
        env.DB.prepare(`SELECT COUNT(*) AS cnt FROM sim_history WHERE user_id = ?${publicClause}`).bind(userId),
        env.DB.prepare(
            `SELECT winner_country AS country, COUNT(*) AS count
             FROM sim_history
             WHERE user_id = ?${publicClause} AND winner_country IS NOT NULL AND winner_country != ''
             GROUP BY winner_country
             ORDER BY count DESC, country ASC
             LIMIT 20`
        ).bind(userId),
        env.DB.prepare(
            `SELECT last_place AS country, COUNT(*) AS count
             FROM sim_history
             WHERE user_id = ?${publicClause} AND last_place IS NOT NULL AND last_place != ''
             GROUP BY last_place
             ORDER BY count DESC, country ASC
             LIMIT 20`
        ).bind(userId)
    ]);

    return {
        total_sims: Number(totalRes.results?.[0]?.cnt || 0),
        top_winners: (winnersRes.results || []).map(r => ({
            country: r.country,
            count: Number(r.count || 0)
        })),
        most_last_places: (lastPlaceRes.results || []).map(r => ({
            country: r.country,
            count: Number(r.count || 0)
        }))
    };
}

async function getUserLikedSet(env, userId, targetTypes) {
    if (!userId) return new Set();
    const placeholders = targetTypes.map(() => '?').join(', ');
    const res = await env.DB.prepare(
        `SELECT target_type, target_id FROM content_likes WHERE user_id = ? AND target_type IN (${placeholders})`
    ).bind(userId, ...targetTypes).all();

    const set = new Set();
    for (const row of res.results || []) {
        set.add(`${row.target_type}:${row.target_id}`);
    }
    return set;
}

function formatSelfUser(user, counts, oauthMeta = { oauth_providers: [], can_change_username: false }) {
    return {
        id: user.id,
        username: user.username,
        email: user.email || null,
        avatar_flag: user.avatar_flag || 'eu',
        bio: user.bio || '',
        created_at: Number(user.created_at),
        followers_count: counts.followers_count,
        following_count: counts.following_count,
        oauth_providers: oauthMeta.oauth_providers || [],
        can_change_username: Boolean(oauthMeta.can_change_username)
    };
}

function formatScenarioRow(row, includeJson = true, likedSet = null) {
    const out = {
        id: row.id,
        user_id: row.user_id,
        title: row.title,
        description: row.description || '',
        country_count: Number(row.country_count || 0),
        is_public: Boolean(row.is_public),
        likes_count: Number(row.likes_count || 0),
        clones_count: Number(row.clones_count || 0),
        created_at: Number(row.created_at),
        updated_at: Number(row.updated_at)
    };
    if (includeJson) {
        out.scenario_json = safeJsonParse(row.scenario_json, {});
    }
    if (row.author_username) {
        out.author = {
            username: row.author_username,
            avatar_flag: row.author_flag || 'eu'
        };
    }
    if (likedSet) {
        out.liked_by_me = likedSet.has(`scenario:${row.id}`);
    }
    return out;
}

function formatHistoryRow(row, includeJson = true, likedSet = null) {
    const out = {
        id: row.id,
        user_id: row.user_id,
        title: row.title,
        winner_country: row.winner_country,
        winner_flag: row.winner_flag || null,
        runner_up: row.runner_up || null,
        third_place: row.third_place || null,
        last_place: row.last_place || null,
        country_count: Number(row.country_count || 0),
        is_public: Boolean(row.is_public),
        likes_count: Number(row.likes_count || 0),
        created_at: Number(row.created_at)
    };
    if (includeJson) {
        out.results_json = safeJsonParse(row.results_json, {});
    }
    if (row.author_username) {
        out.author = {
            username: row.author_username,
            avatar_flag: row.author_flag || 'eu'
        };
    }
    if (likedSet) {
        out.liked_by_me = likedSet.has(`history:${row.id}`);
    }
    return out;
}

function formatThemeRow(row, likedSet = null) {
    const out = {
        id: row.id,
        user_id: row.user_id,
        name: row.name,
        description: row.description || '',
        theme_json: safeJsonParse(row.theme_json, {}),
        is_public: Boolean(row.is_public),
        likes_count: Number(row.likes_count || 0),
        installs_count: Number(row.installs_count || 0),
        created_at: Number(row.created_at),
        updated_at: Number(row.updated_at)
    };
    if (row.author_username) {
        out.author = {
            username: row.author_username,
            avatar_flag: row.author_flag || 'eu'
        };
    }
    if (likedSet) {
        out.liked_by_me = likedSet.has(`theme:${row.id}`);
    }
    return out;
}

function parseBoolFlag(val, fallback = 0) {
    if (val === undefined || val === null) return fallback;
    if (typeof val === 'boolean') return val ? 1 : 0;
    if (val === 1 || val === '1' || val === 'true') return 1;
    if (val === 0 || val === '0' || val === 'false') return 0;
    return fallback;
}

function inferScenarioCountryCount(parsedScenario, explicitCount) {
    if (Number.isInteger(explicitCount) && explicitCount >= 0 && explicitCount <= 500) {
        return explicitCount;
    }
    if (Array.isArray(parsedScenario)) return Math.min(500, parsedScenario.length);
    if (parsedScenario && typeof parsedScenario === 'object') {
        if (Array.isArray(parsedScenario.selectedCountriesData)) return Math.min(500, parsedScenario.selectedCountriesData.length);
        if (Array.isArray(parsedScenario.countries)) return Math.min(500, parsedScenario.countries.length);
        if (Array.isArray(parsedScenario.participants)) return Math.min(500, parsedScenario.participants.length);
        if (Array.isArray(parsedScenario.contestants)) return Math.min(500, parsedScenario.contestants.length);
    }
    return 0;
}

// =============================================================================
// Auth & Profile Handlers
// =============================================================================

async function handleRegister(request, env, json) {
    const ipHash = await hashIp(getClientIp(request));
    const rl = await checkRateLimit(env, `auth_register:${ipHash}`, REGISTER_RATE_LIMIT.max, REGISTER_RATE_LIMIT.windowMs);
    if (!rl.allowed) {
        return json(
            { error: 'Too many registration attempts. Please try again later.' },
            429,
            { 'Retry-After': String(rl.retryAfterSec) }
        );
    }

    const parsedBody = await readJsonBody(request);
    if (parsedBody.error) return json({ error: parsedBody.error }, 400);
    const { body } = parsedBody;

    const uCheck = validateUsername(body.username);
    if (uCheck.error) return json({ error: uCheck.error }, 400);

    const pCheck = validatePassword(body.password);
    if (pCheck.error) return json({ error: pCheck.error }, 400);

    const eCheck = validateEmail(body.email);
    if (eCheck.error) return json({ error: eCheck.error }, 400);

    const avatarFlag = sanitizeAvatarFlag(body.avatar_flag);

    const existing = await env.DB.prepare(
        'SELECT id FROM users WHERE username_lower = ?'
    ).bind(uCheck.usernameLower).first();
    if (existing) {
        return json({ error: 'Username is already taken.' }, 409);
    }

    const { saltHex, hashHex } = await hashPassword(pCheck.password);
    const userId = generateId();
    const token = generateSessionToken();
    const tokenHash = await sha256Hex(token);
    const now = Date.now();
    const expiresAt = now + SESSION_TTL_MS;

    try {
        await env.DB.batch([
            env.DB.prepare(
                `INSERT INTO users (id, username, username_lower, email, password_hash, password_salt, avatar_flag, bio, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, '', ?)`
            ).bind(userId, uCheck.username, uCheck.usernameLower, eCheck.email, hashHex, saltHex, avatarFlag, now),
            env.DB.prepare(
                'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
            ).bind(tokenHash, userId, now, expiresAt)
        ]);
    } catch (err) {
        if (String(err?.message || '').includes('UNIQUE')) {
            return json({ error: 'Username is already taken.' }, 409);
        }
        throw err;
    }

    return json({
        token,
        user: {
            id: userId,
            username: uCheck.username,
            email: eCheck.email,
            avatar_flag: avatarFlag,
            bio: '',
            created_at: now,
            followers_count: 0,
            following_count: 0
        }
    }, 201);
}

async function handleLogin(request, env, json) {
    const ipHash = await hashIp(getClientIp(request));
    const rl = await checkRateLimit(env, `auth_login:${ipHash}`, LOGIN_RATE_LIMIT.max, LOGIN_RATE_LIMIT.windowMs);
    if (!rl.allowed) {
        return json(
            { error: 'Too many login attempts. Please try again later.' },
            429,
            { 'Retry-After': String(rl.retryAfterSec) }
        );
    }

    const parsedBody = await readJsonBody(request);
    if (parsedBody.error) return json({ error: parsedBody.error }, 400);
    const { body } = parsedBody;

    const rawUsername = typeof body.username === 'string' ? body.username.trim() : '';
    const rawPassword = typeof body.password === 'string' ? body.password : '';
    if (!rawUsername || !rawPassword || rawUsername.length > 64 || rawPassword.length > 128) {
        return json({ error: 'Invalid username or password.' }, 401);
    }

    const userRow = await env.DB.prepare(
        `SELECT id, username, username_lower, email, password_hash, password_salt, avatar_flag, bio, created_at
         FROM users WHERE username_lower = ?`
    ).bind(rawUsername.toLowerCase()).first();

    if (!userRow || userRow.password_hash === 'OAUTH_ONLY' || userRow.password_salt === 'OAUTH_ONLY') {
        await dummyPasswordVerify(rawPassword);
        return json({ error: 'Invalid username or password.' }, 401);
    }

    const ok = await verifyPassword(rawPassword, userRow.password_salt, userRow.password_hash);
    if (!ok) {
        return json({ error: 'Invalid username or password.' }, 401);
    }

    const token = generateSessionToken();
    const tokenHash = await sha256Hex(token);
    const now = Date.now();
    const expiresAt = now + SESSION_TTL_MS;

    const stmts = [
        env.DB.prepare(
            'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
        ).bind(tokenHash, userRow.id, now, expiresAt)
    ];
    if (Math.random() < 0.1) {
        stmts.push(env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now));
    }
    await env.DB.batch(stmts);

    const [counts, oauthMeta] = await Promise.all([
        getFollowCounts(env, userRow.id),
        getUserOAuthMeta(env, userRow.id)
    ]);
    return json({
        token,
        user: formatSelfUser(userRow, counts, oauthMeta)
    });
}

async function handleLogout(request, env, json, allSessions = false) {
    const auth = await authenticateRequest(request, env);
    if (!auth) return json({ error: 'Unauthorized.' }, 401);

    if (allSessions) {
        await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(auth.user.id).run();
    } else {
        await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(auth.tokenHash).run();
    }
    return json({ ok: true });
}

async function handleGetMe(request, env, json) {
    const auth = await authenticateRequest(request, env);
    if (!auth) return json({ error: 'Unauthorized.' }, 401);

    const [counts, oauthMeta] = await Promise.all([
        getFollowCounts(env, auth.user.id),
        getUserOAuthMeta(env, auth.user.id)
    ]);
    return json({ user: formatSelfUser(auth.user, counts, oauthMeta) });
}

async function handleUpdateProfile(request, env, json) {
    const auth = await authenticateRequest(request, env);
    if (!auth) return json({ error: 'Unauthorized.' }, 401);

    const parsedBody = await readJsonBody(request);
    if (parsedBody.error) return json({ error: parsedBody.error }, 400);
    const { body } = parsedBody;

    let nextUsername = auth.user.username;
    let nextUsernameLower = auth.user.username_lower;
    let changingUsername = false;

    if (body.username !== undefined && typeof body.username === 'string' && body.username.trim() !== auth.user.username) {
        const uCheck = validateUsername(body.username);
        if (uCheck.error) return json({ error: uCheck.error }, 400);

        const oauthMeta = await getUserOAuthMeta(env, auth.user.id);
        if (oauthMeta.oauth_providers.length === 0) {
            return json({ error: 'Only OAuth accounts can customize their auto-generated username.' }, 403);
        }
        if (!oauthMeta.can_change_username) {
            return json({ error: 'Your username has already been customized once.' }, 409);
        }

        const clash = await env.DB.prepare(
            'SELECT id FROM users WHERE username_lower = ? AND id != ?'
        ).bind(uCheck.usernameLower, auth.user.id).first();
        if (clash) {
            return json({ error: 'Username is already taken.' }, 409);
        }

        nextUsername = uCheck.username;
        nextUsernameLower = uCheck.usernameLower;
        changingUsername = true;
    }

    let nextAvatarFlag = auth.user.avatar_flag;
    let nextBio = auth.user.bio;
    let nextEmail = auth.user.email;

    if (body.avatar_flag !== undefined) {
        if (typeof body.avatar_flag !== 'string' || !/^[a-zA-Z0-9_-]{1,32}$/.test(body.avatar_flag.trim())) {
            return json({ error: 'Invalid avatar_flag.' }, 400);
        }
        nextAvatarFlag = sanitizeAvatarFlag(body.avatar_flag);
    }

    if (body.bio !== undefined) {
        if (typeof body.bio !== 'string') {
            return json({ error: 'Bio must be a string.' }, 400);
        }
        nextBio = cleanMultilineText(body.bio, 240);
    }

    if (body.email !== undefined) {
        const eCheck = validateEmail(body.email);
        if (eCheck.error) return json({ error: eCheck.error }, 400);
        nextEmail = eCheck.email;
    }

    if (changingUsername) {
        try {
            await env.DB.batch([
                env.DB.prepare(
                    'UPDATE users SET username = ?, username_lower = ?, avatar_flag = ?, bio = ?, email = ? WHERE id = ?'
                ).bind(nextUsername, nextUsernameLower, nextAvatarFlag, nextBio, nextEmail, auth.user.id),
                env.DB.prepare(
                    'UPDATE user_oauth_accounts SET username_changed = 1 WHERE user_id = ?'
                ).bind(auth.user.id)
            ]);
        } catch (err) {
            if (String(err?.message || '').includes('UNIQUE')) {
                return json({ error: 'Username is already taken.' }, 409);
            }
            throw err;
        }
    } else {
        await env.DB.prepare(
            'UPDATE users SET avatar_flag = ?, bio = ?, email = ? WHERE id = ?'
        ).bind(nextAvatarFlag, nextBio, nextEmail, auth.user.id).run();
    }

    const [counts, oauthMeta] = await Promise.all([
        getFollowCounts(env, auth.user.id),
        getUserOAuthMeta(env, auth.user.id)
    ]);
    return json({
        user: formatSelfUser(
            {
                ...auth.user,
                username: nextUsername,
                username_lower: nextUsernameLower,
                avatar_flag: nextAvatarFlag,
                bio: nextBio,
                email: nextEmail
            },
            counts,
            oauthMeta
        )
    });
}

async function handleGetPublicProfile(request, env, json, rawUsername) {
    const usernameLower = cleanText(rawUsername, 32).toLowerCase();
    if (!usernameLower) return json({ error: 'User not found.' }, 404);

    const target = await env.DB.prepare(
        'SELECT id, username, avatar_flag, bio, created_at FROM users WHERE username_lower = ?'
    ).bind(usernameLower).first();
    if (!target) return json({ error: 'User not found.' }, 404);

    const auth = await authenticateRequest(request, env);
    const viewerId = auth?.user?.id || null;

    const [counts, stats, scenariosRes, historyRes, themesRes, followRow, likedSet] = await Promise.all([
        getFollowCounts(env, target.id),
        getPersonalSimStats(env, target.id, true),
        env.DB.prepare(
            `SELECT id, user_id, title, description, country_count, is_public, likes_count, clones_count, created_at, updated_at
             FROM cloud_scenarios
             WHERE user_id = ? AND is_public = 1
             ORDER BY created_at DESC
             LIMIT 50`
        ).bind(target.id).all(),
        env.DB.prepare(
            `SELECT id, user_id, title, winner_country, winner_flag, runner_up, third_place, last_place, country_count, is_public, likes_count, created_at
             FROM sim_history
             WHERE user_id = ? AND is_public = 1
             ORDER BY created_at DESC
             LIMIT 50`
        ).bind(target.id).all(),
        env.DB.prepare(
            `SELECT id, user_id, name, description, theme_json, is_public, likes_count, installs_count, created_at, updated_at
             FROM user_themes
             WHERE user_id = ? AND is_public = 1
             ORDER BY created_at DESC
             LIMIT 50`
        ).bind(target.id).all(),
        viewerId && viewerId !== target.id
            ? env.DB.prepare('SELECT 1 AS ok FROM follows WHERE follower_id = ? AND following_id = ?').bind(viewerId, target.id).first()
            : Promise.resolve(null),
        getUserLikedSet(env, viewerId, ['scenario', 'history', 'theme'])
    ]);

    return json({
        user: {
            id: target.id,
            username: target.username,
            avatar_flag: target.avatar_flag || 'eu',
            bio: target.bio || '',
            created_at: Number(target.created_at),
            followers_count: counts.followers_count,
            following_count: counts.following_count,
            is_following: Boolean(followRow),
            is_self: Boolean(viewerId && viewerId === target.id)
        },
        stats,
        public_scenarios: (scenariosRes.results || []).map(r => formatScenarioRow(r, false, likedSet)),
        public_history: (historyRes.results || []).map(r => formatHistoryRow(r, false, likedSet)),
        public_themes: (themesRes.results || []).map(r => formatThemeRow(r, likedSet))
    });
}

// =============================================================================
// Followers Handler
// =============================================================================

async function handleToggleFollow(request, env, json, rawUsername) {
    const auth = await authenticateRequest(request, env);
    if (!auth) return json({ error: 'Unauthorized.' }, 401);

    const usernameLower = cleanText(rawUsername, 32).toLowerCase();
    const target = await env.DB.prepare(
        'SELECT id, username FROM users WHERE username_lower = ?'
    ).bind(usernameLower).first();
    if (!target) return json({ error: 'User not found.' }, 404);

    if (target.id === auth.user.id) {
        return json({ error: 'You cannot follow yourself.' }, 400);
    }

    const delRes = await env.DB.prepare(
        'DELETE FROM follows WHERE follower_id = ? AND following_id = ?'
    ).bind(auth.user.id, target.id).run();

    let following;
    if (Number(delRes.meta?.changes || 0) > 0) {
        following = false;
    } else {
        await env.DB.prepare(
            'INSERT OR IGNORE INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)'
        ).bind(auth.user.id, target.id, Date.now()).run();
        following = true;
    }

    const countRow = await env.DB.prepare(
        'SELECT COUNT(*) AS cnt FROM follows WHERE following_id = ?'
    ).bind(target.id).first();

    return json({
        following,
        followers_count: Number(countRow?.cnt || 0)
    });
}

// =============================================================================
// Cloud Scenarios & Custom Countries Handlers
// =============================================================================

async function handleListMyScenarios(request, env, json) {
    const auth = await authenticateRequest(request, env);
    if (!auth) return json({ error: 'Unauthorized.' }, 401);

    const res = await env.DB.prepare(
        `SELECT id, user_id, title, description, scenario_json, country_count, is_public, likes_count, clones_count, created_at, updated_at
         FROM cloud_scenarios
         WHERE user_id = ?
         ORDER BY updated_at DESC`
    ).bind(auth.user.id).all();

    return json({
        scenarios: (res.results || []).map(r => formatScenarioRow(r, true))
    });
}

async function handleCreateScenario(request, env, json) {
    const auth = await authenticateRequest(request, env);
    if (!auth) return json({ error: 'Unauthorized.' }, 401);

    const parsedBody = await readJsonBody(request);
    if (parsedBody.error) return json({ error: parsedBody.error }, 400);
    const { body } = parsedBody;

    const title = cleanText(body.title, 100);
    if (!title) return json({ error: 'Scenario title is required.' }, 400);

    const description = cleanMultilineText(body.description || '', 400);
    const payloadCheck = parseAndValidateJsonPayload(body.scenario_json, MAX_SCENARIO_BYTES, 'scenario_json');
    if (payloadCheck.error) return json({ error: payloadCheck.error }, 400);

    const countRow = await env.DB.prepare(
        'SELECT COUNT(*) AS cnt FROM cloud_scenarios WHERE user_id = ?'
    ).bind(auth.user.id).first();
    if (Number(countRow?.cnt || 0) >= MAX_SCENARIOS_PER_USER) {
        return json({ error: `Cloud scenario limit reached (max ${MAX_SCENARIOS_PER_USER}).` }, 400);
    }

    const id = generateId();
    const now = Date.now();
    const countryCount = inferScenarioCountryCount(payloadCheck.parsed, body.country_count);
    const isPublic = parseBoolFlag(body.is_public, 0);

    await env.DB.prepare(
        `INSERT INTO cloud_scenarios (id, user_id, title, description, scenario_json, country_count, is_public, likes_count, clones_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`
    ).bind(id, auth.user.id, title, description, payloadCheck.serialized, countryCount, isPublic, now, now).run();

    return json({
        scenario: {
            id,
            user_id: auth.user.id,
            title,
            description,
            scenario_json: payloadCheck.parsed,
            country_count: countryCount,
            is_public: Boolean(isPublic),
            likes_count: 0,
            clones_count: 0,
            created_at: now,
            updated_at: now
        }
    }, 201);
}

async function handleUpdateScenario(request, env, json, id) {
    const auth = await authenticateRequest(request, env);
    if (!auth) return json({ error: 'Unauthorized.' }, 401);

    const existing = await env.DB.prepare(
        'SELECT * FROM cloud_scenarios WHERE id = ? AND user_id = ?'
    ).bind(id, auth.user.id).first();
    if (!existing) return json({ error: 'Scenario not found.' }, 404);

    const parsedBody = await readJsonBody(request);
    if (parsedBody.error) return json({ error: parsedBody.error }, 400);
    const { body } = parsedBody;

    let nextTitle = existing.title;
    if (body.title !== undefined) {
        nextTitle = cleanText(body.title, 100);
        if (!nextTitle) return json({ error: 'Scenario title cannot be empty.' }, 400);
    }

    const nextDescription = body.description !== undefined
        ? cleanMultilineText(body.description, 400)
        : (existing.description || '');

    let nextScenarioSerialized = existing.scenario_json;
    let nextScenarioParsed = safeJsonParse(existing.scenario_json, {});
    if (body.scenario_json !== undefined) {
        const payloadCheck = parseAndValidateJsonPayload(body.scenario_json, MAX_SCENARIO_BYTES, 'scenario_json');
        if (payloadCheck.error) return json({ error: payloadCheck.error }, 400);
        nextScenarioSerialized = payloadCheck.serialized;
        nextScenarioParsed = payloadCheck.parsed;
    }

    const nextCountryCount = body.country_count !== undefined || body.scenario_json !== undefined
        ? inferScenarioCountryCount(nextScenarioParsed, body.country_count)
        : Number(existing.country_count || 0);

    const nextIsPublic = body.is_public !== undefined
        ? parseBoolFlag(body.is_public, existing.is_public)
        : Number(existing.is_public || 0);

    const now = Date.now();
    await env.DB.prepare(
        `UPDATE cloud_scenarios
         SET title = ?, description = ?, scenario_json = ?, country_count = ?, is_public = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`
    ).bind(nextTitle, nextDescription, nextScenarioSerialized, nextCountryCount, nextIsPublic, now, id, auth.user.id).run();

    return json({
        scenario: {
            id: existing.id,
            user_id: existing.user_id,
            title: nextTitle,
            description: nextDescription,
            scenario_json: nextScenarioParsed,
            country_count: nextCountryCount,
            is_public: Boolean(nextIsPublic),
            likes_count: Number(existing.likes_count || 0),
            clones_count: Number(existing.clones_count || 0),
            created_at: Number(existing.created_at),
            updated_at: now
        }
    });
}

async function handleDeleteScenario(request, env, json, id) {
    const auth = await authenticateRequest(request, env);
    if (!auth) return json({ error: 'Unauthorized.' }, 401);

    const existing = await env.DB.prepare(
        'SELECT id FROM cloud_scenarios WHERE id = ? AND user_id = ?'
    ).bind(id, auth.user.id).first();
    if (!existing) return json({ error: 'Scenario not found.' }, 404);

    await env.DB.batch([
        env.DB.prepare('DELETE FROM cloud_scenarios WHERE id = ? AND user_id = ?').bind(id, auth.user.id),
        env.DB.prepare("DELETE FROM content_likes WHERE target_type = 'scenario' AND target_id = ?").bind(id)
    ]);

    return json({ ok: true, deleted: true });
}

async function handleGetCustomCountries(request, env, json) {
    const auth = await authenticateRequest(request, env);
    if (!auth) return json({ error: 'Unauthorized.' }, 401);

    const row = await env.DB.prepare(
        'SELECT countries_json, updated_at FROM cloud_custom_countries WHERE user_id = ?'
    ).bind(auth.user.id).first();

    if (!row) {
        return json({ countries: [], updated_at: null });
    }
    return json({
        countries: safeJsonParse(row.countries_json, []),
        updated_at: Number(row.updated_at)
    });
}

async function handlePutCustomCountries(request, env, json) {
    const auth = await authenticateRequest(request, env);
    if (!auth) return json({ error: 'Unauthorized.' }, 401);

    const parsedBody = await readJsonBody(request);
    if (parsedBody.error) return json({ error: parsedBody.error }, 400);
    const { body } = parsedBody;

    const rawCountries = body.countries !== undefined ? body.countries : body.countries_json;
    const check = parseAndValidateJsonPayload(rawCountries, MAX_CUSTOM_COUNTRIES_BYTES, 'countries_json');
    if (check.error) return json({ error: check.error }, 400);

    const now = Date.now();
    await env.DB.prepare(
        `INSERT INTO cloud_custom_countries (user_id, countries_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET countries_json = excluded.countries_json, updated_at = excluded.updated_at`
    ).bind(auth.user.id, check.serialized, now).run();

    return json({ ok: true, countries: check.parsed, updated_at: now });
}

// =============================================================================
// Simulation History & Personal Stats Handlers
// =============================================================================

async function handleListHistory(request, env, json) {
    const auth = await authenticateRequest(request, env);
    if (!auth) return json({ error: 'Unauthorized.' }, 401);

    const [historyRes, stats] = await Promise.all([
        env.DB.prepare(
            `SELECT id, user_id, title, winner_country, winner_flag, runner_up, third_place, last_place, country_count, results_json, is_public, likes_count, created_at
             FROM sim_history
             WHERE user_id = ?
             ORDER BY created_at DESC
             LIMIT 100`
        ).bind(auth.user.id).all(),
        getPersonalSimStats(env, auth.user.id)
    ]);

    return json({
        history: (historyRes.results || []).map(r => formatHistoryRow(r, true)),
        stats
    });
}

async function handleCreateHistory(request, env, json) {
    const auth = await authenticateRequest(request, env);
    if (!auth) return json({ error: 'Unauthorized.' }, 401);

    const parsedBody = await readJsonBody(request);
    if (parsedBody.error) return json({ error: parsedBody.error }, 400);
    const { body } = parsedBody;

    const title = cleanText(body.title, 120);
    const winnerCountry = cleanText(body.winner_country, 60);
    if (!title) return json({ error: 'Simulation title is required.' }, 400);
    if (!winnerCountry) return json({ error: 'winner_country is required.' }, 400);

    const countryCount = parseInt(body.country_count, 10);
    if (!Number.isFinite(countryCount) || countryCount < 1 || countryCount > 300) {
        return json({ error: 'country_count must be an integer between 1 and 300.' }, 400);
    }

    const resultsCheck = parseAndValidateJsonPayload(body.results_json, MAX_RESULTS_BYTES, 'results_json');
    if (resultsCheck.error) return json({ error: resultsCheck.error }, 400);

    const winnerFlag = body.winner_flag ? sanitizeAvatarFlag(body.winner_flag) : null;
    const runnerUp = body.runner_up ? cleanText(body.runner_up, 60) : null;
    const thirdPlace = body.third_place ? cleanText(body.third_place, 60) : null;
    const lastPlace = body.last_place ? cleanText(body.last_place, 60) : null;
    const isPublic = parseBoolFlag(body.is_public, 0);

    const id = generateId();
    const now = Date.now();

    await env.DB.prepare(
        `INSERT INTO sim_history (id, user_id, title, winner_country, winner_flag, runner_up, third_place, last_place, country_count, results_json, is_public, likes_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
    ).bind(
        id, auth.user.id, title, winnerCountry, winnerFlag,
        runnerUp, thirdPlace, lastPlace, countryCount,
        resultsCheck.serialized, isPublic, now
    ).run();

    return json({
        entry: {
            id,
            user_id: auth.user.id,
            title,
            winner_country: winnerCountry,
            winner_flag: winnerFlag,
            runner_up: runnerUp,
            third_place: thirdPlace,
            last_place: lastPlace,
            country_count: countryCount,
            results_json: resultsCheck.parsed,
            is_public: Boolean(isPublic),
            likes_count: 0,
            created_at: now
        }
    }, 201);
}

async function handlePatchHistory(request, env, json, id) {
    const auth = await authenticateRequest(request, env);
    if (!auth) return json({ error: 'Unauthorized.' }, 401);

    const existing = await env.DB.prepare(
        'SELECT * FROM sim_history WHERE id = ? AND user_id = ?'
    ).bind(id, auth.user.id).first();
    if (!existing) return json({ error: 'History entry not found.' }, 404);

    const parsedBody = await readJsonBody(request);
    if (parsedBody.error) return json({ error: parsedBody.error }, 400);
    const { body } = parsedBody;

    let nextTitle = existing.title;
    if (body.title !== undefined) {
        nextTitle = cleanText(body.title, 120);
        if (!nextTitle) return json({ error: 'Title cannot be empty.' }, 400);
    }

    const nextIsPublic = body.is_public !== undefined
        ? parseBoolFlag(body.is_public, existing.is_public)
        : Number(existing.is_public || 0);

    await env.DB.prepare(
        'UPDATE sim_history SET title = ?, is_public = ? WHERE id = ? AND user_id = ?'
    ).bind(nextTitle, nextIsPublic, id, auth.user.id).run();

    return json({
        entry: formatHistoryRow({ ...existing, title: nextTitle, is_public: nextIsPublic }, true)
    });
}

async function handleDeleteHistory(request, env, json, id) {
    const auth = await authenticateRequest(request, env);
    if (!auth) return json({ error: 'Unauthorized.' }, 401);

    const existing = await env.DB.prepare(
        'SELECT id FROM sim_history WHERE id = ? AND user_id = ?'
    ).bind(id, auth.user.id).first();
    if (!existing) return json({ error: 'History entry not found.' }, 404);

    await env.DB.batch([
        env.DB.prepare('DELETE FROM sim_history WHERE id = ? AND user_id = ?').bind(id, auth.user.id),
        env.DB.prepare("DELETE FROM content_likes WHERE target_type = 'history' AND target_id = ?").bind(id)
    ]);

    return json({ ok: true, deleted: true });
}

// =============================================================================
// Fan Contest Account Link Handlers
// =============================================================================

async function handleListMyFanContests(request, env, json) {
    const auth = await authenticateRequest(request, env);
    if (!auth) return json({ error: 'Unauthorized.' }, 401);

    const now = Date.now();
    const byCode = new Map();

    const upsertItem = (item) => {
        const code = String(item.contest_code || '').toUpperCase();
        if (!code) return;
        const prev = byCode.get(code);
        if (!prev) {
            byCode.set(code, { ...item, contest_code: code });
            return;
        }
        // Host role takes precedence over participant/voter/spectator
        const nextRole = prev.role === 'host' || item.role === 'host' ? 'host' : (prev.role || item.role);
        byCode.set(code, {
            contest_code: code,
            role: nextRole,
            contest_name: item.contest_name || prev.contest_name || '',
            linked_at: Math.max(Number(prev.linked_at || 0), Number(item.linked_at || 0)),
            status: item.status || prev.status || null,
            expires_at: item.expires_at || prev.expires_at || null,
            is_active: Boolean(item.is_active || prev.is_active),
            host_username: item.host_username || prev.host_username || null,
            host_avatar_flag: item.host_avatar_flag || prev.host_avatar_flag || null,
            entry_count: Math.max(Number(prev.entry_count || 0), Number(item.entry_count || 0))
        });
    };

    // 1. Linked rows from user_fan_contests (joined with live fan_contests & host user)
    try {
        const res = await env.DB.prepare(
            `SELECT ufc.contest_code, ufc.role, ufc.contest_name, ufc.linked_at,
                    fc.title AS live_title, fc.status AS live_status, fc.expires_at AS live_expires_at,
                    hu.username AS host_username, hu.avatar_flag AS host_avatar_flag,
                    (SELECT COUNT(*) FROM fan_entries fe WHERE fe.contest_code = ufc.contest_code AND fe.approved = 1) AS entry_count
             FROM user_fan_contests ufc
             LEFT JOIN fan_contests fc ON fc.code = ufc.contest_code
             LEFT JOIN users hu ON hu.id = fc.host_user_id
             WHERE ufc.user_id = ?
             ORDER BY ufc.linked_at DESC
             LIMIT 100`
        ).bind(auth.user.id).all();
        for (const r of res.results || []) {
            upsertItem({
                contest_code: r.contest_code,
                role: r.role,
                contest_name: r.live_title || r.contest_name || '',
                linked_at: Number(r.linked_at),
                status: r.live_status || null,
                expires_at: r.live_expires_at ? Number(r.live_expires_at) : null,
                is_active: Boolean(r.live_expires_at && Number(r.live_expires_at) > now),
                host_username: r.host_username || null,
                host_avatar_flag: r.host_avatar_flag || null,
                entry_count: Number(r.entry_count || 0)
            });
        }
    } catch {
        // Fallback if host_user_id column or fan_contests table is not initialized yet
        try {
            const res = await env.DB.prepare(
                `SELECT contest_code, role, contest_name, linked_at
                 FROM user_fan_contests
                 WHERE user_id = ?
                 ORDER BY linked_at DESC
                 LIMIT 100`
            ).bind(auth.user.id).all();
            for (const r of res.results || []) {
                upsertItem({
                    contest_code: r.contest_code,
                    role: r.role,
                    contest_name: r.contest_name || '',
                    linked_at: Number(r.linked_at),
                    status: null,
                    expires_at: null,
                    is_active: false
                });
            }
        } catch {
            // Ignore
        }
    }

    // 2. Direct hosted contests via fan_contests.host_user_id
    try {
        const hostedRes = await env.DB.prepare(
            `SELECT fc.code, fc.title, fc.status, fc.created_at, fc.expires_at,
                    hu.username AS host_username, hu.avatar_flag AS host_avatar_flag,
                    (SELECT COUNT(*) FROM fan_entries fe WHERE fe.contest_code = fc.code AND fe.approved = 1) AS entry_count
             FROM fan_contests fc
             LEFT JOIN users hu ON hu.id = fc.host_user_id
             WHERE fc.host_user_id = ?
             ORDER BY fc.created_at DESC
             LIMIT 100`
        ).bind(auth.user.id).all();
        for (const r of hostedRes.results || []) {
            upsertItem({
                contest_code: r.code,
                role: 'host',
                contest_name: r.title || '',
                linked_at: Number(r.created_at),
                status: r.status || null,
                expires_at: r.expires_at ? Number(r.expires_at) : null,
                is_active: Boolean(r.expires_at && Number(r.expires_at) > now),
                host_username: r.host_username || auth.user.username,
                host_avatar_flag: r.host_avatar_flag || auth.user.avatar_flag || 'eu',
                entry_count: Number(r.entry_count || 0)
            });
        }
    } catch {
        // Column host_user_id may not exist yet on unmigrated DB
    }

    // 3. Direct participated contests via fan_entries.user_id
    try {
        const joinedRes = await env.DB.prepare(
            `SELECT fe.contest_code, fe.created_at,
                    fc.title, fc.status, fc.expires_at,
                    hu.username AS host_username, hu.avatar_flag AS host_avatar_flag,
                    (SELECT COUNT(*) FROM fan_entries fe2 WHERE fe2.contest_code = fe.contest_code AND fe2.approved = 1) AS entry_count
             FROM fan_entries fe
             JOIN fan_contests fc ON fc.code = fe.contest_code
             LEFT JOIN users hu ON hu.id = fc.host_user_id
             WHERE fe.user_id = ?
             ORDER BY fe.created_at DESC
             LIMIT 100`
        ).bind(auth.user.id).all();
        for (const r of joinedRes.results || []) {
            upsertItem({
                contest_code: r.contest_code,
                role: 'participant',
                contest_name: r.title || '',
                linked_at: Number(r.created_at),
                status: r.status || null,
                expires_at: r.expires_at ? Number(r.expires_at) : null,
                is_active: Boolean(r.expires_at && Number(r.expires_at) > now),
                host_username: r.host_username || null,
                host_avatar_flag: r.host_avatar_flag || null,
                entry_count: Number(r.entry_count || 0)
            });
        }
    } catch {
        // Column user_id may not exist yet on unmigrated DB
    }

    const contests = Array.from(byCode.values())
        .sort((a, b) => Number(b.linked_at || 0) - Number(a.linked_at || 0))
        .slice(0, 100);

    return json({ contests });
}

async function handleLinkFanContest(request, env, json) {
    const auth = await authenticateRequest(request, env);
    if (!auth) return json({ error: 'Unauthorized.' }, 401);

    const parsedBody = await readJsonBody(request);
    if (parsedBody.error) return json({ error: parsedBody.error }, 400);
    const { body } = parsedBody;

    const contestCode = cleanText(body.contest_code, 12).toUpperCase();
    if (!/^[A-Z0-9]{4,12}$/.test(contestCode)) {
        return json({ error: 'Invalid contest_code.' }, 400);
    }

    const allowedRoles = new Set(['host', 'participant', 'voter', 'spectator']);
    const role = typeof body.role === 'string' && allowedRoles.has(body.role.trim().toLowerCase())
        ? body.role.trim().toLowerCase()
        : 'participant';
    const contestName = cleanText(body.contest_name || '', 100);
    const now = Date.now();

    await env.DB.prepare(
        `INSERT INTO user_fan_contests (user_id, contest_code, role, contest_name, linked_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, contest_code) DO UPDATE SET
            role = CASE WHEN user_fan_contests.role = 'host' THEN 'host' ELSE excluded.role END,
            contest_name = CASE WHEN excluded.contest_name != '' THEN excluded.contest_name ELSE user_fan_contests.contest_name END,
            linked_at = excluded.linked_at`
    ).bind(auth.user.id, contestCode, role, contestName, now).run();

    return json({
        ok: true,
        link: {
            contest_code: contestCode,
            role,
            contest_name: contestName,
            linked_at: now
        }
    }, 201);
}

// =============================================================================
// Community Hub & Likes Handlers (NO open comments)
// =============================================================================

async function handleCommunityFeed(request, env, url, json) {
    const tabParam = (url.searchParams.get('tab') || 'trending').toLowerCase();
    const typeParam = (url.searchParams.get('type') || 'all').toLowerCase();
    const tab = ['trending', 'following', 'newest'].includes(tabParam) ? tabParam : 'trending';
    const type = ['all', 'scenario', 'history'].includes(typeParam) ? typeParam : 'all';

    const rawLimit = parseInt(url.searchParams.get('limit') || '24', 10);
    const rawOffset = parseInt(url.searchParams.get('offset') || '0', 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(1, rawLimit)) : 24;
    const offset = Number.isFinite(rawOffset) ? Math.max(0, rawOffset) : 0;

    const auth = await authenticateRequest(request, env);
    if (tab === 'following' && !auth) {
        return json({ error: 'Sign in to view your following feed.' }, 401);
    }

    const now = Date.now();
    const fetchLimit = limit + 1;
    const followFilterScenario = tab === 'following'
        ? ' AND s.user_id IN (SELECT following_id FROM follows WHERE follower_id = ?)'
        : '';
    const followFilterHistory = tab === 'following'
        ? ' AND h.user_id IN (SELECT following_id FROM follows WHERE follower_id = ?)'
        : '';

    const orderBy = tab === 'trending'
        ? 'ORDER BY trend_score DESC, created_at DESC'
        : 'ORDER BY created_at DESC';

    const scenarioSelect = `
        SELECT
            'scenario' AS item_type,
            s.id AS id,
            s.user_id AS user_id,
            s.title AS title,
            s.description AS description,
            s.country_count AS country_count,
            s.likes_count AS likes_count,
            s.clones_count AS clones_count,
            NULL AS winner_country,
            NULL AS winner_flag,
            NULL AS runner_up,
            NULL AS third_place,
            NULL AS last_place,
            s.created_at AS created_at,
            s.updated_at AS updated_at,
            u.username AS author_username,
            u.avatar_flag AS author_flag,
            ((s.likes_count * 3.0 + s.clones_count * 2.0 + 1.0) / (MAX(0.0, (? - s.created_at) / 3600000.0) + 12.0)) AS trend_score
        FROM cloud_scenarios s
        JOIN users u ON u.id = s.user_id
        WHERE s.is_public = 1${followFilterScenario}
    `;

    const historySelect = `
        SELECT
            'history' AS item_type,
            h.id AS id,
            h.user_id AS user_id,
            h.title AS title,
            '' AS description,
            h.country_count AS country_count,
            h.likes_count AS likes_count,
            0 AS clones_count,
            h.winner_country AS winner_country,
            h.winner_flag AS winner_flag,
            h.runner_up AS runner_up,
            h.third_place AS third_place,
            h.last_place AS last_place,
            h.created_at AS created_at,
            h.created_at AS updated_at,
            u.username AS author_username,
            u.avatar_flag AS author_flag,
            ((h.likes_count * 3.0 + 1.0) / (MAX(0.0, (? - h.created_at) / 3600000.0) + 12.0)) AS trend_score
        FROM sim_history h
        JOIN users u ON u.id = h.user_id
        WHERE h.is_public = 1${followFilterHistory}
    `;

    let sql;
    const binds = [];
    if (type === 'scenario') {
        sql = `SELECT * FROM (${scenarioSelect}) ${orderBy} LIMIT ? OFFSET ?`;
        binds.push(now);
        if (tab === 'following') binds.push(auth.user.id);
        binds.push(fetchLimit, offset);
    } else if (type === 'history') {
        sql = `SELECT * FROM (${historySelect}) ${orderBy} LIMIT ? OFFSET ?`;
        binds.push(now);
        if (tab === 'following') binds.push(auth.user.id);
        binds.push(fetchLimit, offset);
    } else {
        sql = `SELECT * FROM (${scenarioSelect} UNION ALL ${historySelect}) ${orderBy} LIMIT ? OFFSET ?`;
        binds.push(now);
        if (tab === 'following') binds.push(auth.user.id);
        binds.push(now);
        if (tab === 'following') binds.push(auth.user.id);
        binds.push(fetchLimit, offset);
    }

    const [feedRes, likedSet] = await Promise.all([
        env.DB.prepare(sql).bind(...binds).all(),
        getUserLikedSet(env, auth?.user?.id || null, ['scenario', 'history'])
    ]);

    const rawRows = feedRes.results || [];
    const hasMore = rawRows.length > limit;
    const slice = hasMore ? rawRows.slice(0, limit) : rawRows;

    const items = slice.map(r => {
        const base = {
            item_type: r.item_type,
            id: r.id,
            title: r.title,
            country_count: Number(r.country_count || 0),
            likes_count: Number(r.likes_count || 0),
            liked_by_me: likedSet.has(`${r.item_type}:${r.id}`),
            created_at: Number(r.created_at),
            author: {
                username: r.author_username,
                avatar_flag: r.author_flag || 'eu'
            }
        };
        if (r.item_type === 'scenario') {
            base.description = r.description || '';
            base.clones_count = Number(r.clones_count || 0);
            base.updated_at = Number(r.updated_at);
        } else {
            base.winner_country = r.winner_country;
            base.winner_flag = r.winner_flag || null;
            base.runner_up = r.runner_up || null;
            base.third_place = r.third_place || null;
            base.last_place = r.last_place || null;
        }
        return base;
    });

    return json({ items, tab, type, limit, offset, has_more: hasMore });
}

async function handleCommunityLeaderboard(env, url, json) {
    const sortParam = (url.searchParams.get('sort') || 'composite').toLowerCase();
    const sort = ['composite', 'likes', 'followers', 'clones'].includes(sortParam) ? sortParam : 'composite';

    const orderMap = {
        composite: 'composite_score DESC, total_likes DESC, followers_count DESC, u.created_at ASC',
        likes: 'total_likes DESC, total_uses DESC, followers_count DESC, u.created_at ASC',
        followers: 'followers_count DESC, total_likes DESC, total_uses DESC, u.created_at ASC',
        clones: 'total_uses DESC, total_likes DESC, followers_count DESC, u.created_at ASC'
    };

    const sql = `
        SELECT
            u.username,
            u.avatar_flag,
            COALESCE(sc.pub_scenarios, 0) AS public_scenarios,
            COALESCE(hi.pub_history, 0) AS public_history,
            COALESCE(th.pub_themes, 0) AS public_themes,
            (COALESCE(sc.pub_scenarios, 0) + COALESCE(hi.pub_history, 0) + COALESCE(th.pub_themes, 0)) AS public_items,
            (COALESCE(sc.scen_likes, 0) + COALESCE(hi.hist_likes, 0) + COALESCE(th.theme_likes, 0)) AS total_likes,
            (COALESCE(sc.scen_clones, 0) + COALESCE(th.theme_installs, 0)) AS total_uses,
            COALESCE(fl.followers_count, 0) AS followers_count,
            (
                (COALESCE(sc.scen_likes, 0) + COALESCE(hi.hist_likes, 0) + COALESCE(th.theme_likes, 0)) * 3 +
                (COALESCE(sc.scen_clones, 0) + COALESCE(th.theme_installs, 0)) * 2 +
                COALESCE(fl.followers_count, 0) * 4 +
                (COALESCE(sc.pub_scenarios, 0) + COALESCE(hi.pub_history, 0) + COALESCE(th.pub_themes, 0))
            ) AS composite_score
        FROM users u
        LEFT JOIN (
            SELECT user_id,
                   COUNT(*) AS pub_scenarios,
                   COALESCE(SUM(likes_count), 0) AS scen_likes,
                   COALESCE(SUM(clones_count), 0) AS scen_clones
            FROM cloud_scenarios
            WHERE is_public = 1
            GROUP BY user_id
        ) sc ON sc.user_id = u.id
        LEFT JOIN (
            SELECT user_id,
                   COUNT(*) AS pub_history,
                   COALESCE(SUM(likes_count), 0) AS hist_likes
            FROM sim_history
            WHERE is_public = 1
            GROUP BY user_id
        ) hi ON hi.user_id = u.id
        LEFT JOIN (
            SELECT user_id,
                   COUNT(*) AS pub_themes,
                   COALESCE(SUM(likes_count), 0) AS theme_likes,
                   COALESCE(SUM(installs_count), 0) AS theme_installs
            FROM user_themes
            WHERE is_public = 1
            GROUP BY user_id
        ) th ON th.user_id = u.id
        LEFT JOIN (
            SELECT following_id AS user_id, COUNT(*) AS followers_count
            FROM follows
            GROUP BY following_id
        ) fl ON fl.user_id = u.id
        WHERE (COALESCE(sc.pub_scenarios, 0) + COALESCE(hi.pub_history, 0) + COALESCE(th.pub_themes, 0) + COALESCE(fl.followers_count, 0)) > 0
        ORDER BY ${orderMap[sort]}
        LIMIT 25
    `;

    const res = await env.DB.prepare(sql).all();
    const creators = (res.results || []).map((r, idx) => ({
        rank: idx + 1,
        username: r.username,
        avatar_flag: r.avatar_flag || 'eu',
        total_likes: Number(r.total_likes || 0),
        total_uses: Number(r.total_uses || 0),
        followers_count: Number(r.followers_count || 0),
        public_items: Number(r.public_items || 0),
        public_scenarios: Number(r.public_scenarios || 0),
        public_history: Number(r.public_history || 0),
        public_themes: Number(r.public_themes || 0),
        score: Number(r.composite_score || 0)
    }));

    return json({ creators, sort });
}

async function handleGetCommunityScenario(request, env, json, id) {
    const auth = await authenticateRequest(request, env);
    const row = await env.DB.prepare(
        `SELECT s.id, s.user_id, s.title, s.description, s.scenario_json, s.country_count, s.is_public,
                s.likes_count, s.clones_count, s.created_at, s.updated_at,
                u.username AS author_username, u.avatar_flag AS author_flag
         FROM cloud_scenarios s
         JOIN users u ON u.id = s.user_id
         WHERE s.id = ?`
    ).bind(id).first();

    if (!row) return json({ error: 'Scenario not found.' }, 404);
    const isOwner = Boolean(auth && auth.user.id === row.user_id);
    if (!row.is_public && !isOwner) {
        return json({ error: 'Scenario not found.' }, 404);
    }

    const likedSet = await getUserLikedSet(env, auth?.user?.id || null, ['scenario']);
    return json({ scenario: formatScenarioRow(row, true, likedSet) });
}

async function handleGetCommunityHistory(request, env, json, id) {
    const auth = await authenticateRequest(request, env);
    const row = await env.DB.prepare(
        `SELECT h.id, h.user_id, h.title, h.winner_country, h.winner_flag, h.runner_up, h.third_place,
                h.last_place, h.country_count, h.results_json, h.is_public, h.likes_count, h.created_at,
                u.username AS author_username, u.avatar_flag AS author_flag
         FROM sim_history h
         JOIN users u ON u.id = h.user_id
         WHERE h.id = ?`
    ).bind(id).first();

    if (!row) return json({ error: 'Simulation not found.' }, 404);
    const isOwner = Boolean(auth && auth.user.id === row.user_id);
    if (!row.is_public && !isOwner) {
        return json({ error: 'Simulation not found.' }, 404);
    }

    const likedSet = await getUserLikedSet(env, auth?.user?.id || null, ['history']);
    return json({ entry: formatHistoryRow(row, true, likedSet) });
}

async function handleCloneCommunityScenario(request, env, json, id) {
    const auth = await authenticateRequest(request, env);
    const row = await env.DB.prepare(
        'SELECT id, user_id, title, description, scenario_json, country_count, is_public, clones_count FROM cloud_scenarios WHERE id = ?'
    ).bind(id).first();

    if (!row) return json({ error: 'Scenario not found.' }, 404);
    const isOwner = Boolean(auth && auth.user.id === row.user_id);
    if (!row.is_public && !isOwner) {
        return json({ error: 'Scenario not found.' }, 404);
    }

    await env.DB.prepare(
        'UPDATE cloud_scenarios SET clones_count = clones_count + 1 WHERE id = ?'
    ).bind(id).run();

    return json({
        id: row.id,
        title: row.title,
        description: row.description || '',
        country_count: Number(row.country_count || 0),
        clones_count: Number(row.clones_count || 0) + 1,
        scenario_json: safeJsonParse(row.scenario_json, {})
    });
}

async function handleToggleLike(request, env, json) {
    const auth = await authenticateRequest(request, env);
    if (!auth) return json({ error: 'Unauthorized.' }, 401);

    const parsedBody = await readJsonBody(request);
    if (parsedBody.error) return json({ error: parsedBody.error }, 400);
    const { body } = parsedBody;

    const targetType = typeof body.target_type === 'string' ? body.target_type.trim().toLowerCase() : '';
    const targetId = cleanText(body.target_id, 80);

    const tableName = LIKE_TARGET_TABLES[targetType];
    if (!tableName) {
        return json({ error: 'target_type must be "scenario", "history", or "theme".' }, 400);
    }
    if (!targetId) {
        return json({ error: 'target_id is required.' }, 400);
    }

    const target = await env.DB.prepare(
        `SELECT id, user_id, is_public FROM ${tableName} WHERE id = ?`
    ).bind(targetId).first();
    if (!target || (!target.is_public && target.user_id !== auth.user.id)) {
        return json({ error: 'Target content not found.' }, 404);
    }

    const delRes = await env.DB.prepare(
        'DELETE FROM content_likes WHERE user_id = ? AND target_type = ? AND target_id = ?'
    ).bind(auth.user.id, targetType, targetId).run();

    let liked;
    if (Number(delRes.meta?.changes || 0) > 0) {
        liked = false;
    } else {
        await env.DB.prepare(
            'INSERT OR IGNORE INTO content_likes (user_id, target_type, target_id, created_at) VALUES (?, ?, ?, ?)'
        ).bind(auth.user.id, targetType, targetId, Date.now()).run();
        liked = true;
    }

    const [, countRes] = await env.DB.batch([
        env.DB.prepare(
            `UPDATE ${tableName}
             SET likes_count = (SELECT COUNT(*) FROM content_likes WHERE target_type = ? AND target_id = ?)
             WHERE id = ?`
        ).bind(targetType, targetId, targetId),
        env.DB.prepare(
            'SELECT COUNT(*) AS cnt FROM content_likes WHERE target_type = ? AND target_id = ?'
        ).bind(targetType, targetId)
    ]);

    return json({
        liked,
        likes_count: Number(countRes.results?.[0]?.cnt || 0),
        target_type: targetType,
        target_id: targetId
    });
}

// =============================================================================
// Themes Gallery & CRUD Handlers
// =============================================================================

async function handleListMyThemes(request, env, json) {
    const auth = await authenticateRequest(request, env);
    if (!auth) return json({ error: 'Unauthorized.' }, 401);

    const res = await env.DB.prepare(
        `SELECT id, user_id, name, description, theme_json, is_public, likes_count, installs_count, created_at, updated_at
         FROM user_themes
         WHERE user_id = ?
         ORDER BY updated_at DESC`
    ).bind(auth.user.id).all();

    return json({
        themes: (res.results || []).map(r => formatThemeRow(r))
    });
}

async function handleCreateTheme(request, env, json) {
    const auth = await authenticateRequest(request, env);
    if (!auth) return json({ error: 'Unauthorized.' }, 401);

    const parsedBody = await readJsonBody(request);
    if (parsedBody.error) return json({ error: parsedBody.error }, 400);
    const { body } = parsedBody;

    const name = cleanText(body.name, 60);
    if (!name) return json({ error: 'Theme name is required.' }, 400);

    const description = cleanMultilineText(body.description || '', 240);
    const themeCheck = sanitizeThemeJson(body.theme_json);
    if (themeCheck.error) return json({ error: themeCheck.error }, 400);

    const countRow = await env.DB.prepare(
        'SELECT COUNT(*) AS cnt FROM user_themes WHERE user_id = ?'
    ).bind(auth.user.id).first();
    if (Number(countRow?.cnt || 0) >= MAX_THEMES_PER_USER) {
        return json({ error: `Custom theme limit reached (max ${MAX_THEMES_PER_USER}).` }, 400);
    }

    const id = generateId();
    const now = Date.now();
    const isPublic = parseBoolFlag(body.is_public, 0);

    await env.DB.prepare(
        `INSERT INTO user_themes (id, user_id, name, description, theme_json, is_public, likes_count, installs_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`
    ).bind(id, auth.user.id, name, description, themeCheck.serialized, isPublic, now, now).run();

    return json({
        theme: {
            id,
            user_id: auth.user.id,
            name,
            description,
            theme_json: themeCheck.sanitized,
            is_public: Boolean(isPublic),
            likes_count: 0,
            installs_count: 0,
            created_at: now,
            updated_at: now
        }
    }, 201);
}

async function handleUpdateTheme(request, env, json, id) {
    const auth = await authenticateRequest(request, env);
    if (!auth) return json({ error: 'Unauthorized.' }, 401);

    const existing = await env.DB.prepare(
        'SELECT * FROM user_themes WHERE id = ? AND user_id = ?'
    ).bind(id, auth.user.id).first();
    if (!existing) return json({ error: 'Theme not found.' }, 404);

    const parsedBody = await readJsonBody(request);
    if (parsedBody.error) return json({ error: parsedBody.error }, 400);
    const { body } = parsedBody;

    let nextName = existing.name;
    if (body.name !== undefined) {
        nextName = cleanText(body.name, 60);
        if (!nextName) return json({ error: 'Theme name cannot be empty.' }, 400);
    }

    const nextDescription = body.description !== undefined
        ? cleanMultilineText(body.description, 240)
        : (existing.description || '');

    let nextThemeSerialized = existing.theme_json;
    let nextThemeSanitized = safeJsonParse(existing.theme_json, {});
    if (body.theme_json !== undefined) {
        const themeCheck = sanitizeThemeJson(body.theme_json);
        if (themeCheck.error) return json({ error: themeCheck.error }, 400);
        nextThemeSerialized = themeCheck.serialized;
        nextThemeSanitized = themeCheck.sanitized;
    }

    const nextIsPublic = body.is_public !== undefined
        ? parseBoolFlag(body.is_public, existing.is_public)
        : Number(existing.is_public || 0);

    const now = Date.now();
    await env.DB.prepare(
        `UPDATE user_themes
         SET name = ?, description = ?, theme_json = ?, is_public = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`
    ).bind(nextName, nextDescription, nextThemeSerialized, nextIsPublic, now, id, auth.user.id).run();

    return json({
        theme: {
            id: existing.id,
            user_id: existing.user_id,
            name: nextName,
            description: nextDescription,
            theme_json: nextThemeSanitized,
            is_public: Boolean(nextIsPublic),
            likes_count: Number(existing.likes_count || 0),
            installs_count: Number(existing.installs_count || 0),
            created_at: Number(existing.created_at),
            updated_at: now
        }
    });
}

async function handleDeleteTheme(request, env, json, id) {
    const auth = await authenticateRequest(request, env);
    if (!auth) return json({ error: 'Unauthorized.' }, 401);

    const existing = await env.DB.prepare(
        'SELECT id FROM user_themes WHERE id = ? AND user_id = ?'
    ).bind(id, auth.user.id).first();
    if (!existing) return json({ error: 'Theme not found.' }, 404);

    await env.DB.batch([
        env.DB.prepare('DELETE FROM user_themes WHERE id = ? AND user_id = ?').bind(id, auth.user.id),
        env.DB.prepare("DELETE FROM content_likes WHERE target_type = 'theme' AND target_id = ?").bind(id)
    ]);

    return json({ ok: true, deleted: true });
}

async function handleCommunityThemes(request, env, url, json) {
    const sortParam = (url.searchParams.get('sort') || 'popular').toLowerCase();
    const sort = ['popular', 'newest', 'following'].includes(sortParam) ? sortParam : 'popular';

    const rawLimit = parseInt(url.searchParams.get('limit') || '24', 10);
    const rawOffset = parseInt(url.searchParams.get('offset') || '0', 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(1, rawLimit)) : 24;
    const offset = Number.isFinite(rawOffset) ? Math.max(0, rawOffset) : 0;

    const auth = await authenticateRequest(request, env);
    if (sort === 'following' && !auth) {
        return json({ error: 'Sign in to view themes from creators you follow.' }, 401);
    }

    const fetchLimit = limit + 1;
    let whereExtra = '';
    const binds = [];
    if (sort === 'following') {
        whereExtra = ' AND t.user_id IN (SELECT following_id FROM follows WHERE follower_id = ?)';
        binds.push(auth.user.id);
    }

    const orderBy = sort === 'popular'
        ? 'ORDER BY (t.likes_count * 2 + t.installs_count) DESC, t.created_at DESC'
        : 'ORDER BY t.created_at DESC';

    binds.push(fetchLimit, offset);

    const [res, likedSet] = await Promise.all([
        env.DB.prepare(
            `SELECT t.id, t.user_id, t.name, t.description, t.theme_json, t.is_public,
                    t.likes_count, t.installs_count, t.created_at, t.updated_at,
                    u.username AS author_username, u.avatar_flag AS author_flag
             FROM user_themes t
             JOIN users u ON u.id = t.user_id
             WHERE t.is_public = 1${whereExtra}
             ${orderBy}
             LIMIT ? OFFSET ?`
        ).bind(...binds).all(),
        getUserLikedSet(env, auth?.user?.id || null, ['theme'])
    ]);

    const rows = res.results || [];
    const hasMore = rows.length > limit;
    const slice = hasMore ? rows.slice(0, limit) : rows;

    return json({
        themes: slice.map(r => formatThemeRow(r, likedSet)),
        sort,
        limit,
        offset,
        has_more: hasMore
    });
}

async function handleInstallTheme(request, env, json, id) {
    const auth = await authenticateRequest(request, env);
    const row = await env.DB.prepare(
        'SELECT id, user_id, name, description, theme_json, is_public, installs_count FROM user_themes WHERE id = ?'
    ).bind(id).first();

    if (!row) return json({ error: 'Theme not found.' }, 404);
    const isOwner = Boolean(auth && auth.user.id === row.user_id);
    if (!row.is_public && !isOwner) {
        return json({ error: 'Theme not found.' }, 404);
    }

    // Re-validate theme_json on install as defense-in-depth
    const themeCheck = sanitizeThemeJson(row.theme_json);
    if (themeCheck.error) {
        return json({ error: 'Stored theme failed security validation.' }, 422);
    }

    await env.DB.prepare(
        'UPDATE user_themes SET installs_count = installs_count + 1 WHERE id = ?'
    ).bind(id).run();

    return json({
        id: row.id,
        name: row.name,
        description: row.description || '',
        installs_count: Number(row.installs_count || 0) + 1,
        theme_json: themeCheck.sanitized
    });
}

// =============================================================================
// Main `/api/*` Router
// =============================================================================

export async function handleApiRequest(request, env, ctx, url, path, corsHeaders) {
    const json = makeJsonResponse(corsHeaders);
    const method = request.method.toUpperCase();

    // --- Auth & OAuth & Profile ---
    if (method === 'GET' && path === '/api/auth/providers') {
        return handleGetAuthProviders(env, json);
    }
    if (method === 'POST' && path === '/api/auth/oauth/exchange') {
        return await handleOAuthExchange(request, env, json, getFollowCounts);
    }
    const oauthStartMatch = path.match(/^\/api\/auth\/oauth\/(discord|google)\/start$/);
    if (oauthStartMatch && method === 'GET') {
        return await handleOAuthStart(request, env, url, oauthStartMatch[1], json);
    }
    const oauthCallbackMatch = path.match(/^\/api\/auth\/oauth\/(discord|google)\/callback$/);
    if (oauthCallbackMatch && method === 'GET') {
        return await handleOAuthCallback(request, env, url, oauthCallbackMatch[1], json);
    }
    if (method === 'POST' && path === '/api/auth/register') {
        return await handleRegister(request, env, json);
    }
    if (method === 'POST' && path === '/api/auth/login') {
        return await handleLogin(request, env, json);
    }
    if (method === 'POST' && path === '/api/auth/logout') {
        return await handleLogout(request, env, json, false);
    }
    if (method === 'POST' && path === '/api/auth/logout-all') {
        return await handleLogout(request, env, json, true);
    }
    if (method === 'GET' && path === '/api/auth/me') {
        return await handleGetMe(request, env, json);
    }
    if (method === 'PATCH' && path === '/api/profile') {
        return await handleUpdateProfile(request, env, json);
    }

    // --- Users & Followers ---
    const userFollowMatch = path.match(/^\/api\/users\/([a-zA-Z0-9_-]{3,24})\/follow$/);
    if (userFollowMatch && method === 'POST') {
        return await handleToggleFollow(request, env, json, userFollowMatch[1]);
    }
    const userProfileMatch = path.match(/^\/api\/users\/([a-zA-Z0-9_-]{3,24})$/);
    if (userProfileMatch && method === 'GET') {
        return await handleGetPublicProfile(request, env, json, userProfileMatch[1]);
    }

    // --- Cloud Scenarios & Custom Countries ---
    if (path === '/api/cloud/scenarios') {
        if (method === 'GET') return await handleListMyScenarios(request, env, json);
        if (method === 'POST') return await handleCreateScenario(request, env, json);
    }
    const scenarioIdMatch = path.match(/^\/api\/cloud\/scenarios\/([a-zA-Z0-9_-]{4,80})$/);
    if (scenarioIdMatch) {
        if (method === 'PUT') return await handleUpdateScenario(request, env, json, scenarioIdMatch[1]);
        if (method === 'DELETE') return await handleDeleteScenario(request, env, json, scenarioIdMatch[1]);
    }
    if (path === '/api/cloud/custom-countries') {
        if (method === 'GET') return await handleGetCustomCountries(request, env, json);
        if (method === 'PUT') return await handlePutCustomCountries(request, env, json);
    }

    // --- Simulation History & Personal Stats ---
    if (path === '/api/history') {
        if (method === 'GET') return await handleListHistory(request, env, json);
        if (method === 'POST') return await handleCreateHistory(request, env, json);
    }
    const historyIdMatch = path.match(/^\/api\/history\/([a-zA-Z0-9_-]{4,80})$/);
    if (historyIdMatch) {
        if (method === 'PATCH') return await handlePatchHistory(request, env, json, historyIdMatch[1]);
        if (method === 'DELETE') return await handleDeleteHistory(request, env, json, historyIdMatch[1]);
    }

    // --- Fan Contest Account Link ---
    if (method === 'GET' && path === '/api/fan-contests/mine') {
        return await handleListMyFanContests(request, env, json);
    }
    if (method === 'POST' && path === '/api/fan-contests/link') {
        return await handleLinkFanContest(request, env, json);
    }

    // --- Community Hub & Likes (NO open comments) ---
    if (method === 'GET' && path === '/api/community/feed') {
        return await handleCommunityFeed(request, env, url, json);
    }
    if (method === 'GET' && path === '/api/community/leaderboard') {
        return await handleCommunityLeaderboard(env, url, json);
    }
    const commScenarioCloneMatch = path.match(/^\/api\/community\/scenarios\/([a-zA-Z0-9_-]{4,80})\/clone$/);
    if (commScenarioCloneMatch && method === 'POST') {
        return await handleCloneCommunityScenario(request, env, json, commScenarioCloneMatch[1]);
    }
    const commScenarioMatch = path.match(/^\/api\/community\/scenarios\/([a-zA-Z0-9_-]{4,80})$/);
    if (commScenarioMatch && method === 'GET') {
        return await handleGetCommunityScenario(request, env, json, commScenarioMatch[1]);
    }
    const commHistoryMatch = path.match(/^\/api\/community\/history\/([a-zA-Z0-9_-]{4,80})$/);
    if (commHistoryMatch && method === 'GET') {
        return await handleGetCommunityHistory(request, env, json, commHistoryMatch[1]);
    }
    if (method === 'POST' && path === '/api/community/like') {
        return await handleToggleLike(request, env, json);
    }

    // --- Themes Gallery & CRUD ---
    if (method === 'GET' && path === '/api/themes/mine') {
        return await handleListMyThemes(request, env, json);
    }
    if (method === 'GET' && path === '/api/themes/community') {
        return await handleCommunityThemes(request, env, url, json);
    }
    if (method === 'POST' && path === '/api/themes') {
        return await handleCreateTheme(request, env, json);
    }
    const themeInstallMatch = path.match(/^\/api\/themes\/([a-zA-Z0-9_-]{4,80})\/install$/);
    if (themeInstallMatch && method === 'POST') {
        return await handleInstallTheme(request, env, json, themeInstallMatch[1]);
    }
    const themeIdMatch = path.match(/^\/api\/themes\/([a-zA-Z0-9_-]{4,80})$/);
    if (themeIdMatch) {
        if (method === 'PUT') return await handleUpdateTheme(request, env, json, themeIdMatch[1]);
        if (method === 'DELETE') return await handleDeleteTheme(request, env, json, themeIdMatch[1]);
    }

    return json({ error: 'API route not found.' }, 404);
}
