/* 高中数学陪学 PWA v1.3.0 (iOS / iPad / 全平台通用，827 张全高中题库 + SW离线 + 进度迁移) */
const STORAGE_CARDS = 'mc_pwa_cards_v1';
const STORAGE_PENDING = 'mc_pwa_pending_v1';
const STORAGE_AI_CFG = 'mc_pwa_ai_cfg_v1';
const STORAGE_DAILY = 'mc_pwa_daily_stats_v1';
const STORAGE_BUILTIN_VER = 'mc_pwa_builtin_ver_v1';
const CURRENT_BUILTIN_VERSION = 6;
const REMOVED_CARD_IDS = new Set(['math-rja-b1-001']);
const IS_PUBLIC_STATIC = /\.github\.io$/i.test(window.location.hostname);

const BOOK_ORDER = ['全部课本', '必修第一册', '必修第二册', '选择性必修第一册', '选择性必修第二册', '选择性必修第三册'];

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}

function genUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'rev-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
}

function loadAiCfg() {
  try {
    const o = JSON.parse(localStorage.getItem(STORAGE_AI_CFG) || '{}');
    return {
      key: (o.key || '').trim(),
      url: (o.url || 'https://api.deepseek.com').trim().replace(/\/+$/, ''),
      model: (o.model || 'deepseek-chat').trim(),
      syncToken: (o.syncToken || '').trim()
    };
  } catch (_) {
    return { key: '', url: 'https://api.deepseek.com', model: 'deepseek-chat', syncToken: '' };
  }
}

function openSettings() {
  const cfg = loadAiCfg();
  document.getElementById('setSyncToken').value = cfg.syncToken;
  document.getElementById('setAiKey').value = cfg.key;
  document.getElementById('setAiUrl').value = cfg.url;
  document.getElementById('setAiModel').value = cfg.model;
  const badge = document.getElementById('modeBadgeInfo');
  if (badge) {
    badge.innerHTML = IS_PUBLIC_STATIC
      ? '🌐 当前运行于 <strong>公网离线题库模式</strong>（GitHub Pages）：刷题进度保存在本机浏览器，可用下方「导出/导入进度」跨设备同步；填入 DeepSeek Key 即可直连 AI 导学与变式题。'
      : '🏠 当前运行于 <strong>PC 局域网同步模式</strong>：填入 PC 控制台显示的 6 位配对码即可与 Obsidian 双向同步。';
  }
  document.getElementById('settingsModal').classList.remove('hidden');
}
function closeSettings() { document.getElementById('settingsModal').classList.add('hidden'); }
function saveSettings() {
  const cfg = {
    syncToken: document.getElementById('setSyncToken').value.trim(),
    key: document.getElementById('setAiKey').value.trim(),
    url: (document.getElementById('setAiUrl').value.trim() || 'https://api.deepseek.com').replace(/\/+$/, ''),
    model: document.getElementById('setAiModel').value.trim() || 'deepseek-chat'
  };
  try { localStorage.setItem(STORAGE_AI_CFG, JSON.stringify(cfg)); } catch (_) {}
  closeSettings();
  showBanner(cfg.key ? '设置已保存：已开启 AI 直连模式（免开电脑、外网随时可用）' : '设置已保存');
}

function exportProgressJson() {
  const progress = {};
  allCards.forEach(c => {
    if ((c.mastery || 0) > 0 || (c.review_count || 0) > 0 || c.last_reviewed) {
      progress[c.id] = {
        mastery: c.mastery || 0,
        next_review: c.next_review || '',
        last_reviewed: c.last_reviewed || '',
        review_count: c.review_count || 0,
        ease_factor: c.ease_factor || 2.5
      };
    }
  });
  const payload = {
    version: 1,
    exported_at: new Date().toISOString(),
    daily_stats: loadDailyStats(),
    progress
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `math-companion-progress-${todayStr()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showBanner(`已导出 ${Object.keys(progress).length} 张卡片的学习进度与打卡记录`);
}

function importProgressJson(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(String(reader.result || '{}'));
      const prog = data.progress || {};
      let mergedCount = 0;
      allCards = allCards.map(c => {
        const p = prog[c.id];
        if (!p) return c;
        mergedCount++;
        return {
          ...c,
          mastery: Number(p.mastery ?? c.mastery ?? 0),
          next_review: p.next_review || c.next_review,
          last_reviewed: p.last_reviewed || c.last_reviewed || '',
          review_count: Number(p.review_count ?? c.review_count ?? 0),
          ease_factor: Number(p.ease_factor ?? c.ease_factor ?? 2.5)
        };
      });
      saveLocalCards();
      if (data.daily_stats && typeof data.daily_stats === 'object') {
        const cur = loadDailyStats();
        Object.entries(data.daily_stats).forEach(([k, v]) => {
          cur[k] = Math.max(Number(cur[k] || 0), Number(v || 0));
        });
        try { localStorage.setItem(STORAGE_DAILY, JSON.stringify(cur)); } catch (_) {}
      }
      closeSettings();
      renderHome();
      if (currentTab === 'analytics') renderAnalytics();
      showBanner(`导入成功：已恢复 ${mergedCount} 张卡片的复习进度与打卡热力图`);
    } catch (err) {
      alert('导入失败：JSON 文件格式无效 (' + err.message + ')');
    }
  };
  reader.readAsText(file);
}

let allCards = [];
let filterMode = 0; // 0今日到期 1今日已学 2薄弱专攻 3全部
let selectedBook = '全部课本';
let selectedChapter = '全部章节';
let searchQuery = '';
let session = null; // { queue, index, easy, hard, forgot }
let flashSession = null; // { queue, index, flipped, nailed, retry, finished }
let tutorHistory = [];
let currentTab = 'home';

function todayStr(offsetDays = 0) {
  const d = new Date();
  if (offsetDays) d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function loadDailyStats() {
  try { return JSON.parse(localStorage.getItem(STORAGE_DAILY) || '{}'); } catch (_) { return {}; }
}
function recordDailyStudyTick() {
  const map = loadDailyStats();
  const t = todayStr();
  map[t] = (map[t] || 0) + 1;
  try { localStorage.setItem(STORAGE_DAILY, JSON.stringify(map)); } catch (_) {}
}

function showBanner(text) {
  document.getElementById('bannerText').textContent = text;
  document.getElementById('banner').classList.remove('hidden');
}
function hideBanner() {
  document.getElementById('banner').classList.add('hidden');
}

function sanitizeInlineSvg(raw) {
  const m = String(raw || '').match(/<svg\b[\s\S]*?<\/svg>/i);
  if (!m) return '';
  return m[0]
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/\son\w+\s*=\s*(['"]).*?\1/gi, '');
}

function renderMath(el, rawText, svgMarkup = '') {
  el.textContent = rawText || '';
  let html = el.innerHTML.replace(
    /!\[[^\]]*\]\((diagrams\/[A-Za-z0-9._-]+\.svg)\)/g,
    '<div class="diagram-box"><img src="$1" alt="数学配图" /></div>'
  );
  html = html.replace(/\n/g, '<br/>');
  const cleanSvg = svgMarkup ? sanitizeInlineSvg(svgMarkup) : '';
  if (cleanSvg) {
    html += `<div class="diagram-box">${cleanSvg}</div>`;
  }
  el.innerHTML = html;
  if (typeof renderMathInElement === 'function') {
    renderMathInElement(el, {
      delimiters: [
        { left: '$$', right: '$$', display: true },
        { left: '$', right: '$', display: false }
      ],
      throwOnError: false
    });
  }
}

function saveLocalCards() {
  try { localStorage.setItem(STORAGE_CARDS, JSON.stringify(allCards)); } catch (_) {}
}

function loadPending() {
  try {
    const arr = JSON.parse(localStorage.getItem(STORAGE_PENDING) || '[]');
    if (!Array.isArray(arr)) return [];
    let mutated = false;
    const fixed = arr.map(item => {
      if (!item || !item.uuid) {
        mutated = true;
        return { ...item, uuid: genUuid() };
      }
      return item;
    });
    if (mutated) savePending(fixed);
    return fixed;
  } catch (_) { return []; }
}
function savePending(arr) {
  try { localStorage.setItem(STORAGE_PENDING, JSON.stringify(arr)); } catch (_) {}
}

async function initCards() {
  let cached = [];
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_CARDS) || '[]');
    if (Array.isArray(parsed) && parsed.length > 0) {
      cached = parsed;
      allCards = cached;
      renderHome();
    }
  } catch (_) {}

  const appliedVer = Number(localStorage.getItem(STORAGE_BUILTIN_VER) || '0');
  if (allCards.length === 0 || appliedVer < CURRENT_BUILTIN_VERSION) {
    try {
      const r = await fetch('builtin_cards.json');
      if (r.ok) {
        const builtin = await r.json();
        const cachedById = new Map(cached.map(c => [c.id, c]));
        const builtinIds = new Set(builtin.map(c => c.id));
        const merged = builtin.map(b => {
          const old = cachedById.get(b.id);
          return old ? {
            ...b,
            mastery: old.mastery,
            next_review: old.next_review,
            last_reviewed: old.last_reviewed || '',
            review_count: old.review_count,
            ease_factor: old.ease_factor
          } : b;
        });
        cached.forEach(c => { if (!builtinIds.has(c.id) && !REMOVED_CARD_IDS.has(c.id)) merged.push(c); });
        allCards = merged;
        saveLocalCards();
        try { localStorage.setItem(STORAGE_BUILTIN_VER, String(CURRENT_BUILTIN_VERSION)); } catch (_) {}
        showBanner(`已加载全高中离线题库（共 ${allCards.length} 张卡片，已保留原复习进度）`);
        renderHome();
      }
    } catch (_) {}
  }

  // 公网静态托管不主动打 /api/cards；仅在局域网同源服务下静默同步
  if (!IS_PUBLIC_STATIC) {
    await syncWithPc(true);
  }
}

async function syncWithPc(silent = false) {
  if (IS_PUBLIC_STATIC) {
    if (!silent) showBanner('当前为公网离线模式（GitHub Pages），刷题进度自动存于本机；点右上角 ⚙️ 可导出/导入进度跨设备同步');
    return false;
  }
  const btn = document.getElementById('btnSync');
  btn.textContent = '同步中...';
  btn.disabled = true;
  const cfg = loadAiCfg();
  const headers = { 'Content-Type': 'application/json' };
  if (cfg.syncToken) headers['X-Sync-Token'] = cfg.syncToken;
  try {
    const pending = loadPending();
    let remaining = pending;
    if (pending.length > 0) {
      const bResp = await fetch('/api/reviews/batch', {
        method: 'POST',
        headers,
        body: JSON.stringify({ reviews: pending })
      });
      if (!bResp.ok) throw new Error(`HTTP ${bResp.status}`);
      const bData = await bResp.json();
      if (Array.isArray(bData.succeeded_uuids)) {
        const okSet = new Set(bData.succeeded_uuids);
        remaining = pending.filter(p => !okSet.has(p.uuid));
      } else if (!bData.errors || bData.errors.length === 0) {
        remaining = [];
      }
      savePending(remaining);
    }
    const resp = await fetch('/api/cards', { headers });
    if (resp.status === 401) throw new Error('配对码错误，请在 ⚙️ 设置中填写 PC 控制台显示的 6 位配对码');
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    if (Array.isArray(data.cards) && data.cards.length > 0) {
      if (remaining.length > 0) {
        const pendingIds = new Set(remaining.map(p => p.card_id));
        const localById = new Map(allCards.map(c => [c.id, c]));
        allCards = data.cards.map(r => pendingIds.has(r.id) ? (localById.get(r.id) || r) : r);
      } else {
        allCards = data.cards;
      }
      saveLocalCards();
      renderHome();
      if (currentTab === 'analytics') renderAnalytics();
    }
    if (!silent) showBanner(`同步成功：已从 Obsidian 获取 ${allCards.length} 张最新卡片`);
    return true;
  } catch (err) {
    if (!silent) showBanner(`同步提示：${err.message || '未连接到 PC 同步服务，当前照常使用本地离线题库'}`);
    return false;
  } finally {
    btn.textContent = '同步PC';
    btn.disabled = false;
  }
}

function getTodayPlanCards() {
  const today = todayStr();
  const reviewDue = allCards.filter(c => (c.review_count || 0) > 0 && (!c.next_review || c.next_review <= today));
  const unseen = allCards.filter(c => (c.mastery || 0) === 0);
  return [...reviewDue, ...unseen].slice(0, 10);
}

function getFilteredCards() {
  const today = todayStr();
  const plan = getTodayPlanCards();
  const studied = allCards.filter(c => c.last_reviewed === today);
  const weak = allCards.filter(c => (c.mastery || 0) === 1);
  const base = filterMode === 0 ? plan : (filterMode === 1 ? studied : (filterMode === 2 ? weak : allCards));
  const q = searchQuery.trim().toLowerCase();
  return base.filter(c => {
    const okBook = selectedBook === '全部课本' || c.book === selectedBook;
    const okCh = selectedChapter === '全部章节' || c.chapter === selectedChapter;
    const okQ = !q ||
      (c.title || '').toLowerCase().includes(q) ||
      (c.problem || '').toLowerCase().includes(q) ||
      (c.tags || []).some(t => String(t).toLowerCase().includes(q));
    return okBook && okCh && okQ;
  });
}

function shortChapter(ch) {
  const idx = ch.indexOf('_');
  const s = idx >= 0 ? ch.slice(idx + 1) : ch;
  return s.length > 10 ? s.slice(0, 10) + '…' : s;
}

function renderHome() {
  const today = todayStr();
  const planCount = getTodayPlanCards().length;
  const studiedCount = allCards.filter(c => c.last_reviewed === today).length;
  const weakCount = allCards.filter(c => (c.mastery || 0) === 1).length;
  document.getElementById('statDue').textContent = planCount;
  document.getElementById('statStudied').textContent = studiedCount;
  document.getElementById('statWeak').textContent = weakCount;
  document.getElementById('statTotal').textContent = allCards.length;

  const modeEl = document.getElementById('modeChips');
  modeEl.innerHTML = [
    [`今日计划 (${planCount})`, 0],
    [`今日已学 (${studiedCount})`, 1],
    [`薄弱专攻 (${weakCount})`, 2],
    [`全部 (${allCards.length})`, 3]
  ].map(([lbl, m]) =>
    `<button class="chip ${filterMode === m ? 'active' : ''}" onclick="setFilterMode(${m})">${lbl}</button>`
  ).join('');

  const availableBooks = new Set(allCards.map(c => c.book).filter(Boolean));
  const books = BOOK_ORDER.filter(b => b === '全部课本' || availableBooks.has(b));
  const bookEl = document.getElementById('bookChips');
  bookEl.innerHTML = books.map(b =>
    `<button class="chip ${selectedBook === b ? 'active' : ''}" onclick="setBook('${b.replace(/'/g, "\\'")}')">${b}</button>`
  ).join('');

  const chSource = selectedBook === '全部课本' ? allCards : allCards.filter(c => c.book === selectedBook);
  const chapters = ['全部章节', ...Array.from(new Set(chSource.map(c => c.chapter).filter(Boolean))).sort()];
  if (!chapters.includes(selectedChapter)) selectedChapter = '全部章节';
  const chEl = document.getElementById('chapterChips');
  chEl.innerHTML = chapters.map(ch =>
    `<button class="chip ${selectedChapter === ch ? 'active' : ''}" onclick="setChapter('${ch.replace(/'/g, "\\'")}')">${ch === '全部章节' ? ch : shortChapter(ch)}</button>`
  ).join('');

  const list = getFilteredCards();
  const listEl = document.getElementById('cardList');
  if (list.length === 0) {
    listEl.innerHTML = '<div style="text-align:center;color:#94A3B8;padding:48px 12px;">当前筛选下暂无卡片，换个章节或清空搜索试试～</div>';
    return;
  }

  const badgeMap = {
    3: ['已秒杀', '#10B981'],
    2: ['基本会', '#3B82F6'],
    1: ['曾卡壳', '#F97316'],
    0: ['新卡片', '#8B5CF6']
  };
  const renderLimit = 120;
  const visible = list.slice(0, renderLimit);
  listEl.innerHTML = visible.map((c, idx) => {
    const [bText, bColor] = badgeMap[c.mastery] || badgeMap[0];
    return `<div class="card-item" onclick="openFromIndex(${idx})">
      <div class="card-head">
        <div class="card-title">${c.title}</div>
        <span class="badge" style="color:${bColor};background:${bColor}22">${bText}</span>
      </div>
      <div class="card-meta">${c.book || ''} · ${(c.chapter || '').replace(/^[^_]+_/, '')}</div>
      <div class="card-sub">下次复习：${c.next_review || today} | ${c.type || '题型卡片'}</div>
    </div>`;
  }).join('') + (list.length > renderLimit ? `<div style="text-align:center;color:#94A3B8;font-size:12px;padding:12px;">已显示前 ${renderLimit} 张（共 ${list.length} 张），可按课本/章节筛选或直接点「▶ 开刷」</div>` : '');
}

function setFilterMode(m) { filterMode = m; renderHome(); }
function setBook(b) { selectedBook = b; selectedChapter = '全部章节'; renderHome(); }
function setChapter(ch) { selectedChapter = ch; renderHome(); }

function detectGraphModeForCard(card) {
  const combined = `${card.title || ''} ${card.chapter || ''} ${(card.tags || []).join(' ')}`;
  if (/导数|切线|极值/.test(combined)) return 6;
  if (/圆锥曲线|椭圆|双曲线|离心率/.test(combined)) return 5;
  if (/对勾|双刀|分式函数/.test(combined)) return 4;
  if (/指数|对数/.test(combined)) return 3;
  if (/三角|sin|cos|诱导/.test(combined)) return 2;
  if (/二次函数|动轴|不等式|恒成立|函数/.test(combined)) return 1;
  return null;
}

function openFromIndex(idx) {
  const list = getFilteredCards();
  session = { queue: list.slice(idx, idx + 10), index: 0, easy: 0, hard: 0, forgot: 0 };
  enterStudyView();
}

function enterStudyView() {
  document.getElementById('homeTopbar').classList.add('hidden');
  document.getElementById('mainBottombar').classList.add('hidden');
  document.getElementById('viewHome').classList.add('hidden');
  document.getElementById('viewGraph').classList.add('hidden');
  document.getElementById('viewAnalytics').classList.add('hidden');
  document.getElementById('viewFlash').classList.add('hidden');

  document.getElementById('studyTopbar').classList.remove('hidden');
  document.getElementById('studyProgressBar').classList.remove('hidden');
  document.getElementById('viewStudy').classList.remove('hidden');
  document.getElementById('reviewBar').classList.remove('hidden');
  renderStudyCard();
}

function exitStudyView() {
  session = null;
  document.getElementById('studyTopbar').classList.add('hidden');
  document.getElementById('studyProgressBar').classList.add('hidden');
  document.getElementById('viewStudy').classList.add('hidden');
  document.getElementById('reviewBar').classList.add('hidden');

  document.getElementById('homeTopbar').classList.remove('hidden');
  document.getElementById('mainBottombar').classList.remove('hidden');
  switchTab('home');
  renderHome();
}

function renderStudyCard() {
  const card = session.queue[session.index];
  document.getElementById('studyTitle').textContent = `${card.title} (${session.index + 1}/${session.queue.length})`;
  document.getElementById('studyProgressFill').style.width = `${((session.index + 1) / session.queue.length) * 100}%`;

  const gMode = detectGraphModeForCard(card);
  const gBtn = document.getElementById('btnStudyGraph');
  if (gMode !== null) {
    gBtn.classList.remove('hidden');
    gBtn.onclick = () => {
      exitStudyView();
      switchTab('graph', gMode);
    };
  } else {
    gBtn.classList.add('hidden');
  }

  renderMath(document.getElementById('studyProblem'), card.problem || '（本卡片暂无题干）');
  renderMath(document.getElementById('studyHint'), card.hint || '（暂无提示）');
  renderMath(document.getElementById('studyReflex'), card.trigger_reflex ? `条件反射：${card.trigger_reflex}` : '');
  renderMath(document.getElementById('studySolution'), card.solution || '（暂无解析）');
  renderMath(document.getElementById('studyConcept'), card.core_concept || '');
  renderMath(document.getElementById('studyPitfalls'), card.pitfalls || '');

  document.getElementById('btnShowHint').classList.remove('hidden');
  document.getElementById('secHint').classList.add('hidden');
  document.getElementById('btnShowSolution').classList.remove('hidden');
  document.getElementById('secSolution').classList.add('hidden');
  document.getElementById('secPitfalls').classList.add('hidden');

  // 重置变式题区域
  document.getElementById('secVariant').classList.add('hidden');
  const varBtn = document.getElementById('btnGenVariant');
  varBtn.disabled = false;
  varBtn.textContent = '✨ AI 来一道同款变式题';

  const jumpBtn = document.getElementById('btnBiliJump');
  jumpBtn.classList.add('hidden');
  if (card.video_jump_url) {
    jumpBtn.href = card.video_jump_url;
    jumpBtn.textContent = `▶ 直达 B 站：${card.video_label || '跳转到老师讲解秒数'}`;
  }
  document.getElementById('viewStudy').scrollTop = 0;
}

// ==================== ✨ 一键同款变式题 ====================
function safeParseLlmJson(raw) {
  try { return JSON.parse(raw); } catch (_) {
    const fixed = raw.replace(/\\(\\|["/bfnrt]|u[0-9a-fA-F]{4})|\\/g, (m, g1) => g1 ? m : '\\\\');
    return JSON.parse(fixed);
  }
}

async function generateVariant() {
  const card = session && session.queue[session.index];
  if (!card) return;
  const btn = document.getElementById('btnGenVariant');
  const sec = document.getElementById('secVariant');
  btn.disabled = true;
  btn.textContent = '✨ 正在命题中...';

  const cfg = loadAiCfg();
  try {
    let variant = null;
    if (cfg.key) {
      const endpoint = cfg.url.endsWith('/v1') ? `${cfg.url}/chat/completions` : `${cfg.url}/v1/chat/completions`;
      const prompt =
        '你是人教A版高中数学命题专家。请根据下面的母题与考点，原创一道考点相同、难度相当、但数字/参数/问法焕然一新的变式题，用于检验学生是否真正掌握。\n' +
        '请严格输出合法 JSON 对象，包含 4 个字符串字段：problem（题干）、hint（第一步破题提示，绝不剧透最终答案）、solution（清晰步骤化完整解析）、svg（若本题属于函数图像/阴影区间/解析几何/平面或立体几何等适合配图的题型，请生成自包含精确矢量图 `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 260">...</svg>`，白底清晰无 `<script>`；若纯代数题无需配图则输出空字符串 `""`）。\n' +
        '所有数学公式使用标准 LaTeX（行内 $...$），JSON 字符串内反斜杠必须双写。\n\n' +
        `标题：${card.title}\n核心思路：${card.core_concept || ''}\n原题干：${card.problem || ''}`;
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${cfg.key}` },
        body: JSON.stringify({
          model: cfg.model,
          temperature: 0.7,
          response_format: { type: 'json_object' },
          messages: [{ role: 'user', content: prompt }]
        })
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      const content = data?.choices?.[0]?.message?.content || '{}';
      variant = safeParseLlmJson(content);
    } else {
      const headers = { 'Content-Type': 'application/json' };
      if (cfg.syncToken) headers['X-Sync-Token'] = cfg.syncToken;
      const resp = await fetch('/api/ai/variant', {
        method: 'POST',
        headers,
        body: JSON.stringify({ card_id: card.id })
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      variant = await resp.json();
    }

    renderMath(document.getElementById('variantProblem'), variant.problem || '（生成失败，请重试）', variant.svg || '');
    renderMath(document.getElementById('variantHint'), variant.hint || '（暂无提示）');
    renderMath(document.getElementById('variantSolution'), variant.solution || '（暂无解析）');
    document.getElementById('btnVarHint').classList.remove('hidden');
    document.getElementById('variantHint').classList.add('hidden');
    document.getElementById('btnVarSol').classList.remove('hidden');
    document.getElementById('variantSolution').classList.add('hidden');
    sec.classList.remove('hidden');
    sec.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (err) {
    const tip = cfg.key
      ? '请检查网络或 DeepSeek API Key 是否有效'
      : '可在首页右上角 ⚙️ 填入 DeepSeek Key 开启免电脑直连模式';
    alert(`变式题生成失败：${err.message}\n（${tip}）`);
  } finally {
    btn.disabled = false;
    btn.textContent = '✨ AI 来一道同款变式题';
  }
}
function showVariantHint() {
  document.getElementById('btnVarHint').classList.add('hidden');
  document.getElementById('variantHint').classList.remove('hidden');
}
function showVariantSolution() {
  document.getElementById('btnVarSol').classList.add('hidden');
  document.getElementById('variantSolution').classList.remove('hidden');
}

function round2(v) { return Math.round(v * 100) / 100; }

function applyLocalSm2(card, rating) {
  let ef = Math.max(1.3, Math.min(3.0, round2(Number(card.ease_factor || 2.5))));
  let count = Number(card.review_count || 0);
  let mastery = card.mastery || 0;
  let days = 1;
  if (rating === 'forgot') {
    mastery = 1; count = 0; ef = Math.max(1.3, round2(ef - 0.2)); days = 1;
  } else if (rating === 'hard') {
    mastery = 2; count += 1; ef = Math.max(1.3, round2(ef - 0.1));
    days = count <= 1 ? 2 : Math.max(2, Math.round(count * 1.5));
  } else {
    mastery = 3; count += 1; ef = Math.min(3.0, round2(ef + 0.1));
    days = count === 1 ? 3 : (count === 2 ? 7 : Math.min(60, Math.round(7 * Math.pow(ef, count - 2))));
  }
  const next = todayStr(days);
  return { ...card, mastery, review_count: count, ease_factor: ef, next_review: next, last_reviewed: todayStr() };
}

async function submitRating(rating) {
  const card = session.queue[session.index];
  const updated = applyLocalSm2(card, rating);
  allCards = allCards.map(c => c.id === card.id ? updated : c);
  saveLocalCards();
  recordDailyStudyTick();

  if (rating === 'easy') session.easy++;
  else if (rating === 'hard') session.hard++;
  else session.forgot++;

  if (!IS_PUBLIC_STATIC) {
    const revUuid = genUuid();
    const reviewedAt = todayStr();
    const cfg = loadAiCfg();
    const headers = { 'Content-Type': 'application/json' };
    if (cfg.syncToken) headers['X-Sync-Token'] = cfg.syncToken;
    fetch('/api/review', {
      method: 'POST',
      headers,
      body: JSON.stringify({ card_id: card.id, rating, uuid: revUuid, reviewed_at: reviewedAt })
    }).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); }).catch(() => {
      const p = loadPending();
      p.push({ card_id: card.id, rating, uuid: revUuid, reviewed_at: reviewedAt });
      savePending(p);
    });
  }

  if (session.index + 1 < session.queue.length) {
    session.index += 1;
    renderStudyCard();
  } else {
    const msg = `🎉 本轮完成 ${session.queue.length} 题！秒杀 ${session.easy} · 卡壳 ${session.hard} · 待强化 ${session.forgot}`;
    exitStudyView();
    showBanner(msg);
  }
}

// ==================== ⚡ 考前 10 秒速刷 ====================
function startFlashSprint() {
  const pool = getFilteredCards().filter(c => c.trigger_reflex || c.pitfalls || c.core_concept);
  if (!pool.length) {
    showBanner('当前筛选下暂无可速刷的知识点卡片');
    return;
  }
  const shuffled = [...pool].sort(() => Math.random() - 0.5).slice(0, 15);
  flashSession = { queue: shuffled, index: 0, flipped: false, nailed: 0, retry: 0, finished: false };

  document.getElementById('homeTopbar').classList.add('hidden');
  document.getElementById('mainBottombar').classList.add('hidden');
  document.getElementById('viewHome').classList.add('hidden');
  document.getElementById('viewGraph').classList.add('hidden');
  document.getElementById('viewAnalytics').classList.add('hidden');

  document.getElementById('flashTopbar').classList.remove('hidden');
  document.getElementById('flashProgressBar').classList.remove('hidden');
  document.getElementById('viewFlash').classList.remove('hidden');
  document.getElementById('flashBar').classList.remove('hidden');
  renderFlashCard();
}

function exitFlashSprint() {
  flashSession = null;
  document.getElementById('flashTopbar').classList.add('hidden');
  document.getElementById('flashProgressBar').classList.add('hidden');
  document.getElementById('viewFlash').classList.add('hidden');
  document.getElementById('flashBar').classList.add('hidden');

  document.getElementById('homeTopbar').classList.remove('hidden');
  document.getElementById('mainBottombar').classList.remove('hidden');
  switchTab('home');
  renderHome();
}

function toggleFlashFlip() {
  if (!flashSession || flashSession.finished) return;
  flashSession.flipped = !flashSession.flipped;
  renderFlashCard();
}

function flashNext(nailed) {
  if (!flashSession || flashSession.finished) return;
  const card = flashSession.queue[flashSession.index];
  if (nailed) {
    flashSession.nailed++;
    recordDailyStudyTick();
  } else {
    flashSession.retry++;
    flashSession.queue.push(card);
  }
  flashSession.flipped = false;
  if (flashSession.index + 1 < flashSession.queue.length) {
    flashSession.index++;
  } else {
    flashSession.finished = true;
  }
  renderFlashCard();
}

function renderFlashCard() {
  const fs = flashSession;
  const box = document.getElementById('flashContent');
  document.getElementById('flashProgressFill').style.width = `${((fs.index + (fs.finished ? 1 : 0)) / Math.max(1, fs.queue.length)) * 100}%`;

  if (fs.finished) {
    document.getElementById('flashBar').classList.add('hidden');
    document.getElementById('flashTitle').textContent = '⚡ 10 秒速刷通关！';
    box.innerHTML = `<div class="section" style="text-align:center;padding:32px 20px;">
      <div style="font-size:44px;margin-bottom:8px;">✅</div>
      <div style="font-size:19px;font-weight:700;">本轮 10 秒速刷通关！</div>
      <div style="font-size:14px;color:#475569;margin:10px 0 18px;">秒记牢：<b>${fs.nailed}</b> 张 ｜ 回炉巩固：<b>${fs.retry}</b> 张</div>
      <button class="btn btn-primary" style="width:100%;padding:12px;" onclick="exitFlashSprint()">返回题库</button>
    </div>`;
    return;
  }

  const card = fs.queue[fs.index];
  document.getElementById('flashTitle').textContent = `⚡ 10 秒速刷 (${fs.index + 1}/${fs.queue.length})`;
  const chName = (card.chapter || '').replace(/^[^_]+_/, '');

  if (!fs.flipped) {
    box.innerHTML = `<div class="flash-card" onclick="toggleFlashFlip()">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span class="badge" style="background:#FEF3C7;color:#B45309;">${chName}</span>
        <span style="font-size:12px;color:#94A3B8;">点击卡片翻面</span>
      </div>
      <div style="font-size:21px;font-weight:700;margin-top:4px;">${card.title}</div>
      <div class="flash-prompt">
        <div style="font-weight:700;color:#1D4ED8;margin-bottom:4px;">考考自己（先在脑子里默念 3 秒）：</div>
        <div>1. 看到这类题，我的第一破题条件反射是什么？</div>
        <div>2. 这类题最容易丢分的隐藏坑位有哪些？</div>
      </div>
      <div style="margin-top:auto;text-align:center;color:#3B82F6;font-size:13px;font-weight:600;padding-top:16px;">👆 点击任意位置翻开核心口诀与避坑</div>
    </div>`;
  } else {
    box.innerHTML = `<div class="flash-card" onclick="toggleFlashFlip()">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span class="badge" style="background:#FEF3C7;color:#B45309;">${chName}</span>
        <span style="font-size:12px;color:#10B981;font-weight:600;">已翻面</span>
      </div>
      <div style="font-size:20px;font-weight:700;">${card.title}</div>
      ${card.trigger_reflex ? `<div class="flash-sub-block"><div style="font-size:13px;font-weight:700;color:#D97706;margin-bottom:4px;">💡 破题条件反射</div><div class="math-body" id="flReflex" style="font-size:15px;"></div></div>` : ''}
      ${card.pitfalls ? `<div class="flash-sub-block" style="background:#FEF2F2;"><div style="font-size:13px;font-weight:700;color:#DC2626;margin-bottom:4px;">⚠️ 易错禁区（防丢分！）</div><div class="math-body" id="flPitfalls" style="font-size:15px;color:#B91C1C;"></div></div>` : ''}
      ${card.core_concept ? `<div class="flash-sub-block" style="background:#EFF6FF;"><div style="font-size:13px;font-weight:700;color:#2563EB;margin-bottom:4px;">🎯 核心思路</div><div class="math-body" id="flConcept" style="font-size:15px;"></div></div>` : ''}
    </div>`;
    if (card.trigger_reflex) renderMath(document.getElementById('flReflex'), card.trigger_reflex);
    if (card.pitfalls) renderMath(document.getElementById('flPitfalls'), card.pitfalls);
    if (card.core_concept) renderMath(document.getElementById('flConcept'), card.core_concept);
  }
}

// ==================== 📊 学情看板 ====================
function renderAnalytics() {
  const daily = loadDailyStats();
  const today = todayStr();
  const studiedToday = Math.max(daily[today] || 0, allCards.filter(c => c.last_reviewed === today).length);
  const masteredTotal = allCards.filter(c => (c.mastery || 0) >= 3).length;

  let streak = 0;
  for (let i = 0; i < 365; i++) {
    const d = todayStr(-i);
    const cnt = daily[d] || 0;
    if (cnt > 0 || (i === 0 && studiedToday > 0)) streak++;
    else if (i > 0) break;
  }

  document.getElementById('anStreak').textContent = `${streak} 天`;
  document.getElementById('anToday').textContent = `${studiedToday} 次`;
  document.getElementById('anRate').textContent = allCards.length ? `${Math.round((masteredTotal * 100) / allCards.length)}%` : '0%';

  // 28 天热力图
  const grid = document.getElementById('heatmapGrid');
  const cells = [];
  for (let i = 27; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = todayStr(-i);
    const cnt = i === 0 ? studiedToday : (daily[key] || 0);
    const bg = cnt >= 15 ? '#15803D' : cnt >= 8 ? '#22C55E' : cnt >= 3 ? '#86EFAC' : cnt >= 1 ? '#DCFCE7' : '#F1F5F9';
    const fg = cnt >= 8 ? '#FFFFFF' : '#64748B';
    const fw = i === 0 ? '700' : '400';
    cells.push(`<div class="heat-cell" title="${key}: ${cnt}次" style="background:${bg};color:${fg};font-weight:${fw};">${d.getDate()}</div>`);
  }
  grid.innerHTML = cells.join('');

  // 各章掌握度
  const map = new Map();
  allCards.forEach(c => {
    const ch = c.chapter || '未分类';
    if (!map.has(ch)) map.set(ch, []);
    map.get(ch).push(c);
  });
  const chList = Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0], 'zh'));
  document.getElementById('chapterProgressList').innerHTML = chList.map(([ch, list]) => {
    const mastered = list.filter(c => (c.mastery || 0) >= 3).length;
    const touched = list.filter(c => (c.mastery || 0) >= 1).length;
    const pct = list.length ? Math.round((mastered * 100) / list.length) : 0;
    const barColor = pct >= 80 ? '#10B981' : '#3B82F6';
    return `<div class="card-item" onclick="jumpToChapter('${ch.replace(/'/g, "\\'")}')">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <div class="card-title" style="font-size:14px;">${ch.replace(/^[^_]+_/, '')}</div>
        <span style="font-size:12px;font-weight:600;color:#2563EB;flex-shrink:0;">已秒杀 ${mastered} / ${list.length}</span>
      </div>
      <div class="ch-prog-track"><div class="ch-prog-fill" style="width:${pct}%;background:${barColor};"></div></div>
      <div class="card-sub">已学过 ${touched} 张 · 点击专注攻克本章</div>
    </div>`;
  }).join('');
}

function jumpToChapter(ch) {
  selectedBook = '全部课本';
  selectedChapter = ch;
  filterMode = 3;
  switchTab('home');
  renderHome();
}

function switchTab(tab, graphModeIndex = null) {
  currentTab = tab;
  document.getElementById('viewHome').classList.toggle('hidden', tab !== 'home');
  document.getElementById('viewGraph').classList.toggle('hidden', tab !== 'graph');
  document.getElementById('viewAnalytics').classList.toggle('hidden', tab !== 'analytics');

  document.getElementById('navCards').classList.toggle('active', tab === 'home');
  document.getElementById('navGraph').classList.toggle('active', tab === 'graph');
  document.getElementById('navAnalytics').classList.toggle('active', tab === 'analytics');

  const titles = { home: '高中数学陪学', graph: '互动数学图像', analytics: '学情看板' };
  document.getElementById('topbarTitle').textContent = titles[tab] || '高中数学陪学';

  if (tab === 'analytics') renderAnalytics();
  if (tab === 'graph' && graphModeIndex !== null) {
    const frame = document.getElementById('graphFrame');
    if (frame && frame.contentWindow) {
      frame.contentWindow.postMessage({ selectMode: graphModeIndex }, '*');
    }
  }
}

// ==================== AI 苏格拉底导学 ====================
async function openTutor() {
  tutorHistory = [{ role: 'user', content: '老师，这道题我有点卡壳，能一步步带我想到第一步该怎么下手吗？' }];
  document.getElementById('tutorModal').classList.remove('hidden');
  renderTutorMessages();
  const el = document.getElementById('tutorList');
  const tip = document.createElement('div');
  tip.className = 'tutor-msg ai';
  tip.textContent = '导学老师正在审题并准备第一步提问...';
  el.appendChild(tip);
  await callTutorApi();
}
function closeTutor() { document.getElementById('tutorModal').classList.add('hidden'); }

function renderTutorMessages() {
  const el = document.getElementById('tutorList');
  el.innerHTML = '';
  tutorHistory.forEach(m => {
    const div = document.createElement('div');
    div.className = `tutor-msg ${m.role === 'user' ? 'user' : 'ai'}`;
    renderMath(div, m.content);
    el.appendChild(div);
  });
  el.scrollTop = el.scrollHeight;
}

async function callTutorApi() {
  const card = session.queue[session.index];
  const cfg = loadAiCfg();
  try {
    if (cfg.key) {
      const endpoint = cfg.url.endsWith('/v1') ? `${cfg.url}/chat/completions` : `${cfg.url}/v1/chat/completions`;
      const sysPrompt =
        '你是一位温柔、思路极其清晰的高中数学苏格拉底式导学老师。\n' +
        '【核心铁律】\n' +
        '1. 绝对不要一次性把完整答案或最终得数直接吐给学生！\n' +
        '2. 每次回复只推进 1 个微步骤，先肯定学生答对的部分（若答偏则温和指出卡点），然后只抛 1 个小问题引导他自己想出下一步。\n' +
        '3. 语言简短口语化，数学公式用标准 LaTeX（行内 $...$）。\n' +
        '4. 只有当学生自己把关键步骤推完并算出答案后，才做简短总结，并询问要不要来 1 道变式小题巩固。\n\n' +
        `【当前题卡背景】\n标题：${card.title}\n核心思路：${card.core_concept || ''}\n易错禁区：${card.pitfalls || ''}\n题干：${card.problem || ''}\n标准参考解析（仅供核对思路，绝不可直接照抄剧透）：${card.solution || ''}`;
      const msgs = [{ role: 'system', content: sysPrompt }];
      if (tutorHistory.length === 0) {
        msgs.push({ role: 'user', content: '老师，这道题我有点卡壳，能一步步带我想到第一步该怎么下手吗？' });
      } else {
        tutorHistory.slice(-12).forEach(m => msgs.push({ role: m.role, content: m.content }));
      }
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${cfg.key}` },
        body: JSON.stringify({ model: cfg.model, temperature: 0.4, messages: msgs })
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      const reply = data?.choices?.[0]?.message?.content || '';
      tutorHistory.push({ role: 'assistant', content: reply || '（AI 暂时走神了，再试一次吧）' });
    } else {
      const headers = { 'Content-Type': 'application/json' };
      if (cfg.syncToken) headers['X-Sync-Token'] = cfg.syncToken;
      const resp = await fetch('/api/ai/tutor', {
        method: 'POST',
        headers,
        body: JSON.stringify({ card_id: card.id, messages: tutorHistory })
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      tutorHistory.push({ role: 'assistant', content: data.reply || '' });
    }
  } catch (err) {
    const tip = cfg.key
      ? '（请检查网络或 DeepSeek API Key 是否有效）'
      : '（可在首页右上角 ⚙️ 设置里填入 DeepSeek Key 开启免电脑直连模式）';
    tutorHistory.push({ role: 'assistant', content: `AI 导学请求失败：${err.message} ${tip}` });
  }
  renderTutorMessages();
}

async function sendTutor() {
  const inp = document.getElementById('tutorInput');
  const txt = inp.value.trim();
  if (!txt) return;
  inp.value = '';
  tutorHistory.push({ role: 'user', content: txt });
  renderTutorMessages();
  await callTutorApi();
}

// ==================== 草稿纸（Apple Pencil / 星闪笔防手掌误触 + 局部擦/整线擦） ====================
let padTool = 'pen';
let padColor = '#1E293B';
let padPenSize = 3.5;
let padEraserSize = 24;
let padPalmReject = false;
let padShowProblem = true;
let padPanX = 0, padPanY = 0;
let padStrokes = [];
let padUndoStack = [];
let padActiveStroke = null;
let padActivePointerId = null;

function openPad() {
  const card = session ? session.queue[session.index] : null;
  const pBox = document.getElementById('padProblemBox');
  if (card && card.problem) {
    renderMath(pBox, card.problem);
    pBox.classList.toggle('hidden', !padShowProblem);
  } else {
    pBox.classList.add('hidden');
  }
  document.getElementById('padModal').classList.remove('hidden');
  setTimeout(padResizeAndDraw, 30);
}
function closePad() { document.getElementById('padModal').classList.add('hidden'); }
function padToggleProblem() {
  padShowProblem = !padShowProblem;
  document.getElementById('padProblemBox').classList.toggle('hidden', !padShowProblem);
  document.getElementById('btnPadProblem').textContent = padShowProblem ? '藏题' : '看题';
  setTimeout(padResizeAndDraw, 20);
}
function padResetPan() { padPanX = 0; padPanY = 0; padResizeAndDraw(); }

function padSetTool(t) {
  padTool = t;
  document.getElementById('toolPen').className = t === 'pen' ? 'btn btn-primary' : 'btn btn-outline';
  document.getElementById('toolPixel').className = t === 'pixel' ? 'btn btn-primary' : 'btn btn-outline';
  document.getElementById('toolStroke').className = t === 'stroke' ? 'btn btn-primary' : 'btn btn-outline';
  document.getElementById('toolPan').className = t === 'pan' ? 'btn btn-primary' : 'btn btn-outline';
  updatePadSizeLabel();
}
function padTogglePalm() {
  padPalmReject = !padPalmReject;
  const b = document.getElementById('btnPalm');
  b.className = padPalmReject ? 'btn btn-primary' : 'btn btn-outline';
  b.textContent = padPalmReject ? '防误触:开' : '防误触';
}
function padSetColor(c, dot) {
  padColor = c;
  padSetTool('pen');
  document.querySelectorAll('.color-dot').forEach(d => d.classList.remove('active'));
  dot.classList.add('active');
}
function updatePadSizeLabel() {
  const b = document.getElementById('btnPadSize');
  b.textContent = padTool === 'pixel' ? (padEraserSize < 32 ? '小擦' : '大擦') : (padPenSize < 5 ? '细笔' : '粗笔');
}
function padToggleSize() {
  if (padTool === 'pixel') padEraserSize = padEraserSize < 32 ? 42 : 20;
  else padPenSize = padPenSize < 5 ? 6.5 : 3.2;
  updatePadSizeLabel();
}
function padUndo() {
  if (!padUndoStack.length) return;
  const act = padUndoStack.pop();
  if (act.type === 'add') {
    const idx = padStrokes.lastIndexOf(act.stroke);
    if (idx >= 0) padStrokes.splice(idx, 1);
  } else if (act.type === 'remove') {
    padStrokes.push(...act.removed);
  }
  padRedrawInk();
}
function padClear() {
  if (!padStrokes.length) return;
  padUndoStack.push({ type: 'remove', removed: [...padStrokes] });
  padStrokes = [];
  padRedrawInk();
}

function padDrawGrid() {
  const cv = document.getElementById('padGridCv');
  const dpr = window.devicePixelRatio || 1;
  const w = cv.width / dpr, h = cv.height / dpr;
  const gctx = cv.getContext('2d');
  gctx.clearRect(0, 0, w, h);
  gctx.strokeStyle = '#D6DEE8';
  gctx.lineWidth = 1.15;
  const step = 28;
  const sx = padPanX - Math.floor(padPanX / step) * step;
  const sy = padPanY - Math.floor(padPanY / step) * step;
  for (let x = sx; x < w; x += step) { gctx.beginPath(); gctx.moveTo(x, 0); gctx.lineTo(x, h); gctx.stroke(); }
  for (let y = sy; y < h; y += step) { gctx.beginPath(); gctx.moveTo(0, y); gctx.lineTo(w, y); gctx.stroke(); }
}

function padResizeAndDraw() {
  const stage = document.getElementById('padStage');
  const dpr = window.devicePixelRatio || 1;
  const w = stage.clientWidth || 340, h = stage.clientHeight || 400;
  ['padGridCv', 'padInkCv'].forEach(id => {
    const cv = document.getElementById(id);
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    cv.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
  });
  padDrawGrid();
  padRedrawInk();
}

function drawSmoothLine(ctx, s) {
  const pts = s.points;
  if (!pts.length) return;
  ctx.save();
  ctx.globalCompositeOperation = s.clear ? 'destination-out' : 'source-over';
  ctx.strokeStyle = s.clear ? '#000' : s.color;
  ctx.fillStyle = s.clear ? '#000' : s.color;
  ctx.lineWidth = s.width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (pts.length === 1) {
    ctx.beginPath(); ctx.arc(pts[0].x + padPanX, pts[0].y + padPanY, s.width * 0.5, 0, Math.PI * 2); ctx.fill();
  } else {
    ctx.beginPath(); ctx.moveTo(pts[0].x + padPanX, pts[0].y + padPanY);
    for (let i = 1; i < pts.length - 1; i++) {
      const p1x = pts[i].x + padPanX, p1y = pts[i].y + padPanY;
      const p2x = pts[i + 1].x + padPanX, p2y = pts[i + 1].y + padPanY;
      ctx.quadraticCurveTo(p1x, p1y, (p1x + p2x) * 0.5, (p1y + p2y) * 0.5);
    }
    ctx.lineTo(pts[pts.length - 1].x + padPanX, pts[pts.length - 1].y + padPanY);
    ctx.stroke();
  }
  ctx.restore();
}

function padRedrawInk() {
  const cv = document.getElementById('padInkCv');
  const dpr = window.devicePixelRatio || 1;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, cv.width / dpr, cv.height / dpr);
  padStrokes.forEach(s => drawSmoothLine(ctx, s));
  if (padActiveStroke) drawSmoothLine(ctx, padActiveStroke);
}

function ptNearStroke(p, s, r) {
  for (let i = 0; i < s.points.length; i++) {
    if (Math.hypot(p.x - s.points[i].x, p.y - s.points[i].y) <= r) return true;
  }
  return false;
}

(function bindPadPointer() {
  const cv = document.getElementById('padInkCv');
  let erasedInStroke = [];
  let lastScreenX = 0, lastScreenY = 0;

  function getScreenPt(e) {
    const rect = cv.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }
  function toWorldPt(sp) { return { x: sp.x - padPanX, y: sp.y - padPanY }; }

  cv.addEventListener('pointerdown', e => {
    if (padTool !== 'pan') {
      if (e.pointerType === 'pen' && !padPalmReject) {
        padPalmReject = true;
        const b = document.getElementById('btnPalm');
        b.className = 'btn btn-primary';
        b.textContent = '防误触:开';
      }
      if (padPalmReject && e.pointerType !== 'pen') return;
    }
    e.preventDefault();
    cv.setPointerCapture(e.pointerId);
    padActivePointerId = e.pointerId;
    const sp = getScreenPt(e);
    lastScreenX = sp.x; lastScreenY = sp.y;
    const pt = toWorldPt(sp);

    if (padTool === 'pan') return;
    if (padTool === 'stroke') {
      erasedInStroke = [];
      const hit = padStrokes.filter(s => !s.clear && ptNearStroke(pt, s, 20));
      if (hit.length) {
        padStrokes = padStrokes.filter(s => !hit.includes(s));
        erasedInStroke.push(...hit);
        padRedrawInk();
      }
    } else {
      const isClear = padTool === 'pixel';
      padActiveStroke = {
        color: padColor,
        width: isClear ? padEraserSize : padPenSize,
        clear: isClear,
        points: [pt]
      };
      padRedrawInk();
    }
  });

  cv.addEventListener('pointermove', e => {
    if (e.pointerId !== padActivePointerId) return;
    e.preventDefault();
    if (padTool === 'pan') {
      const sp = getScreenPt(e);
      padPanX = Math.max(-2400, Math.min(2400, padPanX + (sp.x - lastScreenX)));
      padPanY = Math.max(-2400, Math.min(2400, padPanY + (sp.y - lastScreenY)));
      lastScreenX = sp.x; lastScreenY = sp.y;
      padDrawGrid();
      padRedrawInk();
      return;
    }
    const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [e];
    if (padTool === 'stroke') {
      events.forEach(ev => {
        const pt = toWorldPt(getScreenPt(ev));
        const hit = padStrokes.filter(s => !s.clear && ptNearStroke(pt, s, 20));
        if (hit.length) {
          padStrokes = padStrokes.filter(s => !hit.includes(s));
          erasedInStroke.push(...hit);
        }
      });
      padRedrawInk();
    } else if (padActiveStroke) {
      events.forEach(ev => {
        const pt = toWorldPt(getScreenPt(ev));
        const last = padActiveStroke.points[padActiveStroke.points.length - 1];
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 1.2) {
          padActiveStroke.points.push(pt);
        }
      });
      padRedrawInk();
    }
  });

  function finishPointer(e) {
    if (e.pointerId !== padActivePointerId) return;
    padActivePointerId = null;
    if (padTool === 'stroke') {
      if (erasedInStroke.length) padUndoStack.push({ type: 'remove', removed: erasedInStroke });
      erasedInStroke = [];
    } else if (padActiveStroke) {
      padStrokes.push(padActiveStroke);
      padUndoStack.push({ type: 'add', stroke: padActiveStroke });
      padActiveStroke = null;
      padRedrawInk();
    }
  }
  cv.addEventListener('pointerup', finishPointer);
  cv.addEventListener('pointercancel', finishPointer);
})();

// 绑定事件
document.getElementById('searchInput').addEventListener('input', e => { searchQuery = e.target.value; renderHome(); });
document.getElementById('btnStartSession').addEventListener('click', () => {
  const list = getFilteredCards();
  if (list.length) { session = { queue: list.slice(0, 10), index: 0, easy: 0, hard: 0, forgot: 0 }; enterStudyView(); }
});
document.getElementById('btnFlashSprint').addEventListener('click', startFlashSprint);
document.getElementById('btnFlashBack').addEventListener('click', exitFlashSprint);
document.getElementById('btnGenVariant').addEventListener('click', generateVariant);
document.getElementById('btnSync').addEventListener('click', () => syncWithPc(false));
document.getElementById('btnSettings').addEventListener('click', openSettings);
document.getElementById('btnIosTip').addEventListener('click', () => {
  alert('iPhone / iPad 安装成独立 App 方法：\n1. 用 Safari 浏览器打开当前网址\n2. 点底部（或右上角）的「分享」按钮\n3. 选择「添加到主屏幕」即可拥有专属图标与全屏体验！');
});
document.getElementById('btnBack').addEventListener('click', exitStudyView);
document.getElementById('btnShowHint').addEventListener('click', () => {
  document.getElementById('btnShowHint').classList.add('hidden');
  document.getElementById('secHint').classList.remove('hidden');
});
document.getElementById('btnShowSolution').addEventListener('click', () => {
  document.getElementById('btnShowSolution').classList.add('hidden');
  document.getElementById('secSolution').classList.remove('hidden');
  document.getElementById('secPitfalls').classList.remove('hidden');
  const card = session.queue[session.index];
  if (card.video_jump_url) document.getElementById('btnBiliJump').classList.remove('hidden');
});
document.getElementById('btnOpenPad').addEventListener('click', openPad);
document.getElementById('btnOpenTutor').addEventListener('click', openTutor);
document.getElementById('tutorInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') sendTutor();
});

initCards();
