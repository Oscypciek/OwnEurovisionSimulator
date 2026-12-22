-- =============================================================================
-- Migration 002: User Accounts, Cloud Sync, Simulation History, Followers,
-- Community Hub, and Custom Themes
-- =============================================================================
-- Safe & idempotent: uses CREATE TABLE IF NOT EXISTS and CREATE INDEX IF NOT EXISTS.
-- Preserves all existing tables from schema.sql (meta, country_wins, extended_stats,
-- rate_limits, fan_contests, fan_entries) untouched.

CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    username_lower TEXT UNIQUE NOT NULL,
    email TEXT,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    avatar_flag TEXT DEFAULT 'eu',
    bio TEXT DEFAULT '',
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS follows (
    follower_id TEXT NOT NULL,
    following_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (follower_id, following_id)
);

CREATE TABLE IF NOT EXISTS cloud_scenarios (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT DEFAULT '',
    scenario_json TEXT NOT NULL,
    country_count INTEGER DEFAULT 0,
    is_public INTEGER DEFAULT 0,
    likes_count INTEGER DEFAULT 0,
    clones_count INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS cloud_custom_countries (
    user_id TEXT PRIMARY KEY,
    countries_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sim_history (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    winner_country TEXT NOT NULL,
    winner_flag TEXT,
    runner_up TEXT,
    third_place TEXT,
    last_place TEXT,
    country_count INTEGER NOT NULL,
    results_json TEXT NOT NULL,
    is_public INTEGER DEFAULT 0,
    likes_count INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_themes (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    theme_json TEXT NOT NULL,
    is_public INTEGER DEFAULT 0,
    likes_count INTEGER DEFAULT 0,
    installs_count INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS content_likes (
    user_id TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, target_type, target_id)
);

CREATE TABLE IF NOT EXISTS user_fan_contests (
    user_id TEXT NOT NULL,
    contest_code TEXT NOT NULL,
    role TEXT NOT NULL,
    contest_name TEXT DEFAULT '',
    linked_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, contest_code)
);

-- NOTE: schema.sql already defines `rate_limits (ip_hash TEXT PRIMARY KEY, last_submit_ms INTEGER NOT NULL)`
-- for legacy /submit and /fan-contests cooldowns. We use `auth_rate_limits` for sliding-window
-- auth rate limiting so legacy endpoints and existing rows remain 100% untouched.
CREATE TABLE IF NOT EXISTS auth_rate_limits (
    key TEXT PRIMARY KEY,
    count INTEGER NOT NULL,
    reset_at INTEGER NOT NULL
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

CREATE INDEX IF NOT EXISTS idx_follows_following ON follows(following_id);

CREATE INDEX IF NOT EXISTS idx_cloud_scenarios_user_updated ON cloud_scenarios(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_cloud_scenarios_public_feed ON cloud_scenarios(is_public, likes_count DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sim_history_user_created ON sim_history(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sim_history_public_feed ON sim_history(is_public, likes_count DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_user_themes_user_updated ON user_themes(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_themes_public_feed ON user_themes(is_public, likes_count DESC, installs_count DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_content_likes_target ON content_likes(target_type, target_id);

CREATE INDEX IF NOT EXISTS idx_user_fan_contests_user_linked ON user_fan_contests(user_id, linked_at DESC);

CREATE INDEX IF NOT EXISTS idx_auth_rate_limits_reset ON auth_rate_limits(reset_at);
