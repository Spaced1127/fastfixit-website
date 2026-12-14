-- Submission limit for the public repair form (see rateLimited in src/index.js).
-- Stores only a hashed connection/email key and a timestamp; rows older than
-- an hour are deleted on every submission.
CREATE TABLE IF NOT EXISTS intake_hits (
  k TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_intake_hits_k_at ON intake_hits (k, at);
