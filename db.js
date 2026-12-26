const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const dbFile = path.resolve(__dirname, 'data.sqlite');
const migrationsDir = path.resolve(__dirname, 'migrations');

function runMigrations() {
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

if (require.main === module) runMigrations();

module.exports = { runMigrations, dbFile };
