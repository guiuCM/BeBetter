const Database = require('better-sqlite3');
const path = require('path');

const databaseUrl = process.env.DATABASE_URL || '';

class Store {
  constructor() {
    this.kind = databaseUrl ? 'postgres' : 'sqlite';
    if (this.kind === 'postgres') {
      const { Pool } = require('pg');
      this.pool = new Pool({
        connectionString: databaseUrl,
        ssl: process.env.PGSSL === 'disable' ? false : { rejectUnauthorized: false },
      });
    } else {
      this.db = new Database(path.resolve(__dirname, 'data.sqlite'));
      this.db.pragma('foreign_keys = ON');
    }
  }

  toDbParams(sql, params) {
    if (this.kind === 'postgres') return [sql, params];
    let index = 0;
    return [sql.replace(/\$([0-9]+)/g, () => {
      index += 1;
      return '?';
    }), params];
  }

  async findUserByUsername(username) {
    if (this.kind === 'postgres') {
      return (await this.pool.query(
        'SELECT id, username, email, xp, coins, level, created_at, password_hash FROM users WHERE username=$1', [username]
      )).rows[0] || null;
    }
    return this.db.prepare(
      'SELECT id, username, email, xp, coins, level, created_at, password_hash FROM users WHERE username=?'
    ).get(username) || null;
  }

  async findLoginUser(username) {
    const row = await this.findUserByUsername(username);
    return row ? { id: row.id, password_hash: row.password_hash } : null;
  }

  async usernameOrEmailExists(username, email) {
    if (this.kind === 'postgres') {
      const result = await this.pool.query(
        'SELECT id FROM users WHERE username=$1 OR ($2 <> $3 AND email=$2)', [username, email, '']
      );
      return Boolean(result.rows[0]);
    }
    return Boolean(this.db.prepare(
      "SELECT id FROM users WHERE username=? OR (? <> '' AND email=?)"
    ).get(username, email, email));
  }

  async createUser({ id, username, email, passwordHash, createdAt }) {
    if (this.kind === 'postgres') {
      await this.pool.query(
        'INSERT INTO users (id, username, email, password_hash, xp, coins, level, created_at) VALUES ($1,$2,$3,$4,0,50,1,$5)',
        [id, username, email || null, passwordHash, createdAt]
      );
    } else {
      this.db.prepare(
        'INSERT INTO users (id, username, email, password_hash, xp, coins, level, created_at) VALUES (?, ?, ?, ?, 0, 50, 1, ?)'
      ).run(id, username, email || null, passwordHash, createdAt);
    }
  }

  async getState(userId) {
    let user;
    if (this.kind === 'postgres') {
      const userResult = await this.pool.query(
        'SELECT id, username, email, xp, coins, level, created_at FROM users WHERE id=$1', [userId]
      );
      user = userResult.rows[0];
      if (!user) return null;
      const taskResult = await this.pool.query(
        'SELECT task_id, completed FROM user_tasks WHERE user_id=$1', [userId]
      );
      const itemResult = await this.pool.query(
        'SELECT item_id, quantity FROM user_items WHERE user_id=$1', [userId]
      );
      const tasks = {};
      taskResult.rows.forEach(row => { tasks[row.task_id] = Boolean(row.completed); });
      const itemsOwned = {};
      itemResult.rows.forEach(row => { itemsOwned[row.item_id] = row.quantity; });
      return { user, tasks, itemsOwned };
    }

    user = this.db.prepare(
      'SELECT id, username, email, xp, coins, level, created_at FROM users WHERE id=?'
    ).get(userId);
    if (!user) return null;
    const tasks = {};
    this.db.prepare('SELECT task_id, completed FROM user_tasks WHERE user_id=?').all(userId)
      .forEach(row => { tasks[row.task_id] = Boolean(row.completed); });
    const itemsOwned = {};
    this.db.prepare('SELECT item_id, quantity FROM user_items WHERE user_id=?').all(userId)
      .forEach(row => { itemsOwned[row.item_id] = row.quantity; });
    return { user, tasks, itemsOwned };
  }

  async setTask(userId, taskId, completed, reward) {
    if (this.kind === 'postgres') {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const existing = (await client.query(
          'SELECT completed FROM user_tasks WHERE user_id=$1 AND task_id=$2', [userId, taskId]
        )).rows[0];
        const wasCompleted = existing ? Boolean(existing.completed) : null;
        if (wasCompleted === completed) {
          await client.query('COMMIT');
          return;
        }
        await client.query(
          `INSERT INTO user_tasks (user_id, task_id, completed, updated_at)
           VALUES ($1,$2,$3,$4)
           ON CONFLICT (user_id, task_id)
           DO UPDATE SET completed=EXCLUDED.completed, updated_at=EXCLUDED.updated_at`,
          [userId, taskId, completed, new Date().toISOString()]
        );
        const sign = existing ? (completed ? 1 : -1) : (completed ? 1 : 0);
        await client.query(
          'UPDATE users SET xp=GREATEST(0,xp+$1), coins=GREATEST(0,coins+$2) WHERE id=$3',
          [sign * reward.xp, sign * reward.coins, userId]
        );
        const xpRow = (await client.query('SELECT xp FROM users WHERE id=$1', [userId])).rows[0];
        await client.query('UPDATE users SET level=$1 WHERE id=$2', [Math.floor(Math.max(0, xpRow.xp) / 100) + 1, userId]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    } else {
      const transaction = this.db.transaction(() => {
        const existing = this.db.prepare(
          'SELECT completed FROM user_tasks WHERE user_id=? AND task_id=?'
        ).get(userId, taskId);
        const wasCompleted = existing ? Boolean(existing.completed) : null;
        if (wasCompleted === completed) return;
        this.db.prepare(`INSERT INTO user_tasks (user_id, task_id, completed, updated_at)
          VALUES (?, ?, ?, ?) ON CONFLICT(user_id, task_id)
          DO UPDATE SET completed=excluded.completed, updated_at=excluded.updated_at`).run(
          userId, taskId, completed ? 1 : 0, new Date().toISOString()
        );
        const sign = existing ? (completed ? 1 : -1) : (completed ? 1 : 0);
        this.db.prepare('UPDATE users SET xp=MAX(0,xp+?), coins=MAX(0,coins+?) WHERE id=?').run(
          sign * reward.xp, sign * reward.coins, userId
        );
        const xpRow = this.db.prepare('SELECT xp FROM users WHERE id=?').get(userId);
        this.db.prepare('UPDATE users SET level=? WHERE id=?').run(
          Math.floor(Math.max(0, xpRow.xp) / 100) + 1, userId
        );
      });
      transaction();
    }
  }

  async purchase(userId, itemId, price) {
    if (this.kind === 'postgres') {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const user = (await client.query('SELECT coins FROM users WHERE id=$1 FOR UPDATE', [userId])).rows[0];
        if (!user || user.coins < price) {
          await client.query('ROLLBACK');
          return false;
        }
        await client.query('UPDATE users SET coins=coins-$1 WHERE id=$2', [price, userId]);
        await client.query(`INSERT INTO user_items (user_id, item_id, quantity)
          VALUES ($1,$2,1)
          ON CONFLICT (user_id,item_id)
          DO UPDATE SET quantity=user_items.quantity+1`, [userId, itemId]);
        await client.query('COMMIT');
        return true;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    } else {
      const transaction = this.db.transaction(() => {
        const user = this.db.prepare('SELECT coins FROM users WHERE id=?').get(userId);
        if (!user || user.coins < price) return false;
        this.db.prepare('UPDATE users SET coins=coins-? WHERE id=?').run(price, userId);
        this.db.prepare(`INSERT INTO user_items (user_id,item_id,quantity)
          VALUES (?,?,1) ON CONFLICT(user_id,item_id)
          DO UPDATE SET quantity=quantity+1`).run(userId, itemId);
        return true;
      });
      return transaction();
    }
  }

  async close() {
    if (this.kind === 'postgres') await this.pool.end();
    else this.db.close();
  }
}

module.exports = { Store, databaseUrl };
