// ===== 主题切换 =====
function getTheme() {
  return localStorage.getItem('theme') || 'light';
}
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const btn = document.getElementById('btn-theme');
  if (btn) btn.textContent = theme === 'dark' ? '☀️' : '🌙';
  localStorage.setItem('theme', theme);
}
function toggleTheme() {
  applyTheme(getTheme() === 'dark' ? 'light' : 'dark');
}

// ===== 全局状态 =====
let currentBank = null;       // 当前题库 ID
let questions = { single: [], truefalse: [], multi: [] };
let filteredQuestions = [];

// 刷题状态
let quizState = { mode: 'random', index: 0, answered: false, selectedAnswer: null };
// 背题状态
let reviewState = { index: 0 };

// ===== 初始化 =====
async function init() {
  try {
    applyTheme(getTheme());
    await initDB();
    currentBank = await initDefaultBank();
    if (!currentBank) {
      document.getElementById('bank-info').textContent = '题库加载失败，请刷新页面';
      return;
    }
    await loadBank(currentBank.id);
    renderBankSelector();
    updateStatsPage();
    updateWrongPage();
  } catch (e) {
    console.error('Init error:', e);
    document.getElementById('bank-info').textContent = '初始化失败：' + e.message;
  }
}

// 页面加载完成后初始化
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}

// ===== 侧边栏 =====
function openSidebar() {
  document.getElementById('sidebar').classList.add('open');
  document.getElementById('sidebar-overlay').classList.add('open');
}
function closeSidebar() {
  document.getElementById('sidebar').classList.remove('open');
  document.getElementById('sidebar-overlay').classList.remove('open');
}

// ===== 页面导航 =====
function showPage(page) {
  ['home','review-active','quiz','stats','wrong'].forEach(p => {
    document.getElementById('page-' + p).classList.toggle('hidden', p !== page);
    const nav = document.getElementById('nav-' + p);
    if (nav) nav.classList.toggle('active', p === page);
  });
  if (page === 'stats') updateStatsPage();
  if (page === 'wrong') updateWrongPage();
}

// ===== 题库切换 =====
async function loadBank(bankId) {
  currentBank = await BankDB.get(bankId);
  if (!currentBank) return;
  questions = await BankDB.getQuestions(bankId);
}

async function switchBank(bankId) {
  await loadBank(bankId);
  filteredQuestions = [];
  document.getElementById('header-title').textContent = '📖 ' + (currentBank?.name || '刷题');
  const info = document.getElementById('bank-info');
  info.textContent = `共 ${questions.single.length + questions.truefalse.length + questions.multi.length} 题 · 单选 ${questions.single.length} / 判断 ${questions.truefalse.length} / 多选 ${questions.multi.length}`;
}

async function renderBankSelector() {
  const select = document.getElementById('bank-select');
  const banks = await BankDB.list();
  select.innerHTML = banks.map(b =>
    `<option value="${b.id}" ${b.id === currentBank?.id ? 'selected' : ''}>${b.name}</option>`
  ).join('');
  select.onchange = () => switchBank(select.value);
  // 更新首页题数
  const info = document.getElementById('bank-info');
  info.textContent = `共 ${questions.single.length + questions.truefalse.length + questions.multi.length} 题 · 单选 ${questions.single.length} / 判断 ${questions.truefalse.length} / 多选 ${questions.multi.length}`;
}

// ===== 导入题库 =====
async function importBank() {
  const fileInput = document.getElementById('import-file');
  const file = fileInput.files[0];
  if (!file) { alert('请先选择文件'); return; }

  const nameInput = document.getElementById('import-name');
  let name = nameInput.value.trim() || file.name.replace(/\.docx$/i, '');

  const status = document.getElementById('import-status');
  const preview = document.getElementById('import-preview');
  const confirmBtn = document.getElementById('import-confirm');

  try {
    status.textContent = '解析中...';
    status.style.color = 'var(--text2)';

    const parsed = await QuestionParser.parse(file);
    QuestionParser.deduplicate(parsed);

    const total = (parsed.single?.length || 0) +
                  (parsed.truefalse?.length || 0) +
                  (parsed.multi?.length || 0);

    if (total === 0) {
      status.textContent = '未识别到任何题目，请检查文件格式';
      status.style.color = 'var(--danger)';
      return;
    }

    status.textContent = `识别成功！共 ${total} 题`;
    status.style.color = 'var(--success)';

    // 预览
    preview.innerHTML = `
      <p><strong>题库名称：</strong>${name}</p>
      <p>📝 单选题：${parsed.single?.length || 0} 题</p>
      <p>✅ 判断题：${parsed.truefalse?.length || 0} 题</p>
      <p>☑️ 多选题：${parsed.multi?.length || 0} 题</p>
    `;
    preview.style.display = 'block';
    confirmBtn.style.display = 'inline-block';

    // 暂存解析结果
    confirmBtn._parsed = parsed;
    confirmBtn._name = name;

  } catch (err) {
    status.textContent = '解析失败：' + err.message;
    status.style.color = 'var(--danger)';
  }
}

async function confirmImport() {
  const btn = document.getElementById('import-confirm');
  const parsed = btn._parsed;
  const name = btn._name;
  if (!parsed) return;

  btn.disabled = true;
  btn.textContent = '导入中...';

  try {
    const bank = await BankDB.create(name, parsed);
    await switchBank(bank.id);
    await renderBankSelector();
    closeImportDialog();
    alert(`✅ 题库「${name}」导入成功！`);
  } catch (err) {
    alert('导入失败：' + err.message);
  }
  btn.disabled = false;
  btn.textContent = '确认导入';
}

function openImportDialog() {
  document.getElementById('import-dialog').classList.remove('hidden');
  document.getElementById('import-file').value = '';
  document.getElementById('import-name').value = '';
  document.getElementById('import-status').textContent = '';
  document.getElementById('import-preview').style.display = 'none';
  document.getElementById('import-confirm').style.display = 'none';
}

function closeImportDialog() {
  document.getElementById('import-dialog').classList.add('hidden');
}

// 删除题库
async function deleteCurrentBank() {
  const banks = await BankDB.list();
  if (banks.length <= 1 && currentBank?.name === '纲要题库') {
    alert('至少保留一个题库');
    return;
  }
  if (!confirm(`确定删除题库「${currentBank?.name}」？此操作不可撤销！`)) return;

  await BankDB.delete(currentBank.id);
  const remaining = await BankDB.list();
  if (remaining.length > 0) {
    await switchBank(remaining[0].id);
  }
  await renderBankSelector();
}

// ===== 刷题逻辑 =====
function getSelectedTypes() {
  const active = document.querySelector('#type-filter .chip.active');
  if (!active) return ['single', 'truefalse', 'multi'];
  const types = active.dataset.types;
  if (types === 'all') return ['single', 'truefalse', 'multi'];
  return [types];
}

function startQuiz(mode) {
  quizState = { mode, index: 0, answered: false, selectedAnswer: null };
  const types = getSelectedTypes();
  filteredQuestions = [];
  types.forEach(t => {
    questions[t].forEach(q => filteredQuestions.push({ ...q, type: t }));
  });

  if (mode === 'random') {
    for (let i = filteredQuestions.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [filteredQuestions[i], filteredQuestions[j]] = [filteredQuestions[j], filteredQuestions[i]];
    }
  }

  if (filteredQuestions.length === 0) {
    alert('没有选中任何题目！');
    return;
  }

  showPage('quiz');
  renderQuestion();
}

function renderQuestion() {
  const q = filteredQuestions[quizState.index];
  if (!q) return;

  quizState.answered = false;
  quizState.selectedAnswer = null;

  const typeNames = { single: '单选题', truefalse: '判断题', multi: '多选题' };
  document.getElementById('q-type-badge').textContent = typeNames[q.type];
  document.getElementById('q-progress').textContent = `${quizState.index + 1} / ${filteredQuestions.length}`;
  document.getElementById('q-text').textContent = q.question;

  const optsDiv = document.getElementById('q-options');
  optsDiv.innerHTML = '';

  if (q.type === 'truefalse') {
    optsDiv.className = 'tf-group';
    ['√', '×'].forEach(val => {
      const btn = document.createElement('div');
      btn.className = 'tf-btn';
      btn.textContent = val;
      btn.onclick = () => selectTF(val);
      optsDiv.appendChild(btn);
    });
  } else {
    optsDiv.className = 'option-list';
    const labels = q.type === 'multi' ? ['A','B','C','D','E'] : ['A','B','C','D'];
    q.options.forEach((opt, i) => {
      if (i >= labels.length) return;
      const btn = document.createElement('div');
      btn.className = 'option-btn';
      btn.innerHTML = `<span class="option-letter">${labels[i]}</span><span>${opt}</span>`;
      btn.onclick = q.type === 'multi' ? () => toggleMulti(labels[i]) : () => selectSingle(labels[i]);
      optsDiv.appendChild(btn);
    });
  }

  document.getElementById('q-feedback').className = 'feedback';
  document.getElementById('q-feedback').textContent = '';
  document.getElementById('btn-prev').classList.toggle('hidden', quizState.index === 0);
  document.getElementById('btn-submit').classList.remove('hidden');
  document.getElementById('btn-submit').disabled = true;
  document.getElementById('btn-next').classList.add('hidden');
}

function selectSingle(letter) {
  if (quizState.answered) return;
  quizState.selectedAnswer = letter;
  document.querySelectorAll('#q-options .option-btn').forEach(b => b.classList.remove('selected'));
  document.querySelectorAll('#q-options .option-btn').forEach((b, i) => {
    if (['A','B','C','D'][i] === letter) b.classList.add('selected');
  });
  document.getElementById('btn-submit').disabled = false;
}

function selectTF(val) {
  if (quizState.answered) return;
  quizState.selectedAnswer = val;
  document.querySelectorAll('#q-options .tf-btn').forEach(b => b.classList.remove('selected'));
  document.querySelectorAll('#q-options .tf-btn').forEach(b => {
    if (b.textContent === val) b.classList.add('selected');
  });
  document.getElementById('btn-submit').disabled = false;
}

function toggleMulti(letter) {
  if (quizState.answered) return;
  if (!quizState.selectedAnswer) quizState.selectedAnswer = new Set();
  quizState.selectedAnswer.has(letter) ? quizState.selectedAnswer.delete(letter) : quizState.selectedAnswer.add(letter);
  const btns = document.querySelectorAll('#q-options .option-btn');
  const labels = ['A','B','C','D','E'];
  btns.forEach((btn, i) => {
    btn.classList.toggle('selected', quizState.selectedAnswer && quizState.selectedAnswer.has(labels[i]));
  });
  document.getElementById('btn-submit').disabled = quizState.selectedAnswer.size === 0;
}

function submitAnswer() {
  if (quizState.answered || !quizState.selectedAnswer) return;
  const q = filteredQuestions[quizState.index];
  let userAnswer = q.type === 'multi'
    ? [...quizState.selectedAnswer].sort().join('')
    : quizState.selectedAnswer;
  const isCorrect = userAnswer === q.answer;

  saveResult(q, userAnswer, isCorrect);

  if (q.type === 'truefalse') {
    document.querySelectorAll('#q-options .tf-btn').forEach(b => {
      b.classList.add('disabled');
      if (b.textContent === q.answer) b.classList.add('correct');
      if (b.textContent === userAnswer && !isCorrect) b.classList.add('wrong');
    });
  } else {
    const btns = document.querySelectorAll('#q-options .option-btn');
    const labels = q.type === 'multi' ? ['A','B','C','D','E'] : ['A','B','C','D'];
    btns.forEach((btn, i) => {
      btn.classList.add('disabled');
      const letter = labels[i];
      if (q.answer.includes(letter)) btn.classList.add('correct');
      if (userAnswer.includes(letter) && !q.answer.includes(letter)) btn.classList.add('wrong');
    });
  }

  const fb = document.getElementById('q-feedback');
  fb.className = `feedback ${isCorrect ? 'correct-fb' : 'wrong-fb'}`;
  fb.textContent = isCorrect ? '✅ 回答正确！' : `❌ 回答错误！正确答案：${q.answer}`;

  quizState.answered = true;
  document.getElementById('btn-submit').classList.add('hidden');
  document.getElementById('btn-next').classList.remove('hidden');
}

function nextQuestion() {
  if (quizState.index < filteredQuestions.length - 1) {
    quizState.index++;
    renderQuestion();
  } else {
    alert('🎉 恭喜！你已完成所有题目！');
    showPage('stats');
    updateStatsPage();
  }
}

function prevQuestion() {
  if (quizState.index > 0) { quizState.index--; renderQuestion(); }
}

// ===== 背题逻辑 =====
function startReview() {
  const types = getSelectedTypes();
  reviewState = { questions: [], index: 0, types };
  types.forEach(t => {
    questions[t].forEach(q => reviewState.questions.push({ ...q, type: t }));
  });

  if (reviewState.questions.length === 0) {
    alert('没有选中任何题目！');
    return;
  }

  // 检查进度
  const saved = loadReviewProgress();
  if (saved && arraysEqual(saved.types, types)) {
    const currentIds = reviewState.questions.map(q => q.type + '-' + q.id);
    if (saved.questionIds?.length === currentIds.length &&
        saved.questionIds.every((id, i) => id === currentIds[i]) &&
        saved.index > 0 && saved.index < reviewState.questions.length) {
      if (confirm(`上次背到第 ${saved.index + 1} / ${reviewState.questions.length} 题，接着继续吗？\n\n点「确定」继续，点「取消」从头开始。`)) {
        reviewState.index = saved.index;
      }
    }
  }

  showPage('review-active');
  renderReview();
}

function saveReviewProgress() {
  localStorage.setItem('review_progress', JSON.stringify({
    types: reviewState.types,
    index: reviewState.index,
    questionIds: reviewState.questions.map(q => q.type + '-' + q.id),
  }));
}

function loadReviewProgress() {
  try { return JSON.parse(localStorage.getItem('review_progress')); } catch(e) { return null; }
}

function arraysEqual(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function renderReview() {
  const q = reviewState.questions[reviewState.index];
  if (!q) return;
  saveReviewProgress();

  const typeNames = { single: '单选题', truefalse: '判断题', multi: '多选题' };
  document.getElementById('rv-type-badge').textContent = typeNames[q.type];
  document.getElementById('rv-progress').textContent = `${reviewState.index + 1} / ${reviewState.questions.length}`;
  const jumpInput = document.getElementById('rv-jump');
  jumpInput.max = reviewState.questions.length;
  jumpInput.placeholder = `${reviewState.index + 1}`;
  document.getElementById('rv-text').textContent = q.question;

  const optsDiv = document.getElementById('rv-options');
  optsDiv.innerHTML = '';

  if (q.type === 'truefalse') {
    optsDiv.className = 'tf-group';
    ['√', '×'].forEach(val => {
      const btn = document.createElement('div');
      btn.className = 'tf-btn';
      if (val === q.answer) btn.classList.add('correct');
      btn.textContent = val;
      optsDiv.appendChild(btn);
    });
    document.getElementById('rv-ans-value').textContent = q.answer;
  } else {
    optsDiv.className = 'option-list';
    const labels = q.type === 'multi' ? ['A','B','C','D','E'] : ['A','B','C','D'];
    q.options.forEach((opt, i) => {
      if (i >= labels.length) return;
      const btn = document.createElement('div');
      btn.className = 'option-btn';
      if (q.answer.includes(labels[i])) btn.classList.add('review-correct');
      btn.innerHTML = `<span class="option-letter">${labels[i]}</span><span>${opt}</span>`;
      optsDiv.appendChild(btn);
    });
    document.getElementById('rv-ans-value').textContent = q.answer;
  }

  document.getElementById('btn-rv-prev').style.visibility = reviewState.index === 0 ? 'hidden' : 'visible';
  document.getElementById('btn-rv-next').textContent =
    reviewState.index < reviewState.questions.length - 1 ? '下一题 →' : '完成 ✓';
}

function nextReview() {
  if (reviewState.index < reviewState.questions.length - 1) {
    reviewState.index++; renderReview();
  } else {
    localStorage.removeItem('review_progress');
    showPage('home');
  }
}

function prevReview() {
  if (reviewState.index > 0) { reviewState.index--; renderReview(); }
}

function jumpReview() {
  const input = document.getElementById('rv-jump');
  const n = parseInt(input.value);
  if (isNaN(n) || n < 1 || n > reviewState.questions.length) {
    input.style.borderColor = 'var(--danger)';
    setTimeout(() => { input.style.borderColor = ''; }, 1500);
    return;
  }
  input.style.borderColor = '';
  reviewState.index = n - 1;
  renderReview();
}

// ===== 统计 =====
function getHistory(bankId) {
  const key = `quiz_history_${bankId || currentBank?.id}`;
  try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch(e) { return []; }
}

function saveResult(q, userAnswer, isCorrect) {
  const key = `quiz_history_${currentBank?.id}`;
  const history = getHistory();
  const existing = history.findIndex(h => h.id === q.id && h.type === q.type);
  const entry = {
    id: q.id, type: q.type, question: q.question,
    answer: q.answer, userAnswer, correct: isCorrect,
    time: Date.now(),
  };
  if (existing >= 0) history[existing] = entry;
  else history.push(entry);
  localStorage.setItem(key, JSON.stringify(history));
}

function updateStatsPage() {
  const history = getHistory();
  const stats = { single: { total: 0, correct: 0 }, truefalse: { total: 0, correct: 0 }, multi: { total: 0, correct: 0 } };
  history.forEach(h => {
    if (stats[h.type]) { stats[h.type].total++; if (h.correct) stats[h.type].correct++; }
  });

  for (const [t, id] of [['single','single'],['truefalse','tf'],['multi','multi']]) {
    const s = stats[t];
    const pct = s.total > 0 ? Math.round(s.correct / s.total * 100) : 0;
    document.getElementById('stat-' + id).textContent = pct + '%';
    document.getElementById('bar-' + id).style.width = pct + '%';
  }

  let totalDone = 0, totalCorrect = 0;
  Object.values(stats).forEach(s => { totalDone += s.total; totalCorrect += s.correct; });
  document.getElementById('stat-total-acc').textContent = (totalDone > 0 ? Math.round(totalCorrect / totalDone * 100) : 0) + '%';
  document.getElementById('stat-total-done').textContent = totalDone;
  document.getElementById('stat-total-all').textContent =
    questions.single.length + questions.truefalse.length + questions.multi.length;
}

function resetStats() {
  if (confirm('确定要清除当前题库的所有刷题记录吗？')) {
    localStorage.removeItem('quiz_history_' + (currentBank?.id || ''));
    updateStatsPage();
    updateWrongPage();
  }
}

function updateWrongPage() {
  const wrong = getHistory().filter(h => !h.correct).reverse();
  document.getElementById('wrong-count').textContent = '共 ' + wrong.length + ' 道错题';
  const list = document.getElementById('wrong-list');
  const empty = document.getElementById('wrong-empty');

  if (wrong.length === 0) {
    list.innerHTML = '';
    empty.classList.remove('hidden');
  } else {
    empty.classList.add('hidden');
    const typeNames = { single: '单选题', truefalse: '判断题', multi: '多选题' };
    list.innerHTML = wrong.map(w => '<div class="wrong-item"><div class="q">[' + (typeNames[w.type] || w.type) + '] ' + w.question + '</div><div class="info">你的答案：<span class="your">' + w.userAnswer + '</span> | 正确答案：<span class="correct-ans">' + w.answer + '</span></div></div>').join('');
  }
}
