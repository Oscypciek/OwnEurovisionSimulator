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
