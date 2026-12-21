CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO meta (key, value) VALUES ('total_sims', 0);

CREATE TABLE IF NOT EXISTS country_wins (
    country TEXT PRIMARY KEY,
    wins INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS extended_stats (
    category TEXT NOT NULL,
    country TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (category, country)
);

CREATE TABLE IF NOT EXISTS rate_limits (
    ip_hash TEXT PRIMARY KEY,
    last_submit_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS fan_contests (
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
);

CREATE TABLE IF NOT EXISTS fan_entries (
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
);

CREATE INDEX IF NOT EXISTS idx_fan_entries_contest ON fan_entries(contest_code);

CREATE TABLE IF NOT EXISTS poll_votes (
    poll_id TEXT,
    option_key TEXT,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (poll_id, option_key)
);

CREATE TABLE IF NOT EXISTS poll_voters (
    poll_id TEXT,
    ip_hash TEXT,
    voted_at INTEGER NOT NULL,
    PRIMARY KEY (poll_id, ip_hash)
);
