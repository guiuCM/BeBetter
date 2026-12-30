// Be Better client application
(() => {
  const STORAGE_KEY = 'be_better_state_v1';
  const TOKEN_KEY = 'be_better_token';
  const API_BASE = window.location.origin;

  const defaultState = { xp: 0, coins: 50, level: 1, tasks: {}, itemsOwned: {} };
  let state = loadState();

  function loadState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
      return saved ? { ...defaultState, ...saved } : { ...defaultState };
    } catch {
      return { ...defaultState };
    }
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function setState(next) {
    state = { ...defaultState, ...next };
    saveState();
  }

  async function api(path, options = {}) {
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    const token = localStorage.getItem(TOKEN_KEY);
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(API_BASE + path, { ...options, headers });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || 'Request failed');
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function showMessage(message, isError = false) {
    let messageBox = document.querySelector('#app-message');
    if (!messageBox) {
      messageBox = document.createElement('div');
      messageBox.id = 'app-message';
      messageBox.setAttribute('role', 'status');
      document.querySelector('.card')?.prepend(messageBox);
    }
    messageBox.className = `app-message ${isError ? 'error' : 'success'}`;
    messageBox.textContent = message;
    window.clearTimeout(messageBox.hideTimer);
    messageBox.hideTimer = window.setTimeout(() => messageBox.remove(), 3200);
  }

  function applyServerState(remote) {
    if (!remote?.user) return;
    const user = remote.user;
    setState({
      xp: Number(user.xp) || 0,
      coins: Number(user.coins) || 0,
      level: Number(user.level) || Math.floor((Number(user.xp) || 0) / 100) + 1,
      tasks: remote.tasks || {},
      itemsOwned: remote.itemsOwned || {},
    });
  }

  function refreshCounters() {
    const xpElements = document.querySelectorAll('#xp-count, #stat-xp');
    const coinElements = document.querySelectorAll('#coins-count, #stat-coins');
    xpElements.forEach(element => { element.textContent = state.xp; });
    coinElements.forEach(element => { element.textContent = state.coins; });

    const level = Math.floor(state.xp / 100) + 1;
    const levelElement = document.querySelector('#stat-level');
    const nextElement = document.querySelector('#stat-next');
    if (levelElement) levelElement.textContent = level;
    if (nextElement) nextElement.textContent = `${level * 100 - state.xp} XP`;
  }

  async function loadServerState() {
    if (!localStorage.getItem(TOKEN_KEY)) return null;
    try {
      const remote = await api('/state');
      applyServerState(remote);
      refreshCounters();
      const welcome = document.querySelector('#welcome-username');
      if (welcome) welcome.textContent = remote.user.username;
      return remote;
    } catch (error) {
      if (error.status === 401) {
        localStorage.removeItem(TOKEN_KEY);
        if (document.querySelector('#welcome')) window.location.href = '/index.html';
      }
      return null;
    }
  }

  function isProtectedPage() {
    return Boolean(document.querySelector('#welcome') || document.querySelector('#shop-items'));
  }

  document.addEventListener('DOMContentLoaded', async () => {
    document.querySelectorAll('a[href="/index.html"]').forEach(link => {
      link.addEventListener('click', async event => {
        event.preventDefault();
        try {
          await api('/logout', { method: 'POST', body: '{}' });
        } catch (_) {}
        localStorage.removeItem(TOKEN_KEY);
        window.location.href = '/index.html';
      });
    });

    if (isProtectedPage() && !localStorage.getItem(TOKEN_KEY)) {
      window.location.href = '/index.html';
      return;
    }

    refreshCounters();

    const registerForm = document.querySelector('#register-form');
    if (registerForm) {
      registerForm.addEventListener('submit', async event => {
        event.preventDefault();
        const username = registerForm.querySelector('#username').value.trim();
        const email = registerForm.querySelector('#email')?.value.trim() || '';
        const password = registerForm.querySelector('#password').value;
        const confirm = registerForm.querySelector('#confirm-password').value;
        if (password !== confirm) {
          showMessage('Passwords do not match', true);
          return;
        }
        try {
          await api('/register', { method: 'POST', body: JSON.stringify({ username, email, password }) });
          showMessage('Account created. Please log in.');
          window.setTimeout(() => { window.location.href = '/index.html'; }, 500);
        } catch (error) {
          showMessage(error.message, true);
        }
      });
    }

    const loginForm = document.querySelector('#login-form');
    if (loginForm) {
      loginForm.addEventListener('submit', async event => {
        event.preventDefault();
        const username = loginForm.querySelector('#username').value.trim();
        const password = loginForm.querySelector('#password').value;
        try {
          const response = await api('/login', {
            method: 'POST',
            body: JSON.stringify({ username, password }),
          });
          localStorage.setItem(TOKEN_KEY, response.token);
          window.location.href = '/ini.html';
        } catch (error) {
          showMessage(error.message, true);
        }
      });
    }

    await loadServerState();

    const availableTasks = {
      'task-training': { title: 'Training today', xp: 20, coins: 10 },
      'task-study': { title: 'Study 1 hour', xp: 20, coins: 8 },
      'task-read': { title: 'Read 10 pages', xp: 10, coins: 5 },
      'task-meditate': { title: 'Meditate 10 minutes', xp: 12, coins: 6 },
      'task-exercise': { title: 'Exercise 30 minutes', xp: 20, coins: 10 },
      'task-journal': { title: 'Write morning journal', xp: 15, coins: 5 },
      'task-sleep': { title: 'Go to bed before 23:00', xp: 10, coins: 6 },
      'task-no-phone': { title: 'No phone 1 hour', xp: 12, coins: 4 },
      'task-hydrate': { title: 'Drink 2L water', xp: 8, coins: 3 },
    };

    const pendingList = document.querySelector('#pending-tasks .task-list');
    const completedList = document.querySelector('#completed-tasks .task-list');

    function placeTask(element, completed) {
      const checkbox = element?.querySelector('input[type="checkbox"]');
      if (checkbox) checkbox.checked = completed;
      if (completed) completedList?.appendChild(element);
      else pendingList?.appendChild(element);
    }

    function countActiveTasks() {
      return [...document.querySelectorAll('#pending-tasks [data-task-id]')]
        .filter(element => !element.querySelector('input[type="checkbox"]')?.checked).length;
    }

    function bindTask(element) {
      const id = element.dataset.taskId;
      const checkbox = element.querySelector('input[type="checkbox"]');
      if (!checkbox) return;
      checkbox.addEventListener('change', async () => {
        checkbox.disabled = true;
        try {
          const remote = await api('/user/task', {
            method: 'POST',
            body: JSON.stringify({ taskId: id, completed: checkbox.checked }),
          });
          applyServerState(remote);
          refreshCounters();
          placeTask(element, checkbox.checked);
          renderPool();
          showMessage(checkbox.checked ? 'Task completed!' : 'Task moved back to pending');
        } catch (error) {
          checkbox.checked = !checkbox.checked;
          showMessage(error.message, true);
        } finally {
          checkbox.disabled = false;
        }
      });
    }

    document.querySelectorAll('[data-task-id]').forEach(element => {
      const id = element.dataset.taskId;
      placeTask(element, Boolean(state.tasks[id]));
      bindTask(element);
    });

    Object.entries(state.tasks).forEach(([id, completed]) => {
      if (document.querySelector(`[data-task-id="${id}"]`) || !availableTasks[id]) return;
      const taskElement = document.createElement('li');
      taskElement.dataset.taskId = id;
      taskElement.innerHTML = `<label><input type="checkbox"> ${availableTasks[id].title}</label>`;
      placeTask(taskElement, Boolean(completed));
      bindTask(taskElement);
    });

    const pool = document.querySelector('#task-pool');
    const poolList = document.querySelector('#pool-list');

    function renderPool() {
      if (!poolList) return;
      poolList.innerHTML = '';
      Object.entries(availableTasks).forEach(([id, task]) => {
        const alreadyAdded = [...document.querySelectorAll('[data-task-id]')]
          .some(element => element.dataset.taskId === id);
        const li = document.createElement('li');
        li.innerHTML = `<span>${task.title}</span>`;
        const button = document.createElement('button');
        button.className = 'add-btn';
        button.textContent = state.tasks[id] === true ? 'Completed' : 'Add';
        button.disabled = state.tasks[id] === true || alreadyAdded || countActiveTasks() >= 5;
        button.addEventListener('click', async () => {
          if (countActiveTasks() >= 5) {
            showMessage('Maximum 5 active tasks allowed', true);
            return;
          }
          button.disabled = true;
          try {
            const remote = await api('/user/task', {
              method: 'POST',
              body: JSON.stringify({ taskId: id, completed: false }),
            });
            applyServerState(remote);
            const taskElement = document.createElement('li');
            taskElement.dataset.taskId = id;
            taskElement.innerHTML = `<label><input type="checkbox"> ${task.title}</label>`;
            pendingList?.appendChild(taskElement);
            bindTask(taskElement);
            renderPool();
            showMessage('Task added');
          } catch (error) {
            showMessage(error.message, true);
            button.disabled = false;
          }
        });
        li.appendChild(button);
        poolList.appendChild(li);
      });
    }

    document.querySelector('#add-task-btn')?.addEventListener('click', () => {
      renderPool();
      pool?.classList.remove('hidden');
      pool?.setAttribute('aria-hidden', 'false');
    });
    document.querySelector('#close-pool')?.addEventListener('click', () => {
      pool?.classList.add('hidden');
      pool?.setAttribute('aria-hidden', 'true');
    });

    document.querySelectorAll('[data-buy-id]').forEach(button => {
      button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          const remote = await api('/user/purchase', {
            method: 'POST',
            body: JSON.stringify({ itemId: button.dataset.buyId }),
          });
          applyServerState(remote);
          refreshCounters();
          const original = button.textContent;
          button.textContent = 'Bought ✓';
          showMessage('Purchase successful!');
          window.setTimeout(() => { button.textContent = original; }, 900);
        } catch (error) {
          showMessage(error.status === 409 ? 'Not enough coins' : error.message, true);
        } finally {
          button.disabled = false;
        }
      });
    });
  });

  window.BeBetter = { getState: () => state, refreshCounters };
})();

/*
# sourceURL=app.js
*/
