import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { adminServer, studentServer } from '../server/app.js';
import * as quiz from '../server/quiz.js';
import { exportQuestions, parseQuestions, template } from '../server/sheets.js';
import { Store } from '../server/store.js';
import { assetName } from '../server/tunnel.js';
import { readXlsx } from '../server/xlsx.js';

const root = path.resolve(import.meta.dirname ?? path.dirname(new URL(import.meta.url).pathname), '..');
const seedFile = path.join(root, 'seed', 'questions.json');
const seed = JSON.parse(fs.readFileSync(seedFile, 'utf8'));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-'));
const store = new Store(dir, seedFile);
const tunnel = { state: { status: 'off', url: '', message: '' }, starts: 0, start() { this.starts++; }, stop() {} };
const pub = path.join(root, 'public');
const up = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));
const servers = [studentServer(store, pub), adminServer(store, pub, tunnel, 8000)];
const [S, A] = await Promise.all(servers.map(up));
after(() => {
  servers.forEach((s) => { s.close(); s.closeAllConnections?.(); });
  fs.rmSync(dir, { recursive: true, force: true });
});
const send = async (url, body, headers = {}, method = 'POST') => {
  const r = await fetch(url, { method, headers, body: body && (Buffer.isBuffer(body) ? body : JSON.stringify(body)) });
  return { status: r.status, body: await r.json() };
};
const admin = (p, body, method) => send(A + p, body, { 'x-admin': '1' }, method);
const newExam = async (o = {}) => (await admin('/api/exams', { level: 'so-cap', categories: [], count: 20, minutes: 45, ...o })).body.id;

test('ngân hàng mẫu: đủ câu, đúng định dạng, đủ 20 câu mỗi mức', () => {
  assert.ok(seed.length >= 200);
  assert.equal(new Set(seed.map((q) => q.id)).size, seed.length);
  for (const q of seed) assert.deepEqual(quiz.cleanQuestion(q), q, q.id);
  for (const l of Object.keys(quiz.LEVELS)) {
    for (const c of quiz.CATEGORIES) assert.ok(quiz.matching(seed, l, [c]).length >= 10, `${l} ${c}`);
  }
});

test('làm bài: không lộ đáp án trước khi nộp, chấm đúng, lưu xuống đĩa', async () => {
  const id = await newExam();
  assert.ok(tunnel.starts > 0);
  const { body: a } = await send(`${S}/api/exam/${id}/start`, { name: ' Nguyễn  An ', cls: 'K1' });
  assert.equal(a.items.length, 20);
  assert.equal(a.name, 'Nguyễn An');
  assert.equal(new Set(a.items.map((q) => q.category)).size, 5);
  assert.doesNotMatch(JSON.stringify(a), /"(answer|explanation|arrow|source)"/);

  const right = store.attempts.get(a.id).items.map((q) => q.answer);
  const answers = right.map((r, i) => (i < 15 ? r : i < 18 ? (r + 1) % 4 : -1));
  await send(`${S}/api/attempt/${a.id}/save`, { answers });
  assert.deepEqual((await (await fetch(`${S}/api/attempt/${a.id}`)).json()).answers, answers);
  const { body: done } = await send(`${S}/api/attempt/${a.id}/submit`, { answers });
  assert.equal(done.result.score, 15);
  assert.ok(done.items.every((q) => q.explanation));
  // Nộp rồi thì không sửa được nữa.
  await send(`${S}/api/attempt/${a.id}/submit`, { answers: right });
  assert.equal(store.attempts.get(a.id).result.score, 15);

  const again = new Store(dir, seedFile);
  assert.equal(again.attempts.get(a.id).result.score, 15);
  assert.equal(again.exams.at(-1).id, id);

  const rows = readXlsx(Buffer.from(await (await fetch(`${A}/api/results.xlsx?exam=${id}`)).arrayBuffer()));
  assert.equal(rows[1][1], 'Nguyễn An');
  assert.equal(rows[1][6], '15');
  assert.equal(rows[1][8], '7.5');
});

test('tắt xem lời giải thì chỉ trả về điểm', async () => {
  const id = await newExam({ showAnswers: false });
  const { body: a } = await send(`${S}/api/exam/${id}/start`, { name: 'B' });
  const { body: d } = await send(`${S}/api/attempt/${a.id}/submit`, { answers: a.answers });
  assert.deepEqual(d.items, []);
  assert.equal(d.result.score, 0);
});

test('chung một bộ câu, ngẫu nhiên, lọc thể loại, học viên tự chọn mức', async () => {
  const ids = async (exam, extra) => {
    const { body } = await send(`${S}/api/exam/${exam}/start`, { name: 'C', ...extra });
    return store.attempts.get(body.id).items.map((q) => q.id).sort();
  };
  const same = await newExam({ sameSet: true });
  assert.deepEqual(await ids(same), await ids(same));
  const rand = await newExam();
  assert.notDeepEqual(await ids(rand), await ids(rand));
  const cat = await newExam({ categories: ['Tàn cuộc'], count: 10 });
  const { body } = await send(`${S}/api/exam/${cat}/start`, { name: 'C' });
  assert.ok(body.items.every((q) => q.category === 'Tàn cuộc'));
  const any = await newExam({ level: 'any' });
  assert.equal((await send(`${S}/api/exam/${any}/start`, { name: 'C', level: 'cao-cap' })).body.level, 'Cao cấp');
  assert.equal((await send(`${S}/api/exam/${any}/start`, { name: 'C', level: 'x' })).status, 400);
  assert.equal((await admin('/api/exams', { level: 'so-cap', categories: ['Tàn cuộc'], count: 90, minutes: 5 })).status, 400);
});

test('hết giờ: tự chấm bằng các câu đã lưu, không nhận thêm đáp án', async () => {
  const id = await newExam();
  const { body: a } = await send(`${S}/api/exam/${id}/start`, { name: 'D' });
  const raw = store.attempts.get(a.id);
  raw.answers[0] = raw.items[0].answer;
  raw.deadline = Date.now() - 60_000;
  const { body } = await send(`${S}/api/attempt/${a.id}/submit`, { answers: raw.items.map((q) => q.answer) });
  assert.equal(body.result.score, 1);
});

test('cổng học viên không có chức năng quản lý; cổng quản lý chặn truy cập lạ', async () => {
  for (const p of ['/api/state', '/api/questions', '/api/results.xlsx', '/admin.js', '/uploads/..%2fquestions.json', '/shared/../admin/index.html', '/shared/..%2f..%2fdata%2fexams.json']) {
    assert.equal((await fetch(S + p)).status, 404, p);
  }
  assert.equal((await send(`${A}/api/seed`, {})).status, 403);
  const status = await new Promise((ok) => http.get(`${A}/api/state`, { headers: { host: 'abc.trycloudflare.com' } }, (r) => { r.resume(); ok(r.statusCode); }));
  assert.equal(status, 403);
});

test('đóng bài thì không bắt đầu được', async () => {
  const id = await newExam();
  await admin(`/api/exams/${id}/close`, {});
  assert.equal((await send(`${S}/api/exam/${id}/start`, { name: 'E' })).status, 403);
});

test('import: file mẫu, xuất rồi nhập lại, CSV, dòng lỗi', async () => {
  assert.equal(parseQuestions(template()).questions.length, 1);
  const back = parseQuestions(exportQuestions(seed));
  assert.deepEqual(back.errors, []);
  assert.deepEqual(back.questions, seed);

  const csv = '\uFEFFMức độ;Thể loại;Câu hỏi;Đáp án A;Đáp án B;Đáp án C;Đáp án D;Đáp án đúng\r\n'
    + 'sơ cấp;khai cuoc;"Câu ""một""; hai";a;b;c;d;B\r\nsai;Tàn cuộc;x;a;b;c;d;A\r\nTrung cấp;Tàn cuộc;x;a;b;c;d;E\r\n';
  const { body } = await admin('/api/import', Buffer.from(csv));
  assert.equal(body.added, 1);
  assert.equal(body.errors.length, 2);
  const q = store.questions.at(-1);
  assert.deepEqual([q.question, q.category, q.level, q.answer], ['Câu "một"; hai', 'Khai cuộc', 'so-cap', 1]);
  assert.equal((await admin('/api/import', Buffer.from('abc'))).status, 400);
});

test('thêm, xóa, nạp lại câu mẫu', async () => {
  const n = store.questions.length;
  assert.equal((await admin(`/api/questions/${encodeURIComponent(seed[0].id)}`, null, 'DELETE')).status, 200);
  assert.equal(store.questions.length, n - 1);
  assert.equal((await admin('/api/seed', {})).body.added, 1);
  const bad = { ...seed[1], id: '', fen: 'abc' };
  assert.equal((await admin('/api/questions', bad)).status, 400);
  assert.equal((await admin('/api/questions', { ...bad, fen: '', image: 'javascript:alert(1)' })).status, 400);
  assert.equal((await admin('/api/upload', Buffer.from('<svg onload=alert(1)>'))).status, 400);
});

test('chọn đúng bản cloudflared theo máy', () => {
  assert.equal(assetName('win32', 'x64'), 'cloudflared-windows-amd64.exe');
  assert.equal(assetName('darwin', 'arm64'), 'cloudflared-darwin-arm64.tgz');
  assert.equal(assetName('linux', 'x64'), 'cloudflared-linux-amd64');
});
