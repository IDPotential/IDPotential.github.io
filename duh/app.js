(function () {
  'use strict';

  const FIREBASE_CONFIG = {
    apiKey: 'AIzaSyBFkAON3s4BazPkQoz-sBJs9bIjSagJB80',
    authDomain: 'id-potential.firebaseapp.com',
    projectId: 'id-potential',
    storageBucket: 'id-potential.firebasestorage.app',
    messagingSenderId: '583337444864',
    appId: '1:583337444864:web:0d704e03712d3411d2fae5'
  };

  const COURSE_BLOCKS = [
    {
      id: 'b1',
      title: 'Блок 1. Тело и Поле',
      subtitle: 'Модули 1–2 · Фундамент проводимости, заземление, чакры и дыхание',
      icon: '🫀',
      modules: ['m1', 'm2']
    },
    {
      id: 'b2',
      title: 'Блок 2. Четыре канала восприятия',
      subtitle: 'Модули 3–6 · Ясночувствование, ясновидение, яснознание, яснослышание',
      icon: '🌊',
      modules: ['m3', 'm4', 'm5', 'm6']
    },
    {
      id: 'b3',
      title: 'Блок 3. Исцеление и саморегуляция',
      subtitle: 'Модули 7–8 · Исцеление, болезнь как процесс, 4 уровня, чек-лист',
      icon: '✨',
      modules: ['m7', 'm8']
    },
    {
      id: 'b4',
      title: 'Блок 4. Курс по ченнелингу',
      subtitle: 'Отдельный блок (Модуль 9) · Потоковое восприятие, дискернмент, письмо, этика',
      icon: '🔮',
      modules: ['m9']
    }
  ];

  // Assign blockId to each module
  (window.COURSE_MODULES || []).forEach((m) => {
    if (!m.blockId) {
      if (m.number <= 2) m.blockId = 'b1';
      else if (m.number <= 6) m.blockId = 'b2';
      else if (m.number <= 8) m.blockId = 'b3';
      else m.blockId = 'b4';
    }
  });

  const defaultProgress = {
    theme: 'dark',
    sound: true,
    completedLessons: {},
    completedPractices: {},
    lessonNotes: {},
    quizScores: {},
    diagnosticResult: null,
    checklistMode: 'short',
    checklistHistory: {},
    labLogs: [],
    openModules: { m1: true },
    currentView: 'home',
    currentLessonId: null,
    currentModuleId: null,
    updatedAtMs: 0
  };

  let state = structuredClone(defaultProgress);
  let fbAuth = null;
  let fbDb = null;
  let currentUser = null;
  let accessInfo = {
    allowed: false,
    isAdmin: false,
    displayName: 'Пользователь',
    unlockedBlocks: new Set(['b1', 'b2', 'b3', 'b4'])
  };

  let activeTimer = null;
  let breathLoop = null;
  let tratakaTimer = null;
  let cloudSaveTimer = null;
  let appInitialized = false;

  function storageKey() {
    return currentUser ? `tr_duh_progress_v2_${currentUser.uid}` : 'tr_duh_progress_guest';
  }

  function loadLocalProgress() {
    try {
      const raw = localStorage.getItem(storageKey());
      if (!raw) return null;
      return Object.assign(structuredClone(defaultProgress), JSON.parse(raw));
    } catch {
      return null;
    }
  }

  function setSyncBadge(status) {
    const el = document.getElementById('syncStatus');
    if (!el) return;
    if (status === 'saving') {
      el.textContent = '⏳ Сохр...';
      el.classList.add('saving');
    } else if (status === 'error') {
      el.textContent = '⚠️ Локально';
      el.classList.add('saving');
    } else {
      el.textContent = '☁️ Сохранено';
      el.classList.remove('saving');
    }
  }

  function saveState(immediateCloud = false) {
    state.updatedAtMs = Date.now();
    try {
      localStorage.setItem(storageKey(), JSON.stringify(state));
    } catch (_) {}

    if (!currentUser || !fbDb) return;
    setSyncBadge('saving');
    clearTimeout(cloudSaveTimer);
    const delay = immediateCloud ? 100 : 1100;
    cloudSaveTimer = setTimeout(async () => {
      try {
        await fbDb
          .collection('users')
          .doc(currentUser.uid)
          .set({ duhProgress: state }, { merge: true });
        setSyncBadge('saved');
      } catch (e) {
        console.warn('Firestore duhProgress save error:', e);
        setSyncBadge('error');
      }
    }, delay);
  }

  function mergeProgress(localP, cloudP) {
    if (!localP && !cloudP) return structuredClone(defaultProgress);
    if (!cloudP) return Object.assign(structuredClone(defaultProgress), localP);
    if (!localP) return Object.assign(structuredClone(defaultProgress), cloudP);

    const newer = (cloudP.updatedAtMs || 0) >= (localP.updatedAtMs || 0) ? cloudP : localP;
    const older = newer === cloudP ? localP : cloudP;

    return {
      ...structuredClone(defaultProgress),
      ...older,
      ...newer,
      completedLessons: { ...(older.completedLessons || {}), ...(newer.completedLessons || {}) },
      completedPractices: { ...(older.completedPractices || {}), ...(newer.completedPractices || {}) },
      lessonNotes: { ...(older.lessonNotes || {}), ...(newer.lessonNotes || {}) },
      quizScores: { ...(older.quizScores || {}), ...(newer.quizScores || {}) },
      checklistHistory: { ...(older.checklistHistory || {}), ...(newer.checklistHistory || {}) },
      labLogs: (newer.labLogs && newer.labLogs.length >= (older.labLogs || []).length)
        ? newer.labLogs
        : (older.labLogs || [])
    };
  }

  function isBlockUnlocked(blockId) {
    if (accessInfo.isAdmin) return true;
    return accessInfo.unlockedBlocks.has(blockId);
  }

  function isModuleUnlocked(mod) {
    return isBlockUnlocked(mod.blockId);
  }

  function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 2500);
  }

  function playBowl(freq = 432, duration = 2.0) {
    if (!state.sound) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      [1, 2.756, 5.404].forEach((mult, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq * mult, now);
        const amp = idx === 0 ? 0.14 : idx === 1 ? 0.045 : 0.018;
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(amp, now + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + duration / (idx + 1));
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + duration);
      });
    } catch (_) {}
  }

  function getAllLessons() {
    const list = [];
    window.COURSE_MODULES.forEach((m) => {
      m.lessons.forEach((l) => list.push({ module: m, lesson: l }));
    });
    return list;
  }

  function getUnlockedLessons() {
    return getAllLessons().filter((x) => isModuleUnlocked(x.module));
  }

  function findLesson(lessonId) {
    return getAllLessons().find((x) => x.lesson.id === lessonId) || null;
  }

  function findModule(moduleId) {
    return window.COURSE_MODULES.find((m) => m.id === moduleId) || null;
  }

  function calcChecklistStreak() {
    const hist = state.checklistHistory || {};
    let streak = 0;
    const d = new Date();
    for (let i = 0; i < 365; i++) {
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const dayRec = hist[key];
      const hasAny =
        dayRec &&
        (Object.values(dayRec.short || {}).some(Boolean) ||
          Object.values(dayRec.full || {}).some(Boolean));
      if (hasAny) streak++;
      else if (i > 0) break;
      d.setDate(d.getDate() - 1);
    }
    return streak;
  }

  function stopBackgroundTimers() {
    if (activeTimer) { clearInterval(activeTimer); activeTimer = null; }
    if (breathLoop) { clearTimeout(breathLoop.timeout); clearInterval(breathLoop.tick); breathLoop = null; }
    if (tratakaTimer) { clearInterval(tratakaTimer); tratakaTimer = null; }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatTime(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  // ==================== FIREBASE AUTH GATE ====================
  function showGate(mode, msg) {
    const gate = document.getElementById('authGate');
    const shell = document.getElementById('appShell');
    if (mode === 'granted') {
      gate.style.display = 'none';
      shell.style.display = 'flex';
      bootCourseApp();
      return;
    }
    shell.style.display = 'none';
    gate.style.display = 'flex';
    document.getElementById('authChecking').style.display = mode === 'checking' ? 'block' : 'none';
    document.getElementById('authLogin').style.display = mode === 'login' ? 'block' : 'none';
    document.getElementById('authDenied').style.display = mode === 'denied' ? 'block' : 'none';
    if (mode === 'denied' && msg) {
      document.getElementById('authDeniedText').innerHTML = msg;
    }
  }

  function showAuthError(text) {
    const box = document.getElementById('authErrBox');
    if (!box) return;
    box.style.display = text ? 'block' : 'none';
    box.textContent = text || '';
  }

  function evaluateDuhAccess(userDoc) {
    const role = String(userDoc.role || 'user').toLowerCase();
    const pgmd = Number(userDoc.pgmd || 1);
    const isAdmin = role === 'admin' || pgmd >= 100;

    const tags = [
      ...(Array.isArray(userDoc.accessMarkers) ? userDoc.accessMarkers : []),
      ...(Array.isArray(userDoc.access_markers) ? userDoc.access_markers : []),
      ...(Array.isArray(userDoc.accessLevels) ? userDoc.accessLevels : [])
    ].map((x) => String(x).toLowerCase());

    const hasMarker = userDoc.hasDuhAccess === true || tags.includes('duh');
    const allowed = isAdmin || hasMarker;

    let unlockedBlocks;
    if (isAdmin) {
      unlockedBlocks = new Set(['b1', 'b2', 'b3', 'b4']);
    } else if (Array.isArray(userDoc.duhBlocks) && userDoc.duhBlocks.length > 0) {
      unlockedBlocks = new Set(userDoc.duhBlocks.map((x) => String(x).toLowerCase()));
    } else if (hasMarker) {
      unlockedBlocks = new Set(['b1', 'b2', 'b3', 'b4']);
    } else {
      unlockedBlocks = new Set();
    }

    return { allowed, isAdmin, role, pgmd, unlockedBlocks };
  }

  async function initAuth() {
    if (typeof firebase === 'undefined') {
      showGate('denied', 'Не удалось загрузить модуль авторизации Firebase. Проверьте интернет и обновите страницу.');
      return;
    }
    if (!firebase.apps.length) {
      firebase.initializeApp(FIREBASE_CONFIG);
    }
    fbAuth = firebase.auth();
    fbDb = firebase.firestore();

    document.getElementById('emailLoginForm').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      showAuthError('');
      const email = document.getElementById('authEmail').value.trim();
      const pass = document.getElementById('authPass').value;
      const btn = document.getElementById('authSubmitBtn');
      btn.disabled = true;
      btn.textContent = 'Вход…';
      try {
        await fbAuth.signInWithEmailAndPassword(email, pass);
      } catch (err) {
        showAuthError('Ошибка входа: ' + (err && err.message ? err.message : 'проверьте email и пароль'));
      } finally {
        btn.disabled = false;
        btn.textContent = 'Войти по Email и паролю';
      }
    });

    document.getElementById('googleLoginBtn').addEventListener('click', async () => {
      showAuthError('');
      try {
        await fbAuth.signInWithPopup(new firebase.auth.GoogleAuthProvider());
      } catch (err) {
        showAuthError('Не удалось войти через Google: ' + (err && err.message ? err.message : 'повторите попытку'));
      }
    });

    const doSignOut = async () => {
      stopBackgroundTimers();
      try { await fbAuth.signOut(); } catch (_) {}
      currentUser = null;
      showGate('login');
    };
    document.getElementById('deniedSignOutBtn').addEventListener('click', doSignOut);
    document.getElementById('signOutBtn').addEventListener('click', doSignOut);

    showGate('checking');
    fbAuth.onAuthStateChanged(async (user) => {
      if (!user) {
        currentUser = null;
        showGate('login');
        return;
      }
      currentUser = user;
      showGate('checking');
      try {
        const snap = await fbDb.collection('users').doc(user.uid).get();
        let d = snap.exists ? (snap.data() || {}) : {};

        // Merge linked Telegram/site docs (same as /introsfera and /neuro)
        const mergeDoc = (base, extra) => {
          if (!extra) return base;
          const m1 = [...(base.accessMarkers || []), ...(base.access_markers || []), ...(base.accessLevels || [])];
          const m2 = [...(extra.accessMarkers || []), ...(extra.access_markers || []), ...(extra.accessLevels || [])];
          const b1 = Array.isArray(base.duhBlocks) ? base.duhBlocks : [];
          const b2 = Array.isArray(extra.duhBlocks) ? extra.duhBlocks : [];
          return {
            ...base,
            ...extra,
            role: (String(base.role || '').toLowerCase() === 'admin' || String(extra.role || '').toLowerCase() === 'admin')
              ? 'admin'
              : (extra.role || base.role || 'user'),
            pgmd: Math.max(Number(base.pgmd || 1), Number(extra.pgmd || 1)),
            hasDuhAccess: base.hasDuhAccess === true || extra.hasDuhAccess === true,
            duhBlocks: (b1.length || b2.length) ? Array.from(new Set([...b1, ...b2])) : undefined,
            accessMarkers: Array.from(new Set([...m1, ...m2].map((x) => String(x).toLowerCase()))),
            duhProgress: base.duhProgress || extra.duhProgress
          };
        };

        const cands = [d.linked_uid, d.telegram_id]
          .map((v) => (v ? String(v).trim() : ''))
          .filter((v) => v && v !== user.uid);
        for (const cid of Array.from(new Set(cands))) {
          try {
            const lSnap = await fbDb.collection('users').doc(cid).get();
            if (lSnap.exists) d = mergeDoc(d, lSnap.data() || {});
          } catch (_) {}
        }

        const displayName = d.name || d.first_name || user.displayName || user.email || 'Пользователь';
        const evalRes = evaluateDuhAccess(d);
        accessInfo = { ...evalRes, displayName };

        if (!evalRes.allowed) {
          const safe = escapeHtml(displayName);
          showGate(
            'denied',
            `Вы вошли как <b>${safe}</b> (роль: <code>${evalRes.role}</code>, уровень: <code>${evalRes.pgmd}</code>).<br/><br/>` +
            `У вашего аккаунта пока не включена отметка доступа <b>«✨ Духовный гид (duh)»</b> в админ-панели <code>territory.website</code>.`
          );
          return;
        }

        // Load and merge user's personal progress (Firestore + localStorage)
        const localP = loadLocalProgress();
        const cloudP = d.duhProgress || null;
        state = mergeProgress(localP, cloudP);
        setSyncBadge('saved');
        document.getElementById('sidebarUserLabel').textContent =
          (evalRes.isAdmin ? '👑 ' : '✦ ') + displayName;

        showGate('granted');
      } catch (err) {
        console.error(err);
        showGate('denied', 'Не удалось проверить права доступа в Firestore. Обновите страницу или войдите заново.');
      }
    });
  }

  // ==================== SIDEBAR & NAVIGATION ====================
  function renderSidebar() {
    const unlocked = getUnlockedLessons();
    const doneCount = unlocked.filter((x) => state.completedLessons[x.lesson.id]).length;
    const pct = unlocked.length ? Math.round((doneCount / unlocked.length) * 100) : 0;

    document.getElementById('overallPct').textContent = `${pct}%`;
    document.getElementById('overallBar').style.width = `${pct}%`;
    document.getElementById('overallCount').textContent = `${doneCount} из ${unlocked.length} доступных уроков`;
    document.getElementById('streakBadge').textContent = `🔥 ${calcChecklistStreak()} дн.`;

    document.querySelectorAll('.nav-item[data-view]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === state.currentView);
    });

    // Mobile bottom nav active sync
    document.querySelectorAll('.mbn-item').forEach((btn) => {
      const target = btn.dataset.mbn;
      const active =
        (target === 'currentLesson' && state.currentView === 'lesson') ||
        target === state.currentView;
      btn.classList.toggle('active', active);
    });

    const container = document.getElementById('moduleNavList');
    container.innerHTML = '';

    window.COURSE_MODULES.forEach((mod) => {
      const unlockedMod = isModuleUnlocked(mod);
      const modDone = mod.lessons.filter((l) => state.completedLessons[l.id]).length;
      const isAllDone = modDone === mod.lessons.length;
      const isOpen = !!state.openModules[mod.id] && unlockedMod;

      const acc = document.createElement('div');
      acc.className = `mod-acc${isOpen ? ' open' : ''}`;

      const head = document.createElement('button');
      head.className = `mod-acc-head${state.currentModuleId === mod.id && state.currentView === 'module' ? ' active-mod' : ''}${!unlockedMod ? ' locked' : ''}`;
      head.innerHTML = `
        <span class="mod-acc-left">
          <span>${unlockedMod ? mod.icon : '🔒'}</span>
          <span class="mod-acc-title">${mod.number}. ${mod.shortTitle}</span>
        </span>
        <span class="mod-badge${!unlockedMod ? ' lock' : (isAllDone ? ' done' : '')}">
          ${unlockedMod ? `${modDone}/${mod.lessons.length}` : 'Закрыт'}
        </span>
      `;
      head.addEventListener('click', () => {
        if (!unlockedMod) {
          navigate('module', { moduleId: mod.id });
          return;
        }
        state.openModules[mod.id] = !state.openModules[mod.id];
        saveState();
        renderSidebar();
      });

      const list = document.createElement('div');
      list.className = 'mod-lessons';

      if (unlockedMod) {
        const overviewBtn = document.createElement('button');
        overviewBtn.className = `lesson-nav-btn${state.currentView === 'module' && state.currentModuleId === mod.id ? ' active' : ''}`;
        overviewBtn.innerHTML = `<span class="l-dot">◈</span><span>Обзор и тест модуля</span>`;
        overviewBtn.addEventListener('click', () => navigate('module', { moduleId: mod.id }));
        list.appendChild(overviewBtn);

        mod.lessons.forEach((l) => {
          const done = !!state.completedLessons[l.id];
          const btn = document.createElement('button');
          btn.className = `lesson-nav-btn${done ? ' done' : ''}${state.currentView === 'lesson' && state.currentLessonId === l.id ? ' active' : ''}`;
          btn.innerHTML = `<span class="l-dot">${done ? '✓' : '○'}</span><span>${l.title}</span>`;
          btn.addEventListener('click', () => navigate('lesson', { lessonId: l.id }));
          list.appendChild(btn);
        });
      }

      acc.appendChild(head);
      acc.appendChild(list);
      container.appendChild(acc);
    });
  }

  function applyThemeAndSound() {
    document.documentElement.setAttribute('data-theme', state.theme);
    document.getElementById('themeToggleBtn').textContent = state.theme === 'dark' ? '☀️' : '🌙';
    document.getElementById('soundToggleBtn').textContent = state.sound ? '🔔' : '🔕';
  }

  function closeMobileSidebar() {
    document.getElementById('sidebar').classList.remove('open');
    document.getElementById('sidebarBackdrop').classList.remove('show');
  }

  function navigate(view, opts = {}) {
    stopBackgroundTimers();
    state.currentView = view;
    if (opts.lessonId) {
      state.currentLessonId = opts.lessonId;
      const found = findLesson(opts.lessonId);
      if (found) {
        state.currentModuleId = found.module.id;
        state.openModules[found.module.id] = true;
      }
    }
    if (opts.moduleId) {
      state.currentModuleId = opts.moduleId;
      state.openModules[opts.moduleId] = true;
    }
    saveState();
    closeMobileSidebar();
    renderSidebar();
    renderMain();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function setBreadcrumb(text) {
    document.getElementById('breadcrumb').textContent = text;
  }

  function renderLockedBlock(main, blockId) {
    const blk = COURSE_BLOCKS.find((b) => b.id === blockId) || COURSE_BLOCKS[0];
    setBreadcrumb(`🔒 ${blk.title}`);
    main.innerHTML = `
      <div class="card locked-card">
        <div style="font-size:44px; margin-bottom:10px;">🔒</div>
        <h2>${blk.title} пока закрыт</h2>
        <p class="subtitle" style="max-width:520px; margin:0 auto 18px;">
          ${blk.subtitle}.<br/><br/>
          Чтобы открыть доступ к этому блоку, обратитесь к администратору <strong>Территории Развития</strong> — доступ включается мгновенно в вашем профиле.
        </p>
        <div class="btn-row" style="justify-content:center;">
          <button class="btn btn-primary" id="backFromLockBtn">← Вернуться к доступным блокам</button>
        </div>
      </div>
    `;
    document.getElementById('backFromLockBtn').addEventListener('click', () => navigate('home'));
  }

  // ==================== VIEWS ====================
  function renderMain() {
    const main = document.getElementById('mainContent');
    switch (state.currentView) {
      case 'home': renderHome(main); break;
      case 'module': renderModuleView(main, state.currentModuleId || 'm1'); break;
      case 'lesson': renderLessonView(main, state.currentLessonId || '1.1'); break;
      case 'diagnostic': renderDiagnosticView(main); break;
      case 'breath': renderBreathView(main); break;
      case 'lab': renderLabView(main); break;
      case 'checklist': renderChecklistView(main); break;
      case 'journal': renderJournalView(main); break;
      case 'parting': renderPartingView(main); break;
      default: renderHome(main);
    }
  }

  function renderHome(main) {
    setBreadcrumb('Обзор и блоки курса');
    const unlocked = getUnlockedLessons();
    const doneLessons = unlocked.filter((x) => state.completedLessons[x.lesson.id]).length;
    const donePractices = unlocked.filter((x) => state.completedPractices[x.lesson.id]).length;
    const notesCount = Object.values(state.lessonNotes).filter((v) => v && v.trim()).length + (state.labLogs || []).length;
    const nextLesson = unlocked.find((x) => !state.completedLessons[x.lesson.id]) || unlocked[0];

    main.innerHTML = `
      <div class="card hero-card">
        <div class="eyebrow">✦ Духовный гид · Личный тренажёр (${escapeHtml(accessInfo.displayName)})</div>
        <h1>Раскрытие внутренних каналов восприятия и Ченнелинг</h1>
        <p class="subtitle">
          Ваш прогресс, заметки, тесты и чек-лист автоматически синхронизируются с аккаунтом <strong>territory.website</strong> — занимайтесь удобно и с телефона, и с компьютера.
        </p>
        <div class="btn-row">
          ${nextLesson ? `<button class="btn btn-primary" id="continueBtn">▶ ${doneLessons > 0 ? `Продолжить: Урок ${nextLesson.lesson.id}` : `Начать: Урок ${nextLesson.lesson.id}`}</button>` : ''}
          <button class="btn btn-teal" id="goDiagBtn">🧭 Диагностика каналов</button>
          <button class="btn btn-purple" id="goChanBtn">🔮 Блок «Ченнелинг»</button>
        </div>
      </div>

      <div class="grid-4" style="margin-bottom: 20px;">
        <div class="stat-box">
          <div class="stat-val">${doneLessons}/${unlocked.length}</div>
          <div class="stat-label">Уроков пройдено</div>
        </div>
        <div class="stat-box">
          <div class="stat-val">${donePractices}</div>
          <div class="stat-label">Практик выполнено</div>
        </div>
        <div class="stat-box">
          <div class="stat-val">${notesCount}</div>
          <div class="stat-label">Записей в дневнике</div>
        </div>
        <div class="stat-box">
          <div class="stat-val">🔥 ${calcChecklistStreak()}</div>
          <div class="stat-label">Серия дней</div>
        </div>
      </div>

      <h2>Блоки программы (4 блока · 9 модулей)</h2>
      <div class="grid-2" id="blocksGrid" style="margin-bottom:22px;"></div>

      <h2>Все модули курса</h2>
      <div class="grid-2" id="homeModuleGrid"></div>
    `;

    if (nextLesson) {
      document.getElementById('continueBtn').addEventListener('click', () =>
        navigate('lesson', { lessonId: nextLesson.lesson.id })
      );
    }
    document.getElementById('goDiagBtn').addEventListener('click', () => navigate('diagnostic'));
    document.getElementById('goChanBtn').addEventListener('click', () => navigate('module', { moduleId: 'm9' }));

    const blocksGrid = document.getElementById('blocksGrid');
    COURSE_BLOCKS.forEach((blk) => {
      const open = isBlockUnlocked(blk.id);
      const blkMods = window.COURSE_MODULES.filter((m) => m.blockId === blk.id);
      const totalL = blkMods.reduce((s, m) => s + m.lessons.length, 0);
      const doneL = blkMods.reduce((s, m) => s + m.lessons.filter((l) => state.completedLessons[l.id]).length, 0);
      const pct = totalL ? Math.round((doneL / totalL) * 100) : 0;

      const card = document.createElement('div');
      card.className = `card module-card${blk.id === 'b4' ? ' channeling-card' : ''}${!open ? ' locked' : ''}`;
      card.innerHTML = `
        <div>
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px;">
            <span class="eyebrow" style="margin:0;">${blk.icon} ${blk.id.toUpperCase()}</span>
            <span class="mod-badge${open ? ' done' : ' lock'}">${open ? '✓ Открыт' : '🔒 Закрыт'}</span>
          </div>
          <h3>${blk.title}</h3>
          <p style="font-size:13.5px; color:var(--text-muted); margin-bottom:12px;">${blk.subtitle}</p>
        </div>
        <div>
          <div class="progress-row" style="font-size:12px; color:var(--text-muted);">
            <span>${doneL} / ${totalL} уроков</span>
            <span>${pct}%</span>
          </div>
          <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
        </div>
      `;
      card.addEventListener('click', () => navigate('module', { moduleId: blk.modules[0] }));
      blocksGrid.appendChild(card);
    });

    const grid = document.getElementById('homeModuleGrid');
    window.COURSE_MODULES.forEach((mod) => {
      const open = isModuleUnlocked(mod);
      const done = mod.lessons.filter((l) => state.completedLessons[l.id]).length;
      const pct = Math.round((done / mod.lessons.length) * 100);
      const card = document.createElement('div');
      card.className = `card module-card${mod.blockId === 'b4' ? ' channeling-card' : ''}${!open ? ' locked' : ''}`;
      card.innerHTML = `
        <div>
          <div class="eyebrow">${open ? mod.icon : '🔒'} ${mod.stage}</div>
          <h3>${mod.title}</h3>
          <p style="font-size:13.5px; color:var(--text-muted); margin-bottom:12px;">${mod.description}</p>
        </div>
        <div>
          <div class="progress-row" style="font-size:12px; color:var(--text-muted);">
            <span>${open ? `${done} из ${mod.lessons.length} уроков` : 'Блок закрыт'}</span>
            <span>${open ? `${pct}%` : '🔒'}</span>
          </div>
          <div class="progress-bar"><div class="progress-fill" style="width:${open ? pct : 0}%"></div></div>
        </div>
      `;
      card.addEventListener('click', () => navigate('module', { moduleId: mod.id }));
      grid.appendChild(card);
    });
  }

  function renderModuleView(main, moduleId) {
    const mod = findModule(moduleId) || window.COURSE_MODULES[0];
    if (!isModuleUnlocked(mod)) {
      renderLockedBlock(main, mod.blockId);
      return;
    }

    setBreadcrumb(mod.shortTitle);
    const done = mod.lessons.filter((l) => state.completedLessons[l.id]).length;

    main.innerHTML = `
      <div class="card ${mod.blockId === 'b4' ? 'channeling-card' : 'hero-card'}">
        <div class="eyebrow">${mod.icon} ${mod.stage}</div>
        <h1>${mod.title}</h1>
        <p class="subtitle">${mod.description}</p>
        <div class="btn-row">
          <button class="btn btn-primary" id="startModBtn">▶ Открыть Урок ${mod.lessons[0].id}</button>
          <span class="pill-btn" style="cursor:default;">Пройдено: ${done} / ${mod.lessons.length}</span>
        </div>
      </div>

      ${(mod.number >= 7) ? `
        <div class="disclaimer-box">
          <strong>Бережный принцип:</strong> практики осознанности, саморегуляции и потокового восприятия поддерживают внутреннюю ясность и восстановление, но не заменяют медицинскую диагностику и лечение у врача.
        </div>
      ` : ''}

      <div class="card">
        <h2>Уроки модуля</h2>
        <div id="modLessonsList"></div>
      </div>

      <div class="card">
        <h2>Самопроверка по Модулю ${mod.number}</h2>
        <div id="modQuizBody"></div>
      </div>
    `;

    document.getElementById('startModBtn').addEventListener('click', () =>
      navigate('lesson', { lessonId: mod.lessons[0].id })
    );

    const listEl = document.getElementById('modLessonsList');
    mod.lessons.forEach((l) => {
      const isDone = !!state.completedLessons[l.id];
      const isPracDone = !!state.completedPractices[l.id];
      const row = document.createElement('div');
      row.className = 'step-item';
      row.style.justifyContent = 'space-between';
      row.style.alignItems = 'center';
      row.innerHTML = `
        <div style="display:flex; gap:10px; align-items:flex-start;">
          <span style="color:${isDone ? 'var(--green)' : 'var(--text-muted)'}; font-weight:700;">${isDone ? '✓' : '○'}</span>
          <div>
            <div style="font-weight:600; font-size:15px;">${l.title}</div>
            <div style="font-size:13px; color:var(--text-muted);">${l.goal}</div>
          </div>
        </div>
        <div style="display:flex; gap:6px; align-items:center; flex-shrink:0;">
          ${isPracDone ? '<span class="mod-badge done">✓</span>' : ''}
          <span class="mod-badge">${l.duration}</span>
        </div>
      `;
      row.addEventListener('click', () => navigate('lesson', { lessonId: l.id }));
      listEl.appendChild(row);
    });

    renderQuiz(document.getElementById('modQuizBody'), mod);
  }

  function renderQuiz(container, mod) {
    container.innerHTML = '';
    let answered = 0;
    let correctCount = 0;

    mod.quiz.forEach((item, qIdx) => {
      const qBox = document.createElement('div');
      qBox.className = 'quiz-q';
      qBox.innerHTML = `<div style="font-weight:600; margin-bottom:6px;">${qIdx + 1}. ${item.q}</div>`;

      const expEl = document.createElement('div');
      expEl.className = 'quiz-exp';
      expEl.style.display = 'none';
      expEl.textContent = item.explanation;

      let locked = false;
      item.options.forEach((optText, oIdx) => {
        const btn = document.createElement('button');
        btn.className = 'quiz-opt';
        btn.textContent = optText;
        btn.addEventListener('click', () => {
          if (locked) return;
          locked = true;
          answered++;
          if (oIdx === item.correct) {
            btn.classList.add('correct');
            correctCount++;
          } else {
            btn.classList.add('wrong');
            qBox.querySelectorAll('.quiz-opt')[item.correct].classList.add('correct');
          }
          expEl.style.display = 'block';
          if (answered === mod.quiz.length) {
            state.quizScores[mod.id] = { score: correctCount, total: mod.quiz.length };
            saveState(true);
            showToast(`Тест завершён: ${correctCount} из ${mod.quiz.length}`);
          }
        });
        qBox.appendChild(btn);
      });
      qBox.appendChild(expEl);
      container.appendChild(qBox);
    });
  }

  function renderLessonView(main, lessonId) {
    const found = findLesson(lessonId) || getUnlockedLessons()[0] || getAllLessons()[0];
    const { module: mod, lesson } = found;
    if (!isModuleUnlocked(mod)) {
      renderLockedBlock(main, mod.blockId);
      return;
    }

    const unlocked = getUnlockedLessons();
    const idx = unlocked.findIndex((x) => x.lesson.id === lesson.id);
    const prev = idx > 0 ? unlocked[idx - 1] : null;
    const next = idx < unlocked.length - 1 ? unlocked[idx + 1] : null;

    setBreadcrumb(`Модуль ${mod.number} · Урок ${lesson.id}`);

    const isDone = !!state.completedLessons[lesson.id];
    const isPracDone = !!state.completedPractices[lesson.id];
    const noteVal = state.lessonNotes[lesson.id] || '';

    const sectionsHtml = lesson.sections
      .map((s) => `<div class="theory-section"><h3>${escapeHtml(s.heading)}</h3><p>${escapeHtml(s.body)}</p></div>`)
      .join('');

    const stepsHtml = lesson.practice.steps
      .map(
        (st, i) => `
        <li class="step-item">
          <input type="checkbox" id="pstep_${i}" />
          <label for="pstep_${i}" style="cursor:pointer;"><span>${escapeHtml(st)}</span></label>
        </li>`
      )
      .join('');

    main.innerHTML = `
      <div class="card">
        <div class="eyebrow">${mod.icon} ${mod.shortTitle} · ⏱ ${lesson.duration}</div>
        <h1>${escapeHtml(lesson.title)}</h1>
        <p class="subtitle"><strong>Цель урока:</strong> ${escapeHtml(lesson.goal)}</p>

        <div class="thesis-box">
          <strong>Ключевой тезис:</strong> ${escapeHtml(lesson.keyThesis)}
        </div>

        ${sectionsHtml}
      </div>

      <div class="card practice-card">
        <div class="eyebrow" style="color:var(--teal);">🧘 Практика урока</div>
        <h2>${escapeHtml(lesson.practice.title)}</h2>

        <div class="timer-box">
          <div>
            <div style="font-size:11.5px; color:var(--text-muted); text-transform:uppercase;">Таймер практики</div>
            <div id="lessonTimerDisplay" class="timer-display">${formatTime(lesson.practice.durationSec)}</div>
          </div>
          <div class="btn-row" style="margin-top:0;">
            <button class="btn btn-sm" id="timerMinusBtn">−1м</button>
            <button class="btn btn-sm" id="timerPlusBtn">+1м</button>
            <button class="btn btn-teal" id="timerToggleBtn">▶ Старт</button>
            <button class="btn btn-sm" id="timerResetBtn">↺</button>
          </div>
        </div>

        <ul class="step-list" id="practiceStepsList">${stepsHtml}</ul>

        <div class="btn-row" style="margin-top:16px;">
          <button class="btn ${isPracDone ? 'btn-success' : 'btn-teal'} btn-full" id="markPracticeBtn">
            ${isPracDone ? '✓ Практика выполнена' : '○ Отметить практику выполненной'}
          </button>
        </div>
      </div>

      <div class="card">
        <div class="eyebrow">📓 Рефлексия (синхронизируется с аккаунтом)</div>
        <p style="margin-top:0; font-weight:500;">${escapeHtml(lesson.reflectionPrompt)}</p>
        <textarea id="lessonNoteInput" class="journal-input" placeholder="Запишите ощущения, образы или инсайты...">${escapeHtml(noteVal)}</textarea>
        <div id="noteSavedHint" class="saved-hint"></div>
      </div>

      <div class="lesson-footer">
        ${prev ? `<button class="btn" id="prevLessonBtn">← Урок ${prev.lesson.id}</button>` : `<button class="btn" id="backHomeBtn">← Карта курса</button>`}
        <div class="btn-row" style="margin-top:0;">
          <button class="btn ${isDone ? 'btn-success' : 'btn-primary'}" id="toggleLessonDoneBtn">
            ${isDone ? '✓ Пройден' : '✓ Завершить урок'}
          </button>
          ${next ? `<button class="btn" id="nextLessonBtn">Урок ${next.lesson.id} →</button>` : `<button class="btn btn-primary" id="goPartingBtn">К напутствию →</button>`}
        </div>
      </div>
    `;

    document.querySelectorAll('#practiceStepsList .step-item').forEach((li) => {
      const cb = li.querySelector('input');
      cb.addEventListener('change', () => li.classList.toggle('checked', cb.checked));
    });

    let totalSec = lesson.practice.durationSec;
    let remaining = totalSec;
    let running = false;
    const display = document.getElementById('lessonTimerDisplay');
    const toggleBtn = document.getElementById('timerToggleBtn');
    const updateTimerUI = () => { display.textContent = formatTime(remaining); };

    document.getElementById('timerMinusBtn').addEventListener('click', () => {
      if (running) return;
      totalSec = Math.max(60, totalSec - 60);
      remaining = totalSec;
      updateTimerUI();
    });
    document.getElementById('timerPlusBtn').addEventListener('click', () => {
      if (running) return;
      totalSec = Math.min(3600, totalSec + 60);
      remaining = totalSec;
      updateTimerUI();
    });
    document.getElementById('timerResetBtn').addEventListener('click', () => {
      clearInterval(activeTimer);
      activeTimer = null;
      running = false;
      remaining = totalSec;
      toggleBtn.textContent = '▶ Старт';
      updateTimerUI();
    });
    toggleBtn.addEventListener('click', () => {
      if (!running) {
        running = true;
        toggleBtn.textContent = '⏸ Пауза';
        playBowl(396, 1.4);
        activeTimer = setInterval(() => {
          remaining--;
          updateTimerUI();
          if (remaining <= 0) {
            clearInterval(activeTimer);
            activeTimer = null;
            running = false;
            toggleBtn.textContent = '▶ Старт';
            playBowl(528, 2.8);
            showToast('Практика завершена ✨');
          }
        }, 1000);
      } else {
        clearInterval(activeTimer);
        activeTimer = null;
        running = false;
        toggleBtn.textContent = '▶ Продолжить';
      }
    });

    document.getElementById('markPracticeBtn').addEventListener('click', () => {
      state.completedPractices[lesson.id] = !state.completedPractices[lesson.id];
      saveState(true);
      renderLessonView(main, lesson.id);
      if (state.completedPractices[lesson.id]) showToast('Практика отмечена выполненной ✨');
    });

    const noteEl = document.getElementById('lessonNoteInput');
    const hintEl = document.getElementById('noteSavedHint');
    let noteTimer = null;
    noteEl.addEventListener('input', () => {
      clearTimeout(noteTimer);
      noteTimer = setTimeout(() => {
        state.lessonNotes[lesson.id] = noteEl.value;
        saveState();
        hintEl.textContent = 'Сохранено в облачный дневник ✓';
      }, 450);
    });

    document.getElementById('toggleLessonDoneBtn').addEventListener('click', () => {
      state.completedLessons[lesson.id] = !state.completedLessons[lesson.id];
      saveState(true);
      renderSidebar();
      renderLessonView(main, lesson.id);
      if (state.completedLessons[lesson.id]) showToast(`Урок ${lesson.id} пройден ✓`);
    });

    if (prev) document.getElementById('prevLessonBtn').addEventListener('click', () => navigate('lesson', { lessonId: prev.lesson.id }));
    else document.getElementById('backHomeBtn').addEventListener('click', () => navigate('home'));
    if (next) document.getElementById('nextLessonBtn').addEventListener('click', () => navigate('lesson', { lessonId: next.lesson.id }));
    else document.getElementById('goPartingBtn').addEventListener('click', () => navigate('parting'));
  }

  // ==================== DIAGNOSTIC VIEW ====================
  function renderDiagnosticView(main) {
    setBreadcrumb('Диагностика 4 каналов');
    const res = state.diagnosticResult;

    main.innerHTML = `
      <div class="card hero-card">
        <div class="eyebrow">🧭 Самодиагностика</div>
        <h1>Ваш профиль 4 каналов восприятия</h1>
        <p class="subtitle">Ответьте на 6 вопросов, выбирая первую естественную реакцию.</p>
      </div>
      ${res ? renderDiagnosticResultCard(res) : ''}
      <div class="card">
        <h2>${res ? 'Пройти диагностику повторно' : 'Вопросы диагностики'}</h2>
        <div id="diagQuestionsWrap"></div>
        <div class="btn-row">
          <button class="btn btn-primary btn-full" id="calcDiagBtn">Показать мой профиль каналов</button>
        </div>
      </div>
    `;

    const answers = {};
    const wrap = document.getElementById('diagQuestionsWrap');
    window.DIAGNOSTIC_QUESTIONS.forEach((item, idx) => {
      const box = document.createElement('div');
      box.className = 'quiz-q';
      box.innerHTML = `<div style="font-weight:600; margin-bottom:8px;">${idx + 1}. ${item.q}</div>`;
      item.options.forEach((opt) => {
        const btn = document.createElement('button');
        btn.className = 'quiz-opt';
        btn.textContent = opt.text;
        btn.addEventListener('click', () => {
          answers[idx] = opt.channel;
          box.querySelectorAll('.quiz-opt').forEach((b) => b.classList.remove('correct'));
          btn.classList.add('correct');
        });
        box.appendChild(btn);
      });
      wrap.appendChild(box);
    });

    document.getElementById('calcDiagBtn').addEventListener('click', () => {
      if (Object.keys(answers).length < window.DIAGNOSTIC_QUESTIONS.length) {
        return showToast('Ответьте на все 6 вопросов');
      }
      const scores = { feel: 0, see: 0, know: 0, hear: 0 };
      Object.values(answers).forEach((ch) => scores[ch]++);
      state.diagnosticResult = { scores, date: todayStr() };
      saveState(true);
      showToast('Профиль сохранён в аккаунт ✨');
      renderDiagnosticView(main);
    });

    document.querySelectorAll('[data-open-mod]').forEach((b) => {
      b.addEventListener('click', () => navigate('module', { moduleId: b.dataset.openMod }));
    });
  }

  function renderDiagnosticResultCard(res) {
    const total = window.DIAGNOSTIC_QUESTIONS.length;
    const entries = Object.entries(res.scores).sort((a, b) => b[1] - a[1]);
    const topMeta = window.CHANNEL_META[entries[0][0]];
    const bars = entries
      .map(([k, val]) => {
        const meta = window.CHANNEL_META[k];
        const pct = Math.round((val / total) * 100);
        return `
          <div class="bar-row">
            <div class="bar-head"><span>${meta.icon} <strong>${meta.name}</strong></span><span>${val}/${total} (${pct}%)</span></div>
            <div class="bar-track"><div class="bar-fill" style="width:${Math.max(6, pct)}%; background:${meta.color};"></div></div>
          </div>`;
      })
      .join('');
    return `
      <div class="card">
        <div class="eyebrow">Ваш результат (${res.date})</div>
        <h2>Ведущий канал: ${topMeta.icon} ${topMeta.name}</h2>
        <p style="margin-bottom:16px;">${topMeta.desc}</p>
        ${bars}
        <div class="btn-row"><button class="btn btn-teal" data-open-mod="${topMeta.moduleId}">Перейти к модулю</button></div>
      </div>`;
  }

  // ==================== BREATH VIEW ====================
  function renderBreathView(main) {
    setBreadcrumb('Дыхательный тренажёр');
    let selectedId = window.BREATH_PROTOCOLS[0].id;

    main.innerHTML = `
      <div class="card hero-card">
        <div class="eyebrow">🫁 Регуляция нервной системы</div>
        <h1>Дыхательный тренажёр</h1>
        <p class="subtitle">Следуйте за движением сферы — 3 минуты выравнивают сердечный ритм и очищают внимание.</p>
      </div>
      <div class="card">
        <div class="tabs" id="breathTabs"></div>
        <p id="breathDesc" class="subtitle" style="margin-bottom:6px;"></p>
        <div class="breath-stage">
          <div class="breath-orb-wrap">
            <div class="breath-ring"></div>
            <div id="breathOrb" class="breath-orb">
              <div id="breathLabel" class="breath-phase-label">Готовы</div>
              <div id="breathSec" class="breath-phase-sec">—</div>
            </div>
          </div>
          <div id="breathCycles" style="font-size:13.5px; color:var(--text-muted); margin-bottom:14px;">Выполнено циклов: 0</div>
          <div class="btn-row" style="margin-top:0;">
            <button class="btn btn-primary" id="breathStartBtn">▶ Начать</button>
            <button class="btn" id="breathStopBtn">■ Стоп</button>
          </div>
        </div>
      </div>
    `;

    const tabsEl = document.getElementById('breathTabs');
    const descEl = document.getElementById('breathDesc');
    const orb = document.getElementById('breathOrb');
    const labelEl = document.getElementById('breathLabel');
    const secEl = document.getElementById('breathSec');
    const cyclesEl = document.getElementById('breathCycles');
    const getProto = () => window.BREATH_PROTOCOLS.find((p) => p.id === selectedId);

    function renderTabs() {
      tabsEl.innerHTML = '';
      window.BREATH_PROTOCOLS.forEach((p) => {
        const b = document.createElement('button');
        b.className = `tab-btn${p.id === selectedId ? ' active' : ''}`;
        b.textContent = p.name;
        b.addEventListener('click', () => { stopBreath(); selectedId = p.id; renderTabs(); });
        tabsEl.appendChild(b);
      });
      descEl.textContent = getProto().desc;
    }

    function stopBreath() {
      if (breathLoop) { clearTimeout(breathLoop.timeout); clearInterval(breathLoop.tick); breathLoop = null; }
      orb.style.transitionDuration = '0.5s';
      orb.style.transform = 'scale(1)';
      labelEl.textContent = 'Готовы';
      secEl.textContent = '—';
    }

    function startBreath() {
      stopBreath();
      const proto = getProto();
      let phaseIdx = 0;
      let cycles = 0;
      cyclesEl.textContent = 'Выполнено циклов: 0';
      playBowl(396, 1.4);

      function runPhase() {
        const ph = proto.phases[phaseIdx];
        labelEl.textContent = ph.label;
        orb.style.transitionDuration = `${ph.sec}s`;
        orb.style.transform = `scale(${ph.scale})`;
        let left = ph.sec;
        secEl.textContent = left.toFixed(left % 1 === 0 ? 0 : 1);

        const tick = setInterval(() => {
          left = Math.max(0, left - 0.5);
          secEl.textContent = left > 0 ? Math.ceil(left) : '';
        }, 500);

        const timeout = setTimeout(() => {
          clearInterval(tick);
          phaseIdx = (phaseIdx + 1) % proto.phases.length;
          if (phaseIdx === 0) {
            cycles++;
            cyclesEl.textContent = `Выполнено циклов: ${cycles}`;
          }
          runPhase();
        }, ph.sec * 1000);
        breathLoop = { timeout, tick };
      }
      runPhase();
    }

    renderTabs();
    document.getElementById('breathStartBtn').addEventListener('click', startBreath);
    document.getElementById('breathStopBtn').addEventListener('click', stopBreath);
  }

  // ==================== LAB VIEW (4 CHANNELS + CHANNELING) ====================
  function renderLabView(main) {
    setBreadcrumb('Лаборатория и Ченнелинг');
    const canChan = isBlockUnlocked('b4');
    let activeTab = 'feel';

    main.innerHTML = `
      <div class="card hero-card">
        <div class="eyebrow">🎯 Интерактивная практика</div>
        <h1>Лаборатория 4 каналов и Ченнелинга</h1>
        <p class="subtitle">Тренажёры для закрепления навыков. Все записи сохраняются в вашем личном облачном дневнике.</p>
      </div>
      <div class="tabs" id="labTabs">
        <button class="tab-btn active" data-tab="feel">🌊 Тело</button>
        <button class="tab-btn" data-tab="see">👁️ Экран</button>
        <button class="tab-btn" data-tab="know">⚡ Импульс</button>
        <button class="tab-btn" data-tab="hear">🎧 Диалог</button>
        <button class="tab-btn" data-tab="chan">${canChan ? '🔮 Ченнелинг' : '🔒 Ченнелинг'}</button>
      </div>
      <div id="labBody"></div>
    `;

    const labBody = document.getElementById('labBody');
    const tabBtns = document.querySelectorAll('#labTabs .tab-btn');

    function switchTab(t) {
      stopBackgroundTimers();
      activeTab = t;
      tabBtns.forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
      if (t === 'feel') renderLabFeel(labBody);
      if (t === 'see') renderLabSee(labBody);
      if (t === 'know') renderLabKnow(labBody);
      if (t === 'hear') renderLabHear(labBody);
      if (t === 'chan') {
        if (!canChan) renderLockedBlock(labBody, 'b4');
        else renderLabChanneling(labBody);
      }
    }

    tabBtns.forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
    switchTab(activeTab);
  }

  function addLabLog(channel, title, text) {
    state.labLogs = state.labLogs || [];
    state.labLogs.unshift({ date: new Date().toLocaleString('ru-RU'), channel, title, text });
    saveState(true);
    showToast('Сохранено в личный дневник ✓');
  }

  function renderLabFeel(el) {
    const zones = ['Голова', 'Горло', 'Центр груди', 'Солнечное сплетение', 'Живот', 'Плечи / спина', 'Ладони', 'Стопы'];
    const qualities = ['Тепло', 'Прохлада', 'Расширение', 'Сжатие', 'Пульсация', 'Покалывание', 'Спокойствие'];
    let selZone = zones[2], selQual = qualities[0];
    el.innerHTML = `
      <div class="card">
        <h2>🌊 Карта телесного отклика</h2>
        <div style="font-weight:600; font-size:14px;">1. Где откликается тело?</div>
        <div class="chip-group" id="zoneChips"></div>
        <div style="font-weight:600; font-size:14px;">2. Качество ощущения?</div>
        <div class="chip-group" id="qualChips"></div>
        <textarea id="feelNote" class="journal-input" style="min-height:80px;" placeholder="Контекст ситуации..."></textarea>
        <div class="btn-row"><button class="btn btn-primary btn-full" id="saveFeelBtn">Сохранить телесный маркер</button></div>
      </div>`;
    const draw = (id, arr, cur, fn) => {
      const c = document.getElementById(id);
      c.innerHTML = '';
      arr.forEach((it) => {
        const b = document.createElement('button');
        b.className = `chip${it === cur ? ' selected' : ''}`;
        b.textContent = it;
        b.addEventListener('click', () => fn(it));
        c.appendChild(b);
      });
    };
    const refresh = () => {
      draw('zoneChips', zones, selZone, (v) => { selZone = v; refresh(); });
      draw('qualChips', qualities, selQual, (v) => { selQual = v; refresh(); });
    };
    refresh();
    document.getElementById('saveFeelBtn').addEventListener('click', () => {
      const extra = document.getElementById('feelNote').value.trim();
      addLabLog('Ясночувствование', `Маркер: ${selZone}`, `Ощущение: ${selQual}.${extra ? ' ' + extra : ''}`);
      document.getElementById('feelNote').value = '';
    });
  }

  function renderLabSee(el) {
    let dotStyle = 'gold';
    el.innerHTML = `
      <div class="card">
        <h2>👁️ Тратака и внутренний экран</h2>
        <p class="subtitle">40 сек мягкого созерцания → сигнал чаши → 40 сек наблюдения послеобраза с закрытыми глазами.</p>
        <div class="btn-row" style="margin-top:0;">
          <button class="btn btn-sm" id="dotGoldBtn">✨ Золото</button>
          <button class="btn btn-sm" id="dotIndigoBtn">🔮 Индиго</button>
          <button class="btn btn-primary" id="startTratakaBtn">▶ Старт (40+40с)</button>
        </div>
        <div class="trataka-box">
          <div id="tratakaDot" class="trataka-dot"></div>
          <div id="tratakaStatus" style="position:absolute; bottom:12px; font-size:13px; color:#cbd5e1;">Нажмите «Старт»</div>
        </div>
        <textarea id="seeNote" class="journal-input" style="min-height:80px;" placeholder="Опишите цвет, послеобраз или спонтанный символ..."></textarea>
        <div class="btn-row"><button class="btn btn-teal btn-full" id="saveSeeBtn">Сохранить образ</button></div>
      </div>`;
    const dot = document.getElementById('tratakaDot');
    const status = document.getElementById('tratakaStatus');
    document.getElementById('dotGoldBtn').addEventListener('click', () => { dotStyle = 'gold'; dot.className = 'trataka-dot'; });
    document.getElementById('dotIndigoBtn').addEventListener('click', () => { dotStyle = 'indigo'; dot.className = 'trataka-dot indigo'; });
    document.getElementById('startTratakaBtn').addEventListener('click', () => {
      stopBackgroundTimers();
      let phase = 1, left = 40;
      dot.style.opacity = '1';
      playBowl(432, 1.4);
      status.textContent = `Фаза 1 · Созерцание: ${left} с`;
      tratakaTimer = setInterval(() => {
        left--;
        if (left > 0) status.textContent = phase === 1 ? `Фаза 1 · Созерцание: ${left} с` : `Фаза 2 · Закройте глаза: ${left} с`;
        else if (phase === 1) { phase = 2; left = 40; dot.style.opacity = '0.08'; playBowl(528, 2.0); status.textContent = `Фаза 2 · Закройте глаза: ${left} с`; }
        else { clearInterval(tratakaTimer); tratakaTimer = null; dot.style.opacity = '1'; playBowl(396, 2.4); status.textContent = 'Цикл завершён ✨'; }
      }, 1000);
    });
    document.getElementById('saveSeeBtn').addEventListener('click', () => {
      const txt = document.getElementById('seeNote').value.trim();
      if (!txt) return showToast('Введите наблюдение');
      addLabLog('Ясновидение', `Тратака (${dotStyle})`, txt);
      document.getElementById('seeNote').value = '';
    });
  }

  function renderLabKnow(el) {
    const prompts = [
      'Что для меня сейчас важнее всего, но я это откладываю?',
      'Какое простое действие принесёт максимум лёгкости на этой неделе?',
      'От какого лишнего обязательства мне пора отказаться?',
      'Какой главный урок несёт моя текущая ситуация?'
    ];
    let qIdx = 0;
    el.innerHTML = `
      <div class="card">
        <h2>⚡ Импульс первой секунды</h2>
        <div class="thesis-box" id="knowPromptBox" style="font-weight:600;">${prompts[qIdx]}</div>
        <button class="btn btn-sm" id="nextKnowPromptBtn" style="margin-bottom:12px;">🎲 Другой вопрос</button>
        <textarea id="knowAnswer" class="journal-input" style="min-height:85px;" placeholder="Запишите первую короткую фразу без редактирования..."></textarea>
        <div class="btn-row"><button class="btn btn-primary btn-full" id="saveKnowBtn">Сохранить импульс</button></div>
      </div>`;
    document.getElementById('nextKnowPromptBtn').addEventListener('click', () => {
      qIdx = (qIdx + 1) % prompts.length;
      document.getElementById('knowPromptBox').textContent = prompts[qIdx];
    });
    document.getElementById('saveKnowBtn').addEventListener('click', () => {
      const ans = document.getElementById('knowAnswer').value.trim();
      if (!ans) return showToast('Запишите ответ');
      addLabLog('Яснознание', prompts[qIdx], ans);
      document.getElementById('knowAnswer').value = '';
    });
  }

  function renderLabHear(el) {
    const types = [
      { id: 'critic', label: 'Критик (стыд/спешка)' },
      { id: 'anxiety', label: 'Тревожное радио' },
      { id: 'logic', label: 'Аналитик' },
      { id: 'quiet', label: 'Тихий ясный отклик' }
    ];
    let selType = types[0].id;
    el.innerHTML = `
      <div class="card">
        <h2>🎧 Фильтр внутреннего диалога</h2>
        <textarea id="hearThought" class="journal-input" style="min-height:80px;" placeholder="Какая фраза сейчас звучит внутри?"></textarea>
        <div class="chip-group" id="hearTypeChips"></div>
        <div class="btn-row"><button class="btn btn-primary btn-full" id="saveHearBtn">Записать и отпустить</button></div>
      </div>`;
    const draw = () => {
      const c = document.getElementById('hearTypeChips');
      c.innerHTML = '';
      types.forEach((t) => {
        const b = document.createElement('button');
        b.className = `chip${t.id === selType ? ' selected' : ''}`;
        b.textContent = t.label;
        b.addEventListener('click', () => { selType = t.id; draw(); });
        c.appendChild(b);
      });
    };
    draw();
    document.getElementById('saveHearBtn').addEventListener('click', () => {
      const txt = document.getElementById('hearThought').value.trim();
      if (!txt) return showToast('Введите мысль');
      const label = types.find((t) => t.id === selType).label;
      addLabLog('Яснослышание', `Фильтр: ${label}`, txt);
      document.getElementById('hearThought').value = '';
    });
  }

  function renderLabChanneling(el) {
    const criteria = [
      'Спокойный тон (без страха и паники)',
      'Уважение свободы воли (не приказывает)',
      'Без лести эго и «избранности»',
      'Простота и ясность смысла',
      'Телесный отклик покоя и расширения'
    ];
    el.innerHTML = `
      <div class="card channeling-card">
        <h2>🔮 Сессия письменного ченнелинга</h2>
        <p class="subtitle">1. Заземлитесь и сделайте 5 циклов дыхания · 2. Задайте открытый вопрос · 3. Пишите поток 5 минут без редактуры · 4. Проверьте по фильтру дискернмента.</p>
        <input type="text" id="chanQuestion" class="auth-input" style="margin-bottom:10px;" placeholder="Ваш открытый вопрос (например: Что мне важно увидеть сейчас?)" />
        <textarea id="chanFlow" class="journal-input" style="min-height:140px;" placeholder="Пишите потоковый ответ непрерывно, не оценивая..."></textarea>
        <div style="font-weight:600; font-size:13.5px; margin:12px 0 6px;">Проверка чистоты сигнала (Дискернмент):</div>
        <ul class="step-list" id="chanChecks">
          ${criteria.map((c, i) => `<li class="step-item"><input type="checkbox" id="cc_${i}" /><label for="cc_${i}" style="cursor:pointer;"><span>${c}</span></label></li>`).join('')}
        </ul>
        <div class="btn-row">
          <button class="btn btn-primary btn-full" id="saveChanBtn">Закрыть сессию и сохранить в дневник</button>
        </div>
      </div>
    `;
    document.getElementById('saveChanBtn').addEventListener('click', () => {
      const q = document.getElementById('chanQuestion').value.trim() || 'Потоковая сессия';
      const flow = document.getElementById('chanFlow').value.trim();
      if (!flow) return showToast('Запишите текст потока');
      const passed = document.querySelectorAll('#chanChecks input:checked').length;
      addLabLog('Ченнелинг', `${q} (дискернмент: ${passed}/5)`, flow);
      document.getElementById('chanQuestion').value = '';
      document.getElementById('chanFlow').value = '';
      playBowl(528, 2.0);
    });
  }

  // ==================== CHECKLIST, JOURNAL, PARTING ====================
  function renderChecklistView(main) {
    setBreadcrumb('Чек-лист практик');
    const mode = state.checklistMode || 'short';
    const data = window.COURSE_FINALE.checklists[mode];
    const today = todayStr();
    const dayObj = (state.checklistHistory[today] && state.checklistHistory[today][mode]) || {};
    const doneCount = data.items.filter((it) => dayObj[it.id]).length;

    main.innerHTML = `
      <div class="card hero-card">
        <div class="eyebrow">✅ Ежедневный ритм · ${today} · 🔥 ${calcChecklistStreak()} дн.</div>
        <h1>Чек-лист по практикам</h1>
        <div class="tabs" style="margin-bottom:0;">
          <button class="tab-btn${mode === 'short' ? ' active' : ''}" id="chkShortBtn">⚡ Короткая (10–15 м)</button>
          <button class="tab-btn${mode === 'full' ? ' active' : ''}" id="chkFullBtn">🌿 Развёрнутая (40–60 м)</button>
        </div>
      </div>
      <div class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
          <h2 style="margin:0;">${data.title}</h2>
          <span class="mod-badge${doneCount === data.items.length ? ' done' : ''}">${doneCount}/${data.items.length}</span>
        </div>
        <p class="subtitle">${data.subtitle}</p>
        <ul class="step-list" id="dailyChecklistItems"></ul>
        <div class="btn-row"><button class="btn btn-sm" id="resetTodayChkBtn">↺ Сбросить за сегодня</button></div>
      </div>
    `;

    document.getElementById('chkShortBtn').addEventListener('click', () => { state.checklistMode = 'short'; saveState(); renderChecklistView(main); });
    document.getElementById('chkFullBtn').addEventListener('click', () => { state.checklistMode = 'full'; saveState(); renderChecklistView(main); });

    const ul = document.getElementById('dailyChecklistItems');
    data.items.forEach((it) => {
      const checked = !!dayObj[it.id];
      const li = document.createElement('li');
      li.className = `step-item${checked ? ' checked' : ''}`;
      li.innerHTML = `
        <input type="checkbox" ${checked ? 'checked' : ''} />
        <div>
          <div style="font-size:12px; color:var(--accent); font-weight:700;">${it.time}</div>
          <div style="font-weight:600; font-size:15px;"><span>${it.title}</span></div>
          <div style="font-size:13px; color:var(--text-muted);">${it.desc}</div>
        </div>`;
      const cb = li.querySelector('input');
      cb.addEventListener('change', () => {
        state.checklistHistory[today] = state.checklistHistory[today] || { short: {}, full: {} };
        state.checklistHistory[today][mode][it.id] = cb.checked;
        saveState(true);
        renderSidebar();
        renderChecklistView(main);
      });
      ul.appendChild(li);
    });

    document.getElementById('resetTodayChkBtn').addEventListener('click', () => {
      if (state.checklistHistory[today]) {
        state.checklistHistory[today][mode] = {};
        saveState(true);
        renderSidebar();
        renderChecklistView(main);
      }
    });
  }

  function renderJournalView(main) {
    setBreadcrumb('Дневник ощущений');
    const lessonEntries = getAllLessons()
      .map(({ lesson: l }) => ({ id: l.id, title: l.title, text: (state.lessonNotes[l.id] || '').trim() }))
      .filter((x) => x.text);
    const labLogs = state.labLogs || [];

    main.innerHTML = `
      <div class="card hero-card">
        <div class="eyebrow">📓 Облачный дневник</div>
        <h1>Дневник ощущений и сессий</h1>
        <p class="subtitle">Все заметки привязаны к вашему аккаунту и доступны с любого устройства.</p>
        <div class="btn-row">
          <button class="btn btn-primary" id="exportMdBtn">⬇ Скачать .md</button>
          <button class="btn" id="exportJsonBtn">💾 Бэкап .json</button>
        </div>
      </div>
      <div class="card">
        <h2>Записи по урокам (${lessonEntries.length})</h2>
        ${lessonEntries.length ? lessonEntries.map((e) => `
          <div class="quiz-q">
            <div style="display:flex; justify-content:space-between; gap:8px; margin-bottom:6px;">
              <strong>${escapeHtml(e.title)}</strong>
              <button class="btn btn-sm" data-goto-lesson="${e.id}">Урок</button>
            </div>
            <div style="white-space:pre-line; font-size:14px;">${escapeHtml(e.text)}</div>
          </div>`).join('') : '<p class="subtitle">Пока нет записей по урокам.</p>'}
      </div>
      <div class="card">
        <h2>Лаборатория и Ченнелинг (${labLogs.length})</h2>
        ${labLogs.length ? labLogs.map((log) => `
          <div class="quiz-q">
            <div style="font-size:12px; color:var(--accent); font-weight:600;">${escapeHtml(log.channel)} · ${escapeHtml(log.date)}</div>
            <div style="font-weight:600; margin:4px 0;">${escapeHtml(log.title)}</div>
            <div style="white-space:pre-line; font-size:14px;">${escapeHtml(log.text)}</div>
          </div>`).join('') : '<p class="subtitle">Здесь появятся ваши наблюдения из Лаборатории и сессий ченнелинга.</p>'}
      </div>
    `;

    document.querySelectorAll('[data-goto-lesson]').forEach((b) =>
      b.addEventListener('click', () => navigate('lesson', { lessonId: b.dataset.gotoLesson }))
    );
    document.getElementById('exportMdBtn').addEventListener('click', () => {
      let md = `# Дневник курса «Духовный гид» (${todayStr()})\n\n`;
      lessonEntries.forEach((e) => { md += `## ${e.title}\n${e.text}\n\n`; });
      labLogs.forEach((l) => { md += `## [${l.channel}] ${l.title} (${l.date})\n${l.text}\n\n`; });
      downloadFile(`dnevnik_duh_${todayStr()}.md`, md, 'text/markdown;charset=utf-8');
    });
    document.getElementById('exportJsonBtn').addEventListener('click', () => {
      downloadFile(`progress_duh_${todayStr()}.json`, JSON.stringify(state, null, 2), 'application/json');
    });
  }

  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function renderPartingView(main) {
    setBreadcrumb('Напутствие');
    const p = window.COURSE_FINALE.partingWords;
    main.innerHTML = `
      <div class="card hero-card">
        <div class="eyebrow">🌟 Завершение курса</div>
        <h1>${p.title}</h1>
        <p class="subtitle">${p.subtitle}</p>
      </div>
      <div class="card">
        ${p.paragraphs.map((text) => `<p style="font-size:15px; margin-bottom:14px;">${escapeHtml(text)}</p>`).join('')}
        <div class="btn-row">
          <button class="btn btn-primary" id="partingToChkBtn">✅ К чек-листу практик</button>
          <button class="btn" id="partingToHomeBtn">🏠 К блокам курса</button>
        </div>
      </div>`;
    document.getElementById('partingToChkBtn').addEventListener('click', () => navigate('checklist'));
    document.getElementById('partingToHomeBtn').addEventListener('click', () => navigate('home'));
  }

  // ==================== BOOTSTRAP ====================
  function bootCourseApp() {
    applyThemeAndSound();
    renderSidebar();
    renderMain();

    if (appInitialized) return;
    appInitialized = true;

    document.querySelectorAll('.nav-item[data-view]').forEach((btn) =>
      btn.addEventListener('click', () => navigate(btn.dataset.view))
    );

    document.querySelectorAll('.mbn-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const t = btn.dataset.mbn;
        if (t === 'currentLesson') {
          const unlocked = getUnlockedLessons();
          const targetId =
            (state.currentLessonId && findLesson(state.currentLessonId) && isModuleUnlocked(findLesson(state.currentLessonId).module))
              ? state.currentLessonId
              : (unlocked.find((x) => !state.completedLessons[x.lesson.id]) || unlocked[0])?.lesson.id;
          if (targetId) navigate('lesson', { lessonId: targetId });
          else navigate('home');
        } else {
          navigate(t);
        }
      });
    });

    document.getElementById('quickBreathBtn').addEventListener('click', () => navigate('breath'));
    document.getElementById('themeToggleBtn').addEventListener('click', () => {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
      saveState();
      applyThemeAndSound();
    });
    document.getElementById('soundToggleBtn').addEventListener('click', () => {
      state.sound = !state.sound;
      saveState();
      applyThemeAndSound();
      showToast(state.sound ? 'Звук чаши включён 🔔' : 'Звук чаши выключен 🔕');
      if (state.sound) playBowl(432, 1.2);
    });
    document.getElementById('openSidebarBtn').addEventListener('click', () => {
      document.getElementById('sidebar').classList.add('open');
      document.getElementById('sidebarBackdrop').classList.add('show');
    });
    document.getElementById('closeSidebarBtn').addEventListener('click', closeMobileSidebar);
    document.getElementById('sidebarBackdrop').addEventListener('click', closeMobileSidebar);
  }

  document.addEventListener('DOMContentLoaded', initAuth);
})();
