const express = require('express');
const bcrypt = require('bcrypt');
const cors = require('cors');
const helmet = require('helmet');
const { v4: uuidv4 } = require('uuid');
const Database = require('better-sqlite3');
const path = require('path');
const { runMigrations, dbFile } = require('./db');

runMigrations();

const db = new Database(dbFile);
const app = express();
const sessions = new Map();

const TASK_REWARDS = {
  'task-training': { xp: 20, coins: 10 },
  'task-study': { xp: 20, coins: 8 },
  'task-read': { xp: 10, coins: 5 },
  'task-meditate': { xp: 12, coins: 6 },
  'task-exercise': { xp: 20, coins: 10 },
  'task-journal': { xp: 15, coins: 5 },
  'task-sleep': { xp: 10, coins: 6 },
  'task-no-phone': { xp: 12, coins: 4 },
  'task-hydrate': { xp: 8, coins: 3 },
};

const SHOP_ITEMS = {
  beer: 10,
  cheatmeal: 20,
  party: 30,
};

app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors());
app.use(express.json({ limit: '32kb' }));

function auth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const session = token ? sessions.get(token) : null;
  if (!session) return res.status(401).json({ error: 'invalid or expired token' });
  req.userId = session.userId;
  req.token = token;
  next();
}

function levelForXp(xp) {
  return Math.floor(Math.max(0, xp) / 100) + 1;
}

function isValidUsername(username) {
  return typeof username === 'string' && /^[a-zA-Z0-9_-]{3,24}$/.test(username.trim());
}

function getUserState(userId) {
  const user = db.prepare(
    'SELECT id, username, email, xp, coins, level, created_at FROM users WHERE id = ?'
  ).get(userId);
  if (!user) return null;

  const tasks = {};
  for (const row of db.prepare(
    'SELECT task_id, completed FROM user_tasks WHERE user_id = ?'
  ).all(userId)) {
    tasks[row.task_id] = Boolean(row.completed);
  }

  const itemsOwned = {};
  for (const row of db.prepare(
    'SELECT item_id, quantity FROM user_items WHERE user_id = ?'
  ).all(userId)) {
    itemsOwned[row.item_id] = row.quantity;
  }

  return { user, tasks, itemsOwned };
}

app.post('/register', async (req, res) => {
  const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
  const password = req.body?.password;

  if (!isValidUsername(username)) {
    return res.status(400).json({ error: 'username must be 3-24 characters and contain only letters, numbers, underscores, or hyphens' });
  }
  if (typeof password !== 'string' || password.length < 6 || password.length > 72) {
    return res.status(400).json({ error: 'password must be 6-72 characters' });
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'invalid email address' });
  }

  try {
    const exists = db.prepare('SELECT id FROM users WHERE username = ? OR (? <> \'\' AND email = ?)').get(username, email, email);
    if (exists) return res.status(409).json({ error: 'username or email already registered' });

    const passwordHash = await bcrypt.hash(password, 10);
    const id = uuidv4();
    const createdAt = new Date().toISOString();
    db.prepare(
      'INSERT INTO users (id, username, email, password_hash, xp, coins, level, created_at) VALUES (?, ?, ?, ?, 0, 50, 1, ?)'
    ).run(id, username, email || null, passwordHash, createdAt);

    res.status(201).json({ ok: true, id });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'could not create user' });
  }
});

app.post('/login', async (req, res) => {
  const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  const password = req.body?.password;
  if (!username || typeof password !== 'string') {
    return res.status(400).json({ error: 'username and password required' });
  }

  try {
    const row = db.prepare('SELECT id, password_hash FROM users WHERE username = ?').get(username);
    if (!row) return res.status(401).json({ error: 'invalid credentials' });

    const valid = await bcrypt.compare(password, row.password_hash);
    if (!valid) return res.status(401).json({ error: 'invalid credentials' });

    const token = uuidv4();
    sessions.set(token, { userId: row.id, createdAt: Date.now() });
    res.json({ ok: true, token });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'login failed' });
  }
});

app.post('/logout', auth, (req, res) => {
  sessions.delete(req.token);
  res.json({ ok: true });
});

app.get('/user', auth, (req, res) => {
  const state = getUserState(req.userId);
  if (!state) return res.status(404).json({ error: 'user not found' });
  res.json({ user: state.user });
});

app.get('/state', auth, (req, res) => {
  const state = getUserState(req.userId);
  if (!state) return res.status(404).json({ error: 'user not found' });
  res.json(state);
});

app.post('/user/task', auth, (req, res) => {
  const taskId = req.body?.taskId;
  const completed = req.body?.completed === true;
  if (!TASK_REWARDS[taskId]) return res.status(400).json({ error: 'unknown task' });

  const reward = TASK_REWARDS[taskId];
  const now = new Date().toISOString();
  const existing = db.prepare(
    'SELECT completed FROM user_tasks WHERE user_id = ? AND task_id = ?'
  ).get(req.userId, taskId);
  const wasCompleted = Boolean(existing?.completed);
  if (existing && wasCompleted === completed) {
    return res.json({ ok: true, ...getUserState(req.userId) });
  }

  try {
    const update = db.transaction(() => {
      db.prepare(`INSERT INTO user_tasks (user_id, task_id, completed, updated_at)
        VALUES (?, ?, ?, ?) ON CONFLICT(user_id, task_id)
        DO UPDATE SET completed = excluded.completed, updated_at = excluded.updated_at`).run(
          req.userId, taskId, completed ? 1 : 0, now
      );

      let sign = 0;
      if (!existing) sign = completed ? 1 : 0;
      else sign = completed ? 1 : -1;
      db.prepare('UPDATE users SET xp = MAX(0, xp + ?) WHERE id = ?').run(sign * reward.xp, req.userId);
      db.prepare('UPDATE users SET coins = MAX(0, coins + ?) WHERE id = ?').run(sign * reward.coins, req.userId);

      const values = db.prepare('SELECT xp FROM users WHERE id = ?').get(req.userId);
      db.prepare('UPDATE users SET level = ? WHERE id = ?').run(levelForXp(values.xp), req.userId);
    });
    update();
    res.json({ ok: true, ...getUserState(req.userId) });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'could not update task' });
  }
});

app.post('/user/purchase', auth, (req, res) => {
  const itemId = req.body?.itemId;
  const price = SHOP_ITEMS[itemId];
  if (!price) return res.status(400).json({ error: 'unknown shop item' });

  try {
    const purchase = db.transaction(() => {
      const user = db.prepare('SELECT coins FROM users WHERE id = ?').get(req.userId);
      if (!user || user.coins < price) return false;

      db.prepare('UPDATE users SET coins = coins - ? WHERE id = ?').run(price, req.userId);
      db.prepare(`INSERT INTO user_items (user_id, item_id, quantity)
        VALUES (?, ?, 1) ON CONFLICT(user_id, item_id)
        DO UPDATE SET quantity = quantity + 1`).run(req.userId, itemId);
      return true;
    });

    if (!purchase()) return res.status(409).json({ error: 'not enough coins' });
    res.json({ ok: true, ...getUserState(req.userId) });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'could not complete purchase' });
  }
});

app.post('/user/modify', auth, (req, res) => {
  const xpDelta = Number(req.body?.xpDelta ?? 0);
  const coinsDelta = Number(req.body?.coinsDelta ?? 0);
  if (!Number.isInteger(xpDelta) || !Number.isInteger(coinsDelta) ||
      xpDelta < 0 || xpDelta > 10000 || coinsDelta < -100000 || coinsDelta > 10000) {
    return res.status(400).json({ error: 'invalid XP or coin delta' });
  }

  try {
    db.prepare('UPDATE users SET xp = MAX(0, xp + ?) WHERE id = ?').run(xpDelta, req.userId);
    db.prepare('UPDATE users SET coins = MAX(0, coins + ?) WHERE id = ?').run(coinsDelta, req.userId);
    const row = db.prepare('SELECT xp FROM users WHERE id = ?').get(req.userId);
    db.prepare('UPDATE users SET level = ? WHERE id = ?').run(levelForXp(row.xp), req.userId);
    res.json({ ok: true, user: getUserState(req.userId).user });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'could not update user' });
  }
});

app.use('/styles.css', express.static(path.join(__dirname, 'styles.css')));
app.use('/app.js', express.static(path.join(__dirname, 'app.js')));
app.use('/index.html', express.static(path.join(__dirname, 'index.html')));
app.use('/ini.html', express.static(path.join(__dirname, 'ini.html')));
app.use('/register.html', express.static(path.join(__dirname, 'register.html')));
app.use('/shop.html', express.static(path.join(__dirname, 'shop.html')));
app.get('/health', (req, res) => res.json({ ok: true, service: 'be-better' }));
app.get('/', (req, res) => res.redirect('/index.html'));

app.use((req, res) => res.status(404).json({ error: 'not found' }));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Be Better server listening on http://localhost:${PORT}`));
