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

const CORS_HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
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
        try {
            if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/leaderboard')) {
                return await handleGetLeaderboard(request, env, ctx);
            }
            if (request.method === 'POST' && url.pathname === '/submit') {
                return await handleSubmit(request, env, ctx);
            }
            return jsonResponse({ error: 'Not found' }, 404);
        } catch (err) {
            return jsonResponse({ error: err.message || 'Internal error' }, 500);
        }
    }
};
