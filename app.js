/* 高中数学陪学 PWA (iOS / iPad / 全平台通用) */
const STORAGE_CARDS = 'mc_pwa_cards_v1';
const STORAGE_PENDING = 'mc_pwa_pending_v1';
const STORAGE_AI_CFG = 'mc_pwa_ai_cfg_v1';

function loadAiCfg() {
  try {
    const o = JSON.parse(localStorage.getItem(STORAGE_AI_CFG) || '{}');
    return {
      key: (o.key || '').trim(),
      url: (o.url || 'https://api.deepseek.com').trim().replace(/\/+$/, ''),
      model: (o.model || 'deepseek-chat').trim()
    };
  } catch (_) {
    return { key: '', url: 'https://api.deepseek.com', model: 'deepseek-chat' };
  }
}

function openSettings() {
  const cfg = loadAiCfg();
  document.getElementById('setAiKey').value = cfg.key;
  document.getElementById('setAiUrl').value = cfg.url;
  document.getElementById('setAiModel').value = cfg.model;
  document.getElementById('settingsModal').classList.remove('hidden');
}
function closeSettings() { document.getElementById('settingsModal').classList.add('hidden'); }
function saveSettings() {
  const cfg = {
    key: document.getElementById('setAiKey').value.trim(),
    url: (document.getElementById('setAiUrl').value.trim() || 'https://api.deepseek.com').replace(/\/+$/, ''),
    model: document.getElementById('setAiModel').value.trim() || 'deepseek-chat'
  };
  try { localStorage.setItem(STORAGE_AI_CFG, JSON.stringify(cfg)); } catch (_) {}
  closeSettings();
  showBanner(cfg.key ? '已开启 AI 导学直连模式（免开电脑、外网随时可用）' : '已切换回 PC 局域网导学模式');
}

let allCards = [];
let filterMode = 0; // 0今日到期 1薄弱专攻 2全部
let selectedChapter = '全部章节';
let searchQuery = '';
let session = null; // { queue, index, easy, hard, forgot }
let tutorHistory = [];

function todayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function showBanner(text) {
  document.getElementById('bannerText').textContent = text;
  document.getElementById('banner').classList.remove('hidden');
}
function hideBanner() {
  document.getElementById('banner').classList.add('hidden');
}

function renderMath(el, rawText) {
  el.textContent = rawText || '';
  el.innerHTML = el.innerHTML.replace(/\n/g, '<br/>');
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
  try { return JSON.parse(localStorage.getItem(STORAGE_PENDING) || '[]'); } catch (_) { return []; }
}
function savePending(arr) {
  try { localStorage.setItem(STORAGE_PENDING, JSON.stringify(arr)); } catch (_) {}
}

async function initCards() {
  try {
    const cached = JSON.parse(localStorage.getItem(STORAGE_CARDS) || '[]');
    if (Array.isArray(cached) && cached.length > 0) {
      allCards = cached;
      renderHome();
    }
  } catch (_) {}

  // 优先尝试连 PC 同步服务，连不上自动加载内置 293 张静态题库
  const ok = await syncWithPc(true);
  if (!ok && allCards.length === 0) {
    try {
      const r = await fetch('builtin_cards.json');
      if (r.ok) {
        allCards = await r.json();
        saveLocalCards();
        showBanner(`已加载内置离线题库（共 ${allCards.length} 张卡片）`);
        renderHome();
      }
    } catch (_) {}
  }
}

async function syncWithPc(silent = false) {
  const btn = document.getElementById('btnSync');
  btn.textContent = '同步中...';
  btn.disabled = true;
  try {
    const pending = loadPending();
    if (pending.length > 0) {
      await fetch('/api/reviews/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reviews: pending })
      });
      savePending([]);
    }
    const resp = await fetch('/api/cards');
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    allCards = data.cards || [];
    saveLocalCards();
    renderHome();
    if (!silent) showBanner(`同步成功：已从 Obsidian 获取 ${allCards.length} 张最新卡片`);
    return true;
  } catch (err) {
    if (!silent) showBanner('未连接到 PC 同步服务，当前使用本地离线题库（照常可刷题）');
    return false;
  } finally {
    btn.textContent = '同步PC';
    btn.disabled = false;
  }
}

function getFilteredCards() {
  const today = todayStr();
  const due = allCards.filter(c => !c.next_review || c.next_review <= today);
  const studied = allCards.filter(c => c.last_reviewed === today);
  const weak = allCards.filter(c => (c.mastery || 0) <= 1);
  const base = filterMode === 0 ? due : (filterMode === 1 ? studied : (filterMode === 2 ? weak : allCards));
  const q = searchQuery.trim().toLowerCase();
  return base.filter(c => {
    const okCh = selectedChapter === '全部章节' || c.chapter === selectedChapter;
    const okQ = !q ||
      (c.title || '').toLowerCase().includes(q) ||
      (c.problem || '').toLowerCase().includes(q) ||
      (c.tags || []).some(t => String(t).toLowerCase().includes(q));
    return okCh && okQ;
  });
}

function shortChapter(ch) {
  const idx = ch.indexOf('_');
  const s = idx >= 0 ? ch.slice(idx + 1) : ch;
  return s.length > 10 ? s.slice(0, 10) + '…' : s;
}

function renderHome() {
  const today = todayStr();
  const dueCount = allCards.filter(c => !c.next_review || c.next_review <= today).length;
  const studiedCount = allCards.filter(c => c.last_reviewed === today).length;
  const weakCount = allCards.filter(c => (c.mastery || 0) <= 1).length;
  document.getElementById('statDue').textContent = dueCount;
  document.getElementById('statStudied').textContent = studiedCount;
  document.getElementById('statWeak').textContent = weakCount;
  document.getElementById('statTotal').textContent = allCards.length;

  const modeEl = document.getElementById('modeChips');
  modeEl.innerHTML = [
    [`今日到期 (${dueCount})`, 0],
    [`今日已学 (${studiedCount})`, 1],
    [`薄弱专攻 (${weakCount})`, 2],
    [`全部 (${allCards.length})`, 3]
  ].map(([lbl, m]) =>
    `<button class="chip ${filterMode === m ? 'active' : ''}" onclick="setFilterMode(${m})">${lbl}</button>`
  ).join('');

  const chapters = ['全部章节', ...Array.from(new Set(allCards.map(c => c.chapter).filter(Boolean))).sort()];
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
  listEl.innerHTML = list.map((c, idx) => {
    const [bText, bColor] = badgeMap[c.mastery] || badgeMap[0];
    return `<div class="card-item" onclick="openFromIndex(${idx})">
      <div class="card-head">
        <div class="card-title">${c.title}</div>
        <span class="badge" style="color:${bColor};background:${bColor}22">${bText}</span>
      </div>
      <div class="card-meta">${c.book || ''} · ${(c.chapter || '').replace(/^[^_]+_/, '')}</div>
      <div class="card-sub">下次复习：${c.next_review || today} | ${c.type || '题型卡片'}</div>
    </div>`;
  }).join('');
}

function setFilterMode(m) { filterMode = m; renderHome(); }
function setChapter(ch) { selectedChapter = ch; renderHome(); }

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
  document.getElementById('viewHome').classList.remove('hidden');
  renderHome();
}

function renderStudyCard() {
  const card = session.queue[session.index];
  document.getElementById('studyTitle').textContent = `${card.title} (${session.index + 1}/${session.queue.length})`;
  document.getElementById('studyProgressFill').style.width = `${((session.index + 1) / session.queue.length) * 100}%`;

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

  const jumpBtn = document.getElementById('btnBiliJump');
  jumpBtn.classList.add('hidden');
  if (card.video_jump_url) {
    jumpBtn.href = card.video_jump_url;
    jumpBtn.textContent = `▶ 直达 B 站：${card.video_label || '跳转到老师讲解秒数'}`;
  }
  document.getElementById('viewStudy').scrollTop = 0;
}

function applyLocalSm2(card, rating) {
  let ef = Math.max(1.3, Math.min(3.0, Number(card.ease_factor || 2.5)));
  let count = Number(card.review_count || 0);
  let mastery = card.mastery || 0;
  let days = 1;
  if (rating === 'forgot') {
    mastery = 1; count = 0; ef = Math.max(1.3, ef - 0.2); days = 1;
  } else if (rating === 'hard') {
    mastery = 2; count += 1; ef = Math.max(1.3, ef - 0.1);
    days = count <= 1 ? 2 : Math.max(2, Math.round(count * 1.5));
  } else {
    mastery = 3; count += 1; ef = Math.min(3.0, ef + 0.1);
    days = count === 1 ? 3 : (count === 2 ? 7 : Math.min(60, Math.round(7 * Math.pow(ef, count - 2))));
  }
  const d = new Date();
  d.setDate(d.getDate() + days);
  const next = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { ...card, mastery, review_count: count, ease_factor: Number(ef.toFixed(2)), next_review: next, last_reviewed: todayStr() };
}

async function submitRating(rating) {
  const card = session.queue[session.index];
  const updated = applyLocalSm2(card, rating);
  allCards = allCards.map(c => c.id === card.id ? updated : c);
  saveLocalCards();

  if (rating === 'easy') session.easy++;
  else if (rating === 'hard') session.hard++;
  else session.forgot++;

  fetch('/api/review', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ card_id: card.id, rating })
  }).catch(() => {
    const p = loadPending();
    p.push({ card_id: card.id, rating });
    savePending(p);
  });

  if (session.index + 1 < session.queue.length) {
    session.index += 1;
    renderStudyCard();
  } else {
    const msg = `🎉 本轮完成 ${session.queue.length} 题！秒杀 ${session.easy} · 卡壳 ${session.hard} · 待强化 ${session.forgot}`;
    exitStudyView();
    showBanner(msg);
  }
}

function switchTab(tab) {
  const isHome = tab === 'home';
  document.getElementById('viewHome').classList.toggle('hidden', !isHome);
  document.getElementById('viewGraph').classList.toggle('hidden', isHome);
  document.getElementById('navCards').classList.toggle('active', isHome);
  document.getElementById('navGraph').classList.toggle('active', !isHome);
  document.getElementById('topbarTitle').textContent = isHome ? '高中数学陪学' : '互动数学图像';
  if (!isHome) {
    setTimeout(() => { graphRenderControls(); graphDraw(); }, 30);
  }
}

// ==================== AI 苏格拉底导学 ====================
async function openTutor() {
  tutorHistory = [];
  document.getElementById('tutorModal').classList.remove('hidden');
  document.getElementById('tutorList').innerHTML = '<div class="tutor-msg ai">导学老师正在审题并准备第一步提问...</div>';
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
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${cfg.key}`
        },
        body: JSON.stringify({ model: cfg.model, temperature: 0.4, messages: msgs })
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      const reply = data?.choices?.[0]?.message?.content || '';
      tutorHistory.push({ role: 'assistant', content: reply || '（AI 暂时走神了，再试一次吧）' });
    } else {
      const resp = await fetch('/api/ai/tutor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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
let padTool = 'pen'; // pen | pixel | stroke | pan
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

// ==================== 4 大双指捏合缩放动态数学图像 ====================
let gMode = 0;
const gState = { a: 1.0, m: 0.0, n: 2.0, A: 1.5, w: 1.0, phi: 0.0, base: 2.0, pa: 1.0, pb: 4.0 };
const gView = { offsetX: 0, offsetY: 0, scale: 48 };

function graphReset() { gView.offsetX = 0; gView.offsetY = 0; gView.scale = 48; graphDraw(); }
function graphZoom(f) { gView.scale = Math.max(10, Math.min(260, gView.scale * f)); graphDraw(); }
function graphSetMode(m, btn) {
  gMode = m;
  document.querySelectorAll('.graph-tab').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  graphReset();
  graphRenderControls();
  graphDraw();
}

function gSlider(id, label, min, max, step, val) {
  return `<div class="ctrl"><div class="ctrl-head"><span>${label}</span>
    <input class="num-input" id="gnum_${id}" type="number" step="${step}" value="${val}" oninput="gOnNum('${id}', this.value)" /></div>
    <input id="grng_${id}" type="range" min="${min}" max="${max}" step="${step}" value="${Math.max(min, Math.min(max, val))}" oninput="gOnSlide('${id}', this.value)" /></div>`;
}
function gOnSlide(k, v) {
  const n = parseFloat(v); if (isNaN(n)) return;
  gState[k] = n; const e = document.getElementById('gnum_' + k); if (e) e.value = n; graphDraw();
}
function gOnNum(k, v) {
  const n = parseFloat(v); if (isNaN(n)) return;
  gState[k] = n;
  const r = document.getElementById('grng_' + k);
  if (r) r.value = Math.max(parseFloat(r.min), Math.min(parseFloat(r.max), n));
  graphDraw();
}

function graphRenderControls() {
  const el = document.getElementById('graphControls');
  if (gMode === 0) {
    el.innerHTML = gSlider('a', '对称轴 a（支持直接输入任意数）', -10, 10, 0.1, gState.a) +
      gSlider('m', '区间左端点 m', -10, 10, 0.2, gState.m) + gSlider('n', '区间右端点 n', -10, 10, 0.2, gState.n);
  } else if (gMode === 1) {
    el.innerHTML = gSlider('A', '振幅 A', -6, 6, 0.1, gState.A) +
      gSlider('w', '角频率 ω', 0.2, 6, 0.1, gState.w) + gSlider('phi', '初相 φ', -6.28, 6.28, 0.1, gState.phi);
  } else if (gMode === 2) {
    el.innerHTML = gSlider('base', '底数 a（a>0 且 a≠1）', 0.1, 10, 0.05, gState.base);
  } else {
    el.innerHTML = gSlider('pa', '一次项系数 a（a≠0）', -5, 5, 0.1, gState.pa) +
      gSlider('pb', '反比例系数 b（b>0对勾，b<0双刀）', -16, 16, 0.2, gState.pb);
  }
}

(function bindGraphGestures() {
  const wrap = document.getElementById('graphWrap');
  let drag = false, lx = 0, ly = 0, pinch = false, ldist = 0, lmx = 0, lmy = 0;
  const dist = (a, b) => Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY);
  const mid = (a, b) => {
    const r = wrap.getBoundingClientRect();
    return { x: (a.clientX + b.clientX) * 0.5 - r.left, y: (a.clientY + b.clientY) * 0.5 - r.top };
  };
  wrap.addEventListener('touchstart', e => {
    if (e.target && e.target.closest && e.target.closest('.zoom-bar')) return;
    e.preventDefault();
    if (e.touches.length === 1) { drag = true; pinch = false; lx = e.touches[0].clientX; ly = e.touches[0].clientY; }
    else if (e.touches.length === 2) { drag = false; pinch = true; ldist = dist(e.touches[0], e.touches[1]); const m = mid(e.touches[0], e.touches[1]); lmx = m.x; lmy = m.y; }
  }, { passive: false });
  wrap.addEventListener('touchmove', e => {
    if (e.touches.length === 2 && pinch) {
      e.preventDefault();
      const d = dist(e.touches[0], e.touches[1]), m = mid(e.touches[0], e.touches[1]);
      if (ldist > 5) {
        const oldS = gView.scale, newS = Math.max(10, Math.min(260, oldS * (d / ldist))), ratio = newS / oldS;
        const w = wrap.clientWidth || 340, h = wrap.clientHeight || 340;
        const cx = w / 2 + gView.offsetX, cy = h / 2 + gView.offsetY;
        gView.scale = newS;
        gView.offsetX = (m.x - (lmx - cx) * ratio) - w / 2;
        gView.offsetY = (m.y - (lmy - cy) * ratio) - h / 2;
      }
      ldist = d; lmx = m.x; lmy = m.y; graphDraw();
    } else if (e.touches.length === 1 && drag) {
      e.preventDefault();
      gView.offsetX += e.touches[0].clientX - lx; gView.offsetY += e.touches[0].clientY - ly;
      lx = e.touches[0].clientX; ly = e.touches[0].clientY; graphDraw();
    }
  }, { passive: false });
  wrap.addEventListener('touchend', e => {
    if (e.touches.length === 1) { pinch = false; drag = true; lx = e.touches[0].clientX; ly = e.touches[0].clientY; }
    else { drag = false; pinch = false; }
  });
})();

function graphDraw() {
  const wrap = document.getElementById('graphWrap');
  const cv = document.getElementById('graphCv');
  const dpr = window.devicePixelRatio || 1;
  const w = wrap.clientWidth || 340, h = wrap.clientHeight || 340;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const cx = w / 2 + gView.offsetX, cy = h / 2 + gView.offsetY, sc = gView.scale;
  const toX = x => cx + x * sc, toY = y => cy - y * sc;
  let step = sc < 20 ? 5 : (sc < 34 ? 2 : (sc > 110 ? 0.5 : 1));
  const minX = Math.floor(-cx / sc / step) * step, maxX = Math.ceil((w - cx) / sc / step) * step;
  const minY = Math.floor((cy - h) / sc / step) * step, maxY = Math.ceil(cy / sc / step) * step;

  ctx.strokeStyle = '#F1F5F9'; ctx.lineWidth = 1; ctx.fillStyle = '#94A3B8'; ctx.font = '10px sans-serif';
  for (let x = minX; x <= maxX + 1e-6; x += step) {
    const px = toX(x); ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, h); ctx.stroke();
    if (Math.abs(x) > 1e-6) ctx.fillText(String(Number(x.toFixed(1))), px + 2, Math.min(h - 6, Math.max(12, cy + 12)));
  }
  for (let y = minY; y <= maxY + 1e-6; y += step) {
    const py = toY(y); ctx.beginPath(); ctx.moveTo(0, py); ctx.lineTo(w, py); ctx.stroke();
    if (Math.abs(y) > 1e-6) ctx.fillText(String(Number(y.toFixed(1))), Math.min(w - 22, Math.max(4, cx + 4)), py - 2);
  }
  ctx.strokeStyle = '#64748B'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(0, cy); ctx.lineTo(w, cy); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx, 0); ctx.lineTo(cx, h); ctx.stroke();

  const info = document.getElementById('graphInfo');
  if (gMode === 0) {
    const a = gState.a, m = Math.min(gState.m, gState.n), n = Math.max(gState.m, gState.n);
    const f = x => (x - a) * (x - a) - 1.5;
    ctx.fillStyle = 'rgba(59,130,246,0.1)'; ctx.fillRect(toX(m), 0, Math.max(2, toX(n) - toX(m)), h);
    ctx.setLineDash([6, 5]); ctx.strokeStyle = '#F97316'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(toX(a), 0); ctx.lineTo(toX(a), h); ctx.stroke(); ctx.setLineDash([]);
    ctx.strokeStyle = '#CBD5E1'; ctx.lineWidth = 2; ctx.beginPath();
    for (let px = 0; px <= w; px += 2) { const y = f((px - cx) / sc); px === 0 ? ctx.moveTo(px, toY(y)) : ctx.lineTo(px, toY(y)); }
    ctx.stroke();
    ctx.strokeStyle = '#2563EB'; ctx.lineWidth = 3.5; ctx.beginPath();
    for (let i = 0; i <= 100; i++) { const x = m + (n - m) * i / 100; i === 0 ? ctx.moveTo(toX(x), toY(f(x))) : ctx.lineTo(toX(x), toY(f(x))); }
    ctx.stroke();
    const minPt = a < m ? m : (a > n ? n : a);
    ctx.fillStyle = '#EF4444'; ctx.beginPath(); ctx.arc(toX(minPt), toY(f(minPt)), 6, 0, Math.PI * 2); ctx.fill();
    info.innerHTML = `<b>f(x) = (x - ${a.toFixed(2)})² - 1.5</b>，区间 [${m.toFixed(1)}, ${n.toFixed(1)}]<br/><span style="color:#DC2626;font-weight:600;">● 最小值在 x=${minPt.toFixed(2)}，值为 ${f(minPt).toFixed(2)}</span>`;
  } else if (gMode === 1) {
    const A = gState.A, wv = Math.abs(gState.w) < 0.05 ? 0.1 : gState.w, phi = gState.phi;
    ctx.strokeStyle = '#CBD5E1'; ctx.lineWidth = 1.5; ctx.beginPath();
    for (let px = 0; px <= w; px += 2) { const y = Math.sin((px - cx) / sc); px === 0 ? ctx.moveTo(px, toY(y)) : ctx.lineTo(px, toY(y)); }
    ctx.stroke();
    ctx.strokeStyle = '#10B981'; ctx.lineWidth = 3; ctx.beginPath();
    for (let px = 0; px <= w; px += 2) { const y = A * Math.sin(wv * ((px - cx) / sc) + phi); px === 0 ? ctx.moveTo(px, toY(y)) : ctx.lineTo(px, toY(y)); }
    ctx.stroke();
    info.innerHTML = `<b>y = ${A.toFixed(2)} sin(${wv.toFixed(2)}x + ${phi.toFixed(2)})</b><br/>振幅 |A|=${Math.abs(A).toFixed(2)}，最小正周期 T=${(2 * Math.PI / Math.abs(wv)).toFixed(2)}`;
  } else if (gMode === 2) {
    let a = gState.base; if (a <= 0.02) a = 0.05; if (Math.abs(a - 1) < 0.02) a = 1.05;
    ctx.setLineDash([6, 5]); ctx.strokeStyle = '#94A3B8'; ctx.beginPath(); ctx.moveTo(toX(minX), toY(minX)); ctx.lineTo(toX(maxX), toY(maxX)); ctx.stroke(); ctx.setLineDash([]);
    ctx.strokeStyle = '#3B82F6'; ctx.lineWidth = 3; ctx.beginPath(); let st = false;
    for (let px = 0; px <= w; px += 2) { const py = toY(Math.pow(a, (px - cx) / sc)); if (py >= -200 && py <= h + 200) { st ? ctx.lineTo(px, py) : ctx.moveTo(px, py); st = true; } else st = false; }
    ctx.stroke();
    ctx.strokeStyle = '#A855F7'; ctx.lineWidth = 3; ctx.beginPath(); st = false;
    for (let px = 0; px <= w; px += 2) { const x = (px - cx) / sc; if (x <= 0.005) { st = false; continue; } const py = toY(Math.log(x) / Math.log(a)); if (py >= -200 && py <= h + 200) { st ? ctx.lineTo(px, py) : ctx.moveTo(px, py); st = true; } else st = false; }
    ctx.stroke();
    info.innerHTML = `<span style="color:#2563EB;font-weight:600;">蓝线 y=${a.toFixed(2)}ˣ</span> 与 <span style="color:#9333EA;font-weight:600;">紫线 y=log_${a.toFixed(2)}(x)</span> 关于 y=x 对称（${a > 1 ? '单调递增' : '单调递减'}）`;
  } else {
    let a = gState.pa; if (Math.abs(a) < 0.05) a = 0.1; const b = gState.pb;
    ctx.setLineDash([6, 5]); ctx.strokeStyle = '#94A3B8'; ctx.beginPath(); ctx.moveTo(toX(minX), toY(a * minX)); ctx.lineTo(toX(maxX), toY(a * maxX)); ctx.stroke(); ctx.setLineDash([]);
    ctx.strokeStyle = '#EC4899'; ctx.lineWidth = 3; ctx.beginPath(); let st = false;
    for (let px = 0; px <= w; px += 2) { const x = (px - cx) / sc; if (Math.abs(x) < 0.04) { st = false; continue; } const py = toY(a * x + b / x); if (py >= -300 && py <= h + 300) { st ? ctx.lineTo(px, py) : ctx.moveTo(px, py); st = true; } else st = false; }
    ctx.stroke();
    if (a * b > 0) {
      const x0 = Math.sqrt(b / a), y0 = a * x0 + b / x0;
      ctx.fillStyle = '#EF4444';
      ctx.beginPath(); ctx.arc(toX(x0), toY(y0), 6, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(toX(-x0), toY(-y0), 6, 0, Math.PI * 2); ctx.fill();
      info.innerHTML = `<b>对勾函数 y = ${a.toFixed(1)}x + (${b.toFixed(1)})/x</b><br/><span style="color:#DC2626;font-weight:600;">● 拐点 (±${x0.toFixed(2)}, ±${y0.toFixed(2)})</span>`;
    } else {
      info.innerHTML = `<b>双刀函数 y = ${a.toFixed(1)}x + (${b.toFixed(1)})/x</b>（各自单调，无拐点）`;
    }
  }
}

// 绑定事件
document.getElementById('searchInput').addEventListener('input', e => { searchQuery = e.target.value; renderHome(); });
document.getElementById('btnStartSession').addEventListener('click', () => {
  const list = getFilteredCards();
  if (list.length) { session = { queue: list.slice(0, 10), index: 0, easy: 0, hard: 0, forgot: 0 }; enterStudyView(); }
});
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

initCards();
