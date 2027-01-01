-- Migration 001: Initial schema with versioned tracking and indexes
CREATE TABLE IF NOT EXISTS schema_migrations (
  version varchar(64) PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS show (
  id varchar PRIMARY KEY,
  state text NOT NULL
);

CREATE TABLE IF NOT EXISTS decision (
  seq serial PRIMARY KEY,
  show varchar NOT NULL REFERENCES show(id),
  version integer NOT NULL,
  actor varchar NOT NULL,
  key varchar NOT NULL,
  command text NOT NULL,
  snapshot text NOT NULL,
  "at" varchar NOT NULL,
  UNIQUE(show, version),
  UNIQUE(show, key)
);

CREATE INDEX IF NOT EXISTS idx_decision_show_version ON decision(show, version);

INSERT INTO schema_migrations (version)
VALUES ('001_init')
ON CONFLICT (version) DO NOTHING;
