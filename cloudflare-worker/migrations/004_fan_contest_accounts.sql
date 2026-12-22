-- =============================================================================
-- Migration 004: Account Integration for Fan Contests
-- =============================================================================
-- Minimal additive migration: adds nullable `host_user_id` to `fan_contests`
-- and nullable `user_id` to `fan_entries` so guest contests and existing rows
-- continue working seamlessly while authenticated users get automatic cross-device
-- host ownership, submission/voting identity, and cloud contest syncing.

ALTER TABLE fan_contests ADD COLUMN host_user_id TEXT;
ALTER TABLE fan_entries ADD COLUMN user_id TEXT;

CREATE INDEX IF NOT EXISTS idx_fan_contests_host_user ON fan_contests(host_user_id);
CREATE INDEX IF NOT EXISTS idx_fan_entries_user_id ON fan_entries(user_id);
