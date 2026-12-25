import { api as call, bars, esc, figure, review } from '/shared/board.js';

const $ = (id) => document.getElementById(id);
const api = (url, o = {}) => call(url, { ...o, headers: { 'x-admin': '1' } });
const post = (url, json = {}) => api(url, { method: 'POST', json });
const del = (url) => api(url, { method: 'DELETE' });
let S; // trạng thái chung từ máy chủ
let Q = []; // ngân hàng câu hỏi
let limit = 20;
let editing = null;

let toastTimer;
function toast(t, bad = false) {
  $('toast').textContent = t;
  $('toast').className = bad ? 'bad' : '';
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, bad ? 9000 : 4000);
}
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };
const html = (el, h) => { if (el.dataset.h !== h) { el.innerHTML = h; el.dataset.h = h; } }; // không vẽ lại nếu không đổi, để giữ con trỏ và vùng chọn
const when = (ms) => (ms ? new Date(ms).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : '');
const levelName = (l) => (l === 'any' ? 'Học viên tự chọn mức' : S.levels[l]);

/* ---------- Trạng thái chung ---------- */
async function refresh() {
  try {
    S = await api('/api/state');
  } catch (e) {
    $('tun').textContent = 'Mất kết nối. Ứng dụng đã tắt?';
    return;
  }
  drawTunnel();
  drawExams();
  drawResults();
}

function drawTunnel() {
  const { status, message, url } = S.tunnel;
  $('tun').textContent = { off: 'Link công khai: đang tắt', on: 'Link công khai: đang hoạt động', error: 'Link công khai: lỗi' }[status] || message;
  $('tunBtn').textContent = status === 'off' ? 'Bật link' : 'Tắt link';
  $('tunNote').textContent = status === 'on' ? 'Gửi link cho học viên và giữ máy, cửa sổ chạy ứng dụng luôn mở. Tắt rồi bật lại sẽ đổi link, cần gửi link mới.'
    : status === 'off' ? 'Link công khai đang tắt nên học viên chưa vào được. Bấm "Bật link" ở góc trên.' : message;
  $('tunNote').className = status === 'error' ? 'err' : 'note';
}

function drawExams() {
  const { status, url } = S.tunnel;
  html($('examList'), S.exams.map((e) => `<div class="exam">
    <h3>${esc(e.title)}${e.open ? '' : ' (đã đóng)'}</h3>
    <p class="note">${esc(levelName(e.level))} · ${e.count} câu · ${e.minutes} phút · ${esc(e.categories.join(', ') || 'Mọi thể loại')}${e.sameSet ? ' · Chung một bộ câu' : ''} · ${e.attempts} lượt làm</p>
    <div class="link"><input readonly aria-label="Link bài kiểm tra" value="${status === 'on' ? esc(`${url}/t/${e.id}`) : status === 'off' ? 'Link công khai đang tắt' : 'Đang tạo link...'}"><button class="small primary" data-act="copy" data-id="${e.id}" ${status === 'on' ? '' : 'disabled'}>Sao chép</button></div>
    <div class="row"><a class="btn small" target="_blank" href="http://localhost:${S.studentPort}/t/${e.id}">Xem thử</a><button class="small" data-act="results" data-id="${e.id}">Kết quả</button><button class="small" data-act="${e.open ? 'close' : 'open'}" data-id="${e.id}">${e.open ? 'Đóng bài' : 'Mở lại'}</button><button class="small danger" data-act="delete" data-id="${e.id}">Xóa</button></div>
  </div>`).join('') || '<p class="note" style="margin-top:12px">Chưa có bài nào.</p>');
}

$('examList').addEventListener('click', guard(async (ev) => {
  const b = ev.target.closest('button[data-act]');
  if (!b) return;
  const { act, id } = b.dataset;
  const e = S.exams.find((x) => x.id === id);
  if (act === 'copy') {
    await navigator.clipboard.writeText(`${S.tunnel.url}/t/${id}`);
    return toast('Đã sao chép link');
  }
  if (act === 'results') { $('rsExam').value = id; tab('results'); return drawResults(); }
  if (act === 'delete') {
    if (!confirm(`Xóa "${e.title}" cùng ${e.attempts} lượt làm? Không khôi phục được.`)) return;
    await del(`/api/exams/${id}`);
  } else await post(`/api/exams/${id}/${act}`);
  await refresh();
}));

$('tunBtn').addEventListener('click', guard(async () => {
  if (S.tunnel.status !== 'off' && !confirm('Tắt link công khai? Học viên sẽ không vào được, và lần bật sau link sẽ khác.')) return;
  await post(`/api/tunnel/${S.tunnel.status === 'off' ? 'start' : 'stop'}`);
  await refresh();
}));

$('fExam').addEventListener('submit', guard(async (e) => {
  e.preventDefault();
  const all = [...document.querySelectorAll('#exCats input')];
  const on = all.filter((c) => c.checked).map((c) => c.value);
  if (!on.length) throw new Error('Hãy chọn ít nhất một thể loại');
  await post('/api/exams', {
    title: $('exTitle').value, level: $('exLevel').value, categories: on.length === all.length ? [] : on,
    count: +$('exCount').value, minutes: +$('exMin').value, sameSet: $('exSame').checked, showAnswers: $('exShow').checked,
  });
  $('exTitle').value = '';
  await refresh();
  toast(S.tunnel.status === 'on' ? 'Đã tạo link' : 'Đã tạo bài. Link sẽ hiện sau ít giây.');
}));

/* ---------- Kết quả ---------- */
function drawResults() {
  const sel = $('rsExam').value;
  html($('rsExam'), `<option value="">Tất cả bài kiểm tra</option>${S.exams.map((e) => `<option value="${e.id}">${esc(e.title)} (${when(e.createdAt)})</option>`).join('')}`);
  $('rsExam').value = S.exams.some((e) => e.id === sel) ? sel : '';
  const id = $('rsExam').value;
  $('rsDown').href = `/api/results.xlsx${id ? `?exam=${id}` : ''}`;
  const list = S.attempts.filter((a) => !id || a.examId === id);
  const cats = S.categories.filter((c) => list.some((a) => a.result?.by[c]));
  $('rsCount').textContent = `${list.filter((a) => a.submittedAt).length} đã nộp, ${list.filter((a) => !a.submittedAt).length} đang làm`;
  html($('rsHead'), `<tr><th>Họ và tên</th><th>Lớp</th>${id ? '' : '<th>Bài kiểm tra</th>'}<th>Mức độ</th><th>Điểm</th>${cats.map((c) => `<th>${esc(c)}</th>`).join('')}<th>Nộp lúc</th><th>Thời gian</th><th></th></tr>`);
  html($('rsBody'), list.map((a) => `<tr><td class="big">${esc(a.name)}</td><td>${esc(a.cls)}</td>${id ? '' : `<td>${esc(S.exams.find((e) => e.id === a.examId)?.title)}</td>`}<td>${esc(a.level)}</td>
    <td class="big">${a.result ? `${a.result.score}/${a.result.total}` : `<span class="note">Đang làm ${a.answered}/${a.total}</span>`}</td>
    ${cats.map((c) => `<td>${a.result?.by[c]?.join('/') ?? ''}</td>`).join('')}
    <td>${when(a.submittedAt)}</td><td>${a.submittedAt ? `${Math.max(1, Math.round((a.submittedAt - a.startedAt) / 60000))} phút` : ''}</td>
    <td><div class="row">${a.submittedAt ? `<button class="small" data-view="${a.id}">Chi tiết</button>` : ''}<button class="small danger" data-del="${a.id}">Xóa</button></div></td></tr>`).join('')
    || `<tr><td colspan="${8 + cats.length}" class="note">Chưa có học viên nào làm bài.</td></tr>`);
}
$('rsExam').addEventListener('change', drawResults);
$('rsBody').addEventListener('click', guard(async (e) => {
  const { view, del: rm } = e.target.closest('button')?.dataset ?? {};
  if (view) {
    const a = await api(`/api/attempts/${view}`);
    $('dlgTitle').textContent = `${a.name}${a.cls ? ` · ${a.cls}` : ''}`;
    $('dlgBody').innerHTML = `<div class="result"><div class="score">${a.result.score}/${a.result.total}</div><div>${bars(a.result.by)}</div></div><div class="review">${review(a.items, a.answers)}</div>`;
    $('dlg').showModal();
  }
  if (rm) {
    if (!confirm(`Xóa bài làm của "${S.attempts.find((a) => a.id === rm)?.name}"?`)) return;
    await del(`/api/attempts/${rm}`);
    await refresh();
  }
}));
$('dlgClose').addEventListener('click', () => $('dlg').close());

/* ---------- Ngân hàng câu hỏi ---------- */
async function loadBank() {
  Q = await api('/api/questions');
  drawBank();
}
function drawBank() {
  const [l, c, t] = [$('qfLevel').value, $('qfCat').value, $('qfText').value.trim().toLowerCase()];
  const list = Q.filter((q) => (!l || q.level === l) && (!c || q.category === c) && (!t || [q.question, q.explanation, ...q.options].join(' ').toLowerCase().includes(t)));
  $('qCount').textContent = `${list.length} / ${Q.length} câu`;
  $('qMore').hidden = list.length <= limit;
  $('qList').innerHTML = list.slice(0, limit).map((q) => `<article class="rv">${figure(q, q.arrow)}<div>
    <div class="tag">${esc(S.levels[q.level])} · ${esc(q.category)}</div><p class="rvq">${esc(q.question)}</p>
    ${q.options.map((o, i) => `<div class="${i === q.answer ? 'ok big' : ''}">${'ABCD'[i]}. ${esc(o)}${i === q.answer ? ' (đúng)' : ''}</div>`).join('')}
    <p class="note" style="margin-top:8px">${esc(q.explanation)}${q.source ? ` <a href="${esc(q.source)}" target="_blank" rel="noopener">Nguồn</a>` : ''}</p>
    <div class="row"><button class="small" data-edit="${esc(q.id)}">Sửa</button><button class="small danger" data-del="${esc(q.id)}">Xóa</button></div></div></article>`).join('') || '<p class="note">Không có câu nào phù hợp.</p>';
}
for (const id of ['qfLevel', 'qfCat', 'qfText']) $(id).addEventListener('input', () => { limit = 20; drawBank(); });
$('qMore').addEventListener('click', () => { limit += 40; drawBank(); });
$('qList').addEventListener('click', guard(async (e) => {
  const d = e.target.closest('button')?.dataset ?? {};
  if (d.edit) edit(Q.find((q) => q.id === d.edit));
  if (d.del && confirm('Xóa câu hỏi này khỏi ngân hàng?')) {
    await del(`/api/questions/${encodeURIComponent(d.del)}`);
    await loadBank();
  }
}));
$('qSeed').addEventListener('click', guard(async () => {
  const { added } = await post('/api/seed');
  await loadBank();
  toast(added ? `Đã thêm ${added} câu mẫu` : 'Ngân hàng đã có đủ các câu mẫu');
}));
$('qImport').addEventListener('click', () => $('qFile').click());
$('qFile').addEventListener('change', guard(async () => {
  const f = $('qFile').files[0];
  if (!f) return;
  try {
    const r = await api('/api/import', { method: 'POST', body: f });
    await refresh();
    fillSelects();
    await loadBank();
    toast(`Thêm mới ${r.added} câu, cập nhật ${r.updated} câu.${r.errors.length ? `\n${r.errors.length} dòng bị bỏ qua:\n${r.errors.slice(0, 6).join('\n')}` : ''}`, r.errors.length > 0);
  } finally {
    $('qFile').value = '';
  }
}));

function edit(q) {
  editing = q ?? null;
  $('qDlgTitle').textContent = q ? 'Sửa câu hỏi' : 'Thêm câu hỏi';
  $('qErr').textContent = '';
  $('qLevel').value = q?.level ?? 'so-cap';
  $('qCat').value = q?.category ?? S.categories[0];
  $('qCatNew').value = '';
  toggleNewCat();
  $('qText').value = q?.question ?? '';
  $('qFen').value = q?.fen ?? '';
  $('qImg').value = q?.image ?? '';
  $('qExp').value = q?.explanation ?? '';
  $('qArrow').value = q?.arrow ?? '';
  $('qOpts').innerHTML = [0, 1, 2, 3].map((i) => `<div class="row" style="flex-wrap:nowrap;margin-bottom:8px"><input type="radio" name="ans" value="${i}" aria-label="Đáp án ${'ABCD'[i]} đúng" ${i === (q?.answer ?? 0) ? 'checked' : ''}><input class="qo" required maxlength="200" aria-label="Đáp án ${'ABCD'[i]}" placeholder="Đáp án ${'ABCD'[i]}" value="${esc(q?.options[i] ?? '')}"></div>`).join('');
  preview();
  $('qDlg').showModal();
}
function toggleNewCat() {
  const other = !$('qCat').value;
  $('qCatNew').hidden = !other;
  $('qCatNew').required = other;
}
$('qCat').addEventListener('change', () => { toggleNewCat(); if (!$('qCatNew').hidden) $('qCatNew').focus(); });
function preview() {
  try {
    $('qPrev').innerHTML = figure({ fen: $('qFen').value.trim(), image: $('qImg').value.trim() });
  } catch { $('qPrev').innerHTML = figure({}); }
}
$('qFen').addEventListener('input', preview);
$('qImg').addEventListener('input', preview);
$('qNew').addEventListener('click', () => edit());
$('qCancel').addEventListener('click', () => $('qDlg').close());
$('qUp').addEventListener('click', () => $('qUpFile').click());
$('qUpFile').addEventListener('change', guard(async () => {
  const f = $('qUpFile').files[0];
  $('qErr').textContent = '';
  if (!f) return;
  try {
    $('qImg').value = (await api('/api/upload', { method: 'POST', body: f })).url;
    preview();
  } catch (e) { $('qErr').textContent = e.message; } finally { $('qUpFile').value = ''; }
}));
$('fQ').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await post('/api/questions', {
      id: editing?.id, source: editing?.source, level: $('qLevel').value, category: $('qCat').value || $('qCatNew').value, question: $('qText').value, fen: $('qFen').value,
      image: $('qImg').value, explanation: $('qExp').value, arrow: $('qArrow').value.trim(),
      options: [...document.querySelectorAll('.qo')].map((i) => i.value), answer: +document.querySelector('[name=ans]:checked').value,
    });
    $('qDlg').close();
    await refresh();
    fillSelects();
    await loadBank();
    toast('Đã lưu câu hỏi');
  } catch (err) { $('qErr').textContent = err.message; }
});

/* ---------- Khởi động ---------- */
function tab(name) {
  for (const b of document.querySelectorAll('[data-tab]')) {
    b.setAttribute('aria-selected', b.dataset.tab === name);
    $(b.dataset.tab).hidden = b.dataset.tab !== name;
  }
  history.replaceState(null, '', `#${name}`);
  if (name === 'bank') guard(loadBank)();
}
document.querySelector('nav').addEventListener('click', (e) => { if (e.target.dataset.tab) tab(e.target.dataset.tab); });

function fillSelects() {
  const keep = Object.fromEntries(['exLevel', 'qfLevel', 'qfCat'].map((i) => [i, $(i).value]));
  const levels = Object.entries(S.levels).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  const cats = S.categories.map((c) => `<option>${esc(c)}</option>`).join('');
  $('exLevel').innerHTML = `${levels}<option value="any">Học viên tự chọn</option>`;
  $('qLevel').innerHTML = levels;
  $('qfLevel').innerHTML = `<option value="">Mọi mức độ</option>${levels}`;
  $('qfCat').innerHTML = `<option value="">Mọi thể loại</option>${cats}`;
  $('qCat').innerHTML = `${cats}<option value="">Thể loại khác...</option>`;
  $('exCats').innerHTML = S.categories.map((c) => `<label class="check"><input type="checkbox" value="${esc(c)}" checked> ${esc(c)}</label>`).join('');
  $('exLevel').value = keep.exLevel || 'so-cap';
  $('qfLevel').value = keep.qfLevel;
  $('qfCat').value = keep.qfCat;
}

await refresh();
if (S) {
  fillSelects();
  tab(['exams', 'results', 'bank'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'exams');
}
setInterval(refresh, 3000);
