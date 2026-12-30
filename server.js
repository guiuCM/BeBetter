const express = require('express');
const bcrypt = require('bcrypt');
const cors = require('cors');
const helmet = require('helmet');
const { v4: uuidv4 } = require('uuid');
const path = require('path');
const { runMigrations } = require('./db');
const { Store } = require('./store');

const store = new Store();

const app = express();
const sessions = new Map();
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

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
  if (Date.now() - session.createdAt > SESSION_TTL_MS) {
    sessions.delete(token);
    return res.status(401).json({ error: 'invalid or expired token' });
  }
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

app.post('/register', async (req, res) => {
  const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
  const password = req.body?.password;

  if (!isValidUsername(username)) return res.status(400).json({ error: 'username must be 3-24 characters and contain only letters, numbers, underscores, or hyphens' });
  if (typeof password !== 'string' || password.length < 6 || password.length > 72) return res.status(400).json({ error: 'password must be 6-72 characters' });
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'invalid email address' });

  try {
    if (await store.usernameOrEmailExists(username, email)) return res.status(409).json({ error: 'username or email already registered' });
    const passwordHash = await bcrypt.hash(password, 10);
    const id = uuidv4();
    await store.createUser({ id, username, email, passwordHash, createdAt: new Date().toISOString() });
    res.status(201).json({ ok: true, id });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'could not create user' });
  }
});

app.post('/login', async (req, res) => {
  const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  const password = req.body?.password;
  if (!username || typeof password !== 'string') return res.status(400).json({ error: 'username and password required' });

  try {
    const row = await store.findLoginUser(username);
    if (!row) return res.status(401).json({ error: 'invalid credentials' });
    if (!await bcrypt.compare(password, row.password_hash)) return res.status(401).json({ error: 'invalid credentials' });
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

app.get('/user', auth, async (req, res) => {
  const state = await store.getState(req.userId);
  if (!state) return res.status(404).json({ error: 'user not found' });
  res.json({ user: state.user });
});

app.get('/state', auth, async (req, res) => {
  const state = await store.getState(req.userId);
  if (!state) return res.status(404).json({ error: 'user not found' });
  res.json(state);
});

app.post('/user/task', auth, async (req, res) => {
  const taskId = req.body?.taskId;
  const completed = req.body?.completed === true;
  if (!TASK_REWARDS[taskId]) return res.status(400).json({ error: 'unknown task' });

  try {
    await store.setTask(req.userId, taskId, completed, TASK_REWARDS[taskId]);
    res.json({ ok: true, ...(await store.getState(req.userId)) });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'could not update task' });
  }
});

app.post('/user/purchase', auth, async (req, res) => {
  const itemId = req.body?.itemId;
  const price = SHOP_ITEMS[itemId];
  if (!price) return res.status(400).json({ error: 'unknown shop item' });

  try {
    const purchased = await store.purchase(req.userId, itemId, price);
    if (!purchased) return res.status(409).json({ error: 'not enough coins' });
    res.json({ ok: true, ...(await store.getState(req.userId)) });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'could not complete purchase' });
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

async function start() {
  await runMigrations();
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => console.log(`Be Better server listening on http://localhost:${PORT}`));
}

start().catch(error => {
  console.error('Failed to start server:', error);
  process.exit(1);
});
