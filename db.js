const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const dbFile = path.resolve(__dirname, 'data.sqlite');
const migrationsDir = path.resolve(__dirname, 'migrations');

async function runMigrations() {
  if (process.env.DATABASE_URL) {
    const { Pool } = require('pg');
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.PGSSL === 'disable' ? false : { rejectUnauthorized: false },
    });
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        email TEXT UNIQUE,
        password_hash TEXT NOT NULL,
        xp INTEGER NOT NULL DEFAULT 0,
        coins INTEGER NOT NULL DEFAULT 50,
        level INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS user_tasks (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        task_id TEXT NOT NULL,
        completed BOOLEAN NOT NULL DEFAULT FALSE,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, task_id)
      );
      CREATE TABLE IF NOT EXISTS user_items (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        item_id TEXT NOT NULL,
        quantity INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, item_id)
      );
      CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
      CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
    `);
    await pool.end();
    console.log('Applied PostgreSQL schema');
    return;
  }

  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Migrations directory not found: ${migrationsDir}`);
  }

  const db = new Database(dbFile);
  db.pragma('foreign_keys = ON');
  const files = fs.readdirSync(migrationsDir)
    .filter(file => file.endsWith('.sql'))
    .sort();

  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    try {
      db.exec(sql);
      console.log('Applied', file);
    } catch (error) {
      console.warn('Skipping migration', file, error.message);
    }
  }
  db.close();
}

if (require.main === module) {
  runMigrations().catch(error => {
    console.error('Migration failed:', error);
    process.exitCode = 1;
  });
}

module.exports = { runMigrations, dbFile };
