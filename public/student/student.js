import { api, bars, board, esc, figure, review } from '/shared/board.js';

const $ = (id) => document.getElementById(id);
const examId = location.pathname.split('/')[2];
const KEY = `chess-attempt-${examId}`;
let exam;
let at; // bài đang làm
let cur = 0;
let end = 0;
let saveTimer = 0;
let submitting = false;

const show = (v) => { for (const id of ['vMsg', 'vStart', 'vQuiz', 'vDone']) $(id).hidden = id !== v; };
const message = (t) => { $('msg').textContent = t; show('vMsg'); };
// localStorage có thể bị chặn ở chế độ ẩn danh; khi đó chỉ mất khả năng làm tiếp sau khi tải lại trang.
const mem = {
  get: () => { try { return localStorage.getItem(KEY); } catch { return null; } },
  set: (v) => { try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch { /* bỏ qua */ } },
};

function open(a) {
  at = a;
  mem.set(a.id);
  end = Date.now() + a.remainingMs;
  if (a.done) return drawDone();
  cur = Math.max(0, a.answers.indexOf(-1));
  show('vQuiz');
  draw();
  tick();
}

function draw() {
  const q = at.items[cur];
  const n = at.items.length;
  $('fig').innerHTML = figure(q);
  $('tag').textContent = q.category;
  $('qnum').textContent = `Câu ${cur + 1} / ${n}`;
  $('qtext').textContent = q.question;
  $('opts').innerHTML = q.options.map((o, i) => `<button class="opt${at.answers[cur] === i ? ' sel' : ''}" aria-pressed="${at.answers[cur] === i}" data-i="${i}"><span>${'ABCD'[i]}.</span>${esc(o)}</button>`).join('');
  $('dots').innerHTML = at.items.map((_, i) => `<button class="${at.answers[i] >= 0 ? 'done' : ''}${i === cur ? ' cur' : ''}" data-j="${i}" aria-label="Câu ${i + 1}${at.answers[i] >= 0 ? ', đã trả lời' : ''}">${i + 1}</button>`).join('');
  $('prev').disabled = cur === 0;
  $('next').hidden = cur === n - 1;
  const left = at.answers.filter((a) => a < 0).length;
  $('left').textContent = left ? `Còn ${left} câu chưa trả lời.` : 'Đã trả lời đủ, có thể nộp bài.';
  resetSubmit();
}

function resetSubmit() {
  delete $('submit').dataset.sure;
  $('submit').textContent = 'Nộp bài';
}

function choose(i) {
  at.answers[cur] = i;
  draw();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 400);
}

async function save() {
  if (submitting || at.done) return;
  try {
    const r = await api(`/api/attempt/${at.id}/save`, { method: 'POST', json: { answers: at.answers } });
    $('saveErr').textContent = '';
    if (r.done) open(r);
  } catch (e) {
    $('saveErr').textContent = 'Chưa lưu được câu vừa chọn, đang thử lại. Kiểm tra mạng nhé.';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 4000);
  }
}

async function submit(auto) {
  if (submitting) return;
  const left = at.answers.filter((a) => a < 0).length;
  if (!auto && !$('submit').dataset.sure) {
    $('submit').dataset.sure = '1';
    $('submit').textContent = left ? `Còn ${left} câu trống, bấm lần nữa để nộp` : 'Bấm lần nữa để nộp';
    return;
  }
  submitting = true;
  clearTimeout(saveTimer);
  $('submit').disabled = true;
  try {
    open(await api(`/api/attempt/${at.id}/submit`, { method: 'POST', json: { answers: at.answers } }));
    scrollTo(0, 0);
  } catch (e) {
    $('saveErr').textContent = `Chưa nộp được bài: ${e.message}. ${auto ? 'Đang tự thử lại.' : 'Hãy bấm nộp lại.'}`;
    if (auto) await new Promise((r) => setTimeout(r, 4000));
  } finally {
    submitting = false;
    $('submit').disabled = false;
  }
}

function drawDone() {
  const { score, total, by } = at.result;
  $('timer').hidden = true;
  $('score').textContent = `${score}/${total}`;
  $('who').textContent = at.name;
  $('whoSub').textContent = [at.cls, at.level].filter(Boolean).join(' · ');
  $('bars').innerHTML = bars(by);
  $('revBox').hidden = !at.showAnswers;
  $('review').innerHTML = at.showAnswers ? review(at.items, at.answers) : '';
  $('again').hidden = !exam.open;
  show('vDone');
}

function tick() {
  if (!at || at.done || $('vQuiz').hidden) return;
  const s = Math.max(0, Math.ceil((end - Date.now()) / 1000));
  $('timer').hidden = false;
  $('timer').textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  if (s === 0) submit(true);
}

function drawStart() {
  $('hero').innerHTML = board('r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4');
  $('levelBox').hidden = exam.level !== 'any';
  $('level').innerHTML = Object.entries(exam.levels).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  show('vStart');
}

$('fStart').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = e.submitter ?? $('fStart').querySelector('button');
  btn.disabled = true;
  $('startErr').textContent = '';
  try {
    open(await api(`/api/exam/${examId}/start`, { method: 'POST', json: { name: $('name').value, cls: $('cls').value, level: $('level').value } }));
    scrollTo(0, 0);
  } catch (err) {
    $('startErr').textContent = err.message;
  }
  btn.disabled = false;
});
$('opts').addEventListener('click', (e) => { const b = e.target.closest('.opt'); if (b) choose(+b.dataset.i); });
$('dots').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { cur = +b.dataset.j; draw(); } });
$('prev').addEventListener('click', () => { cur--; draw(); });
$('next').addEventListener('click', () => { cur++; draw(); });
$('submit').addEventListener('click', () => submit(false));
$('again').addEventListener('click', () => { mem.set(''); at = null; drawStart(); });
addEventListener('keydown', (e) => {
  if ($('vQuiz').hidden || e.ctrlKey || e.metaKey || e.altKey) return;
  const i = 'abcd'.indexOf(e.key.toLowerCase());
  if (e.key.length === 1 && i >= 0) choose(i);
  if (e.key === 'ArrowRight' && cur < at.items.length - 1) { cur++; draw(); }
  if (e.key === 'ArrowLeft' && cur > 0) { cur--; draw(); }
});
setInterval(tick, 1000);

async function init() {
  if (!examId) {
    return message(['localhost', '127.0.0.1'].includes(location.hostname)
      ? 'Đây là trang dành cho học viên. Giáo viên hãy mở địa chỉ trang quản lý in trong cửa sổ lệnh.'
      : 'Link chưa đầy đủ. Hãy hỏi lại giáo viên link bài kiểm tra.');
  }
  try {
    exam = await api(`/api/exam/${examId}`);
  } catch (e) {
    return message(e.status ? e.message : 'Không kết nối được. Kiểm tra mạng rồi tải lại trang.');
  }
  document.title = exam.title;
  $('title').textContent = exam.title;
  $('sub').textContent = `${exam.count} câu trắc nghiệm · ${exam.minutes} phút`;
  const saved = mem.get();
  if (saved) {
    try {
      return open(await api(`/api/attempt/${saved}`));
    } catch (e) {
      if (e.status !== 404) return message('Không tải được bài đang làm. Hãy tải lại trang để làm tiếp.');
      mem.set('');
    }
  }
  if (!exam.open) return message('Bài kiểm tra đã đóng.');
  drawStart();
}
init();
