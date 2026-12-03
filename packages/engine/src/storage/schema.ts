import type { DatabaseSync } from "node:sqlite";

export function applySchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id          TEXT PRIMARY KEY,
      name        TEXT NOT NULL,
      root_path   TEXT NOT NULL UNIQUE,
      config      TEXT,
      indexed_at  INTEGER,
      created_at  INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS files (
      id            TEXT PRIMARY KEY,
      project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      path          TEXT NOT NULL,
      language      TEXT,
      hash          TEXT NOT NULL,
      last_modified INTEGER,
      UNIQUE(project_id, path)
    );

    CREATE TABLE IF NOT EXISTS chunks (
      id          TEXT PRIMARY KEY,
      file_id     TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      chunk_type  TEXT NOT NULL,
      name        TEXT,
      content     TEXT NOT NULL,
      start_line  INTEGER NOT NULL,
      end_line    INTEGER NOT NULL,
      token_count INTEGER NOT NULL,
      metadata    TEXT
    );


    CREATE TABLE IF NOT EXISTS graph_edges (
      id         TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      from_chunk TEXT NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
      to_chunk   TEXT NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
      edge_type  TEXT NOT NULL,
      weight     REAL DEFAULT 1.0
    );

    CREATE INDEX IF NOT EXISTS idx_chunks_file       ON chunks(file_id);
    CREATE INDEX IF NOT EXISTS idx_files_project     ON files(project_id);
    CREATE INDEX IF NOT EXISTS idx_graph_from        ON graph_edges(from_chunk);
    CREATE INDEX IF NOT EXISTS idx_graph_project     ON graph_edges(project_id);

    -- File-level import graph (project-relative paths): from_path imports to_path
    CREATE TABLE IF NOT EXISTS file_imports (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      from_path  TEXT NOT NULL,
      to_path    TEXT NOT NULL,
      PRIMARY KEY (project_id, from_path, to_path)
    );

    CREATE INDEX IF NOT EXISTS idx_file_imports_to ON file_imports(project_id, to_path);

    -- Co-change statistics mined from git history (paths relative to project root).
    -- Weights use a fixed-epoch exponential decay, see history/cochange.ts.
    CREATE TABLE IF NOT EXISTS cochange_files (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      path       TEXT NOT NULL,
      commits    INTEGER NOT NULL,
      wcommits   REAL NOT NULL,
      last_ts    INTEGER NOT NULL,
      PRIMARY KEY (project_id, path)
    );

    CREATE TABLE IF NOT EXISTS cochange_pairs (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      file_a     TEXT NOT NULL,
      file_b     TEXT NOT NULL,
      support    INTEGER NOT NULL,
      wsupport   REAL NOT NULL,
      last_ts    INTEGER NOT NULL,
      PRIMARY KEY (project_id, file_a, file_b)
    );

    CREATE INDEX IF NOT EXISTS idx_cochange_b ON cochange_pairs(project_id, file_b);

    -- Symbol index (paths relative to project root): definitions and uses per file
    CREATE TABLE IF NOT EXISTS symbols (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      path       TEXT NOT NULL,
      name       TEXT NOT NULL,
      kind       TEXT NOT NULL,
      parent     TEXT,
      start_line INTEGER NOT NULL,
      end_line   INTEGER NOT NULL,
      signature  TEXT NOT NULL,
      exported   INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_symbols_path ON symbols(project_id, path);
    CREATE INDEX IF NOT EXISTS idx_symbols_name ON symbols(project_id, name);

    CREATE TABLE IF NOT EXISTS symbol_refs (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      path       TEXT NOT NULL,
      name       TEXT NOT NULL,
      line       INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_symbol_refs_path ON symbol_refs(project_id, path);
    CREATE INDEX IF NOT EXISTS idx_symbol_refs_name ON symbol_refs(project_id, name);

    CREATE TABLE IF NOT EXISTS cochange_state (
      project_id        TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      head_sha          TEXT NOT NULL,
      commits_processed INTEGER NOT NULL,
      commits_skipped   INTEGER NOT NULL,
      mined_at          INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS mcp_usage (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at        INTEGER NOT NULL,
      project_path      TEXT NOT NULL,
      tool              TEXT NOT NULL,
      response_tokens   INTEGER NOT NULL,
      full_files_tokens INTEGER NOT NULL,
      saved_tokens      INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_mcp_usage_project ON mcp_usage(project_path);

    CREATE TABLE IF NOT EXISTS handoffs (
      project_id   TEXT PRIMARY KEY,
      summary      TEXT NOT NULL,
      active_files TEXT NOT NULL,
      next_steps   TEXT,
      agent        TEXT,
      updated_at   TEXT NOT NULL
    );
  `);
  // Columnas añadidas después: las bases ya creadas las ganan aquí
  addColumn(db, "handoffs", "notes", "TEXT");
  addColumn(db, "mcp_usage", "agent", "TEXT");
  addColumn(db, "mcp_usage", "session", "TEXT");
}

function addColumn(db: DatabaseSync, table: string, column: string, type: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}
