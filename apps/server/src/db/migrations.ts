/**
 * Applied in order; the number of the last one is stored in PRAGMA user_version.
 * Never change an applied migration, append a new one instead.
 */
export const migrations: readonly string[] = [
  `
  CREATE TABLE settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    value TEXT NOT NULL
  );

  CREATE TABLE characters (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    look TEXT NOT NULL,
    outfit TEXT NOT NULL
  );

  CREATE TABLE scenes (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    source_text TEXT NOT NULL,
    breakdown_status TEXT NOT NULL DEFAULT 'draft'
      CHECK (breakdown_status IN ('draft', 'processing', 'ready', 'failed')),
    breakdown_error TEXT,
    breakdown_issues TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
  );

  CREATE TABLE shots (
    id TEXT PRIMARY KEY,
    scene_id TEXT NOT NULL REFERENCES scenes (id) ON DELETE CASCADE,
    n INTEGER NOT NULL,
    duration REAL NOT NULL,
    characters TEXT NOT NULL,
    action TEXT NOT NULL,
    line TEXT,
    location TEXT NOT NULL,
    time_of_day TEXT NOT NULL,
    outfits TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    breakdown_issues TEXT NOT NULL DEFAULT '[]',
    approved_take_id TEXT REFERENCES takes (id) ON DELETE SET NULL,
    UNIQUE (scene_id, n)
  );

  -- seq defines queue order: two takes may share created_at.
  CREATE TABLE takes (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    shot_id TEXT NOT NULL REFERENCES shots (id) ON DELETE CASCADE,
    shot_version INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('queued', 'generating', 'done', 'error')),
    prompt TEXT NOT NULL,
    seed TEXT NOT NULL UNIQUE,
    image_url TEXT,
    error TEXT,
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT
  );

  CREATE INDEX takes_by_shot ON takes (shot_id);

  -- At most one active generation per shot.
  CREATE UNIQUE INDEX takes_one_active_per_shot ON takes (shot_id)
    WHERE status IN ('queued', 'generating');
  `,
  `
  ALTER TABLE scenes ADD COLUMN archived_at TEXT;

  -- The scene list is read newest first.
  CREATE INDEX scenes_by_created_at ON scenes (created_at);
  `,
  `
  -- The model moved from .env to settings. Fresh databases get it from the seed.
  UPDATE settings SET value = json_set(value, '$.llmModel', 'gemini-3.8-flash');
  `,
  `
  -- Null when there is no error, and for errors saved before codes existed.
  ALTER TABLE scenes ADD COLUMN breakdown_error_code TEXT;
  ALTER TABLE takes ADD COLUMN error_code TEXT;
  `,
  `
  -- Start of the latest breakdown. Null when there was none since this column exists.
  ALTER TABLE scenes ADD COLUMN breakdown_started_at TEXT;
  `,
  `
  -- Queue order, which the user can change. Until now it was seq, which stays the order of takes.
  ALTER TABLE takes ADD COLUMN queue_position INTEGER NOT NULL DEFAULT 0;
  UPDATE takes SET queue_position = seq;
  `,
  `
  CREATE TABLE models (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    created_at TEXT NOT NULL
  );

  -- The settings held the name of the model; now they point to a saved one.
  -- Fresh databases have no settings yet and get both from the seed.
  INSERT INTO models (id, title, name, created_at)
  SELECT 'default', CASE name WHEN 'gemini-3.8-flash' THEN 'Gemini 3.8 Flash' ELSE name END,
    name, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM (
    SELECT CASE WHEN used LIKE 'models/%' THEN substr(used, 8) ELSE used END AS name
    FROM (SELECT json_extract(value, '$.llmModel') AS used FROM settings)
  );
  UPDATE settings
  SET value = json_set(json_remove(value, '$.llmModel'), '$.llmModelId', 'default');
  `,
  `
  -- JSON. Null for a scene without a successful breakdown since this column exists.
  ALTER TABLE scenes ADD COLUMN breakdown_model TEXT;
  `,
];
