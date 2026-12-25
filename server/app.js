import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createServer, readBody, readJsonBody, sendFile, sendJson, sendXlsx } from './http.js';
import * as quiz from './quiz.js';
import { exportQuestions, exportResults, parseQuestions, template } from './sheets.js';

const { UserError } = quiz;
const MAX_ATTEMPTS = 3000;

const sharedRoutes = (pub, store) => [
  ['GET', /^\/shared\/([\w./-]+)$/, (req, res, f) => sendFile(res, path.join(pub, 'shared'), f)],
  ['GET', /^\/uploads\/([\w.-]+)$/, (req, res, f) => sendFile(res, store.uploadDir, f)],
];

/** Cổng công khai: chỉ có trang làm bài. Trang quản lý không tồn tại ở cổng này. */
export function studentServer(store, pub) {
  const exam = (id) => {
    const e = store.exams.find((x) => x.id === id);
    if (!e) throw new UserError('Không tìm thấy bài kiểm tra. Hãy hỏi lại giáo viên link mới.', 404);
    return e;
  };
  const attempt = (id) => {
    const a = store.attempts.get(id);
    if (!a) throw new UserError('Không tìm thấy bài làm', 404);
    if (quiz.expired(a)) store.saveAttempt(quiz.finish(a));
    return a;
  };
  return createServer([
    ['GET', /^\/(?:t\/\w+)?$/, (req, res) => sendFile(res, path.join(pub, 'student'), 'index.html')],
    ['GET', /^\/student\.js$/, (req, res) => sendFile(res, path.join(pub, 'student'), 'student.js')],
    ...sharedRoutes(pub, store),
    ['GET', /^\/api\/exam\/(\w+)$/, (req, res, id) => {
      const { title, level, count, minutes, open, categories } = exam(id);
      sendJson(res, { title, level, levels: quiz.LEVELS, count, minutes, open, categories });
    }],
    ['POST', /^\/api\/exam\/(\w+)\/start$/, async (req, res, id) => {
      const body = await readJsonBody(req);
      const e = exam(id);
      let n = 0;
      for (const a of store.attempts.values()) if (a.examId === id) n++;
      if (n >= MAX_ATTEMPTS) throw new UserError('Bài kiểm tra đã đạt số lượt làm tối đa', 429);
      const a = quiz.startAttempt(e, store.questions, body);
      store.saveAttempt(a);
      sendJson(res, quiz.studentView(a, e));
    }],
    ['GET', /^\/api\/attempt\/([\w-]+)$/, (req, res, id) => {
      const a = attempt(id);
      sendJson(res, quiz.studentView(a, exam(a.examId)));
    }],
    ['POST', /^\/api\/attempt\/([\w-]+)\/(save|submit)$/, async (req, res, id, action) => {
      const body = await readJsonBody(req);
      const a = attempt(id);
      const e = exam(a.examId);
      if (!a.submittedAt) {
        quiz.setAnswers(a, body.answers);
        if (action === 'submit') quiz.finish(a);
        store.saveAttempt(a);
      }
      sendJson(res, action === 'submit' || a.submittedAt ? quiz.studentView(a, e) : { ok: true });
    }],
  ]);
}

export function adminServer(store, pub, tunnel, studentPort) {
  const guard = (req) => {
    // Chỉ nhận truy cập từ chính máy này; chặn trang web khác lén gửi lệnh.
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')) throw new UserError('Trang quản lý chỉ mở được trên máy này', 403);
    if (!['GET', 'HEAD'].includes(req.method) && req.headers['x-admin'] !== '1') throw new UserError('Yêu cầu không hợp lệ', 403);
  };
  const sweep = () => {
    for (const a of store.attempts.values()) if (quiz.expired(a)) store.saveAttempt(quiz.finish(a));
  };
  const listAttempts = (examId) => {
    sweep();
    return [...store.attempts.values()].filter((a) => !examId || a.examId === examId).sort((a, b) => b.startedAt - a.startedAt);
  };
  const findExam = (id) => store.exams.find((e) => e.id === id) ?? (() => { throw new UserError('Không tìm thấy bài kiểm tra', 404); })();

  return createServer([
    ['GET', /^\/$/, (req, res) => sendFile(res, path.join(pub, 'admin'), 'index.html')],
    ['GET', /^\/admin\.js$/, (req, res) => sendFile(res, path.join(pub, 'admin'), 'admin.js')],
    ...sharedRoutes(pub, store),
    ['GET', /^\/api\/state$/, (req, res) => {
      const attempts = listAttempts();
      sendJson(res, {
        levels: quiz.LEVELS,
        categories: [...new Set([...quiz.CATEGORIES, ...store.questions.map((q) => q.category)])],
        tunnel: tunnel.state,
        studentPort,
        exams: store.exams.map(({ fixed, ...e }) => ({ ...e, attempts: attempts.filter((a) => a.examId === e.id).length })).reverse(),
        attempts: attempts.map((a) => ({
          id: a.id, examId: a.examId, name: a.name, cls: a.cls, level: quiz.LEVELS[a.level], startedAt: a.startedAt, submittedAt: a.submittedAt,
          answered: a.answers.filter((x) => x >= 0).length, total: a.items.length, result: a.result,
        })),
      });
    }],
    ['POST', /^\/api\/tunnel\/(start|stop)$/, (req, res, action) => {
      tunnel[action]();
      sendJson(res, tunnel.state);
    }],

    ['POST', /^\/api\/exams$/, async (req, res) => {
      const e = quiz.createExam(await readJsonBody(req), store.questions);
      store.exams.push(e);
      store.saveExams();
      tunnel.start();
      sendJson(res, { id: e.id });
    }],
    ['POST', /^\/api\/exams\/(\w+)\/(open|close)$/, (req, res, id, action) => {
      findExam(id).open = action === 'open';
      store.saveExams();
      sendJson(res, { ok: true });
    }],
    ['DELETE', /^\/api\/exams\/(\w+)$/, (req, res, id) => {
      findExam(id);
      for (const a of listAttempts(id)) store.deleteAttempt(a.id);
      store.exams = store.exams.filter((e) => e.id !== id);
      store.saveExams();
      sendJson(res, { ok: true });
    }],

    ['GET', /^\/api\/results\.xlsx$/, (req, res) => {
      const list = listAttempts(req.query.get('exam')).reverse();
      sendXlsx(res, exportResults(list, store.exams), `ket-qua-${new Date().toISOString().slice(0, 10)}.xlsx`);
    }],
    ['GET', /^\/api\/attempts\/([\w-]+)$/, (req, res, id) => {
      const a = store.attempts.get(id);
      if (!a) throw new UserError('Không tìm thấy bài làm', 404);
      sendJson(res, a);
    }],
    ['DELETE', /^\/api\/attempts\/([\w-]+)$/, (req, res, id) => {
      if (!store.deleteAttempt(id)) throw new UserError('Không tìm thấy bài làm', 404);
      sendJson(res, { ok: true });
    }],

    ['GET', /^\/api\/questions$/, (req, res) => sendJson(res, store.questions)],
    ['GET', /^\/api\/questions\.xlsx$/, (req, res) => sendXlsx(res, exportQuestions(store.questions), 'ngan-hang-cau-hoi.xlsx')],
    ['GET', /^\/api\/template\.xlsx$/, (req, res) => sendXlsx(res, template(), 'mau-cau-hoi.xlsx')],
    ['POST', /^\/api\/questions$/, async (req, res) => {
      const q = quiz.cleanQuestion(await readJsonBody(req));
      upsert(store, [q]);
      sendJson(res, q);
    }],
    ['DELETE', /^\/api\/questions\/(.+)$/, (req, res, raw) => {
      const id = decodeURIComponent(raw);
      store.questions = store.questions.filter((q) => q.id !== id);
      store.saveQuestions();
      sendJson(res, { ok: true });
    }],
    ['POST', /^\/api\/seed$/, (req, res) => sendJson(res, { added: store.seed() })],
    ['POST', /^\/api\/import$/, async (req, res) => {
      const { questions, errors } = parseQuestions(await readBody(req, 20 * 1024 * 1024));
      sendJson(res, { ...upsert(store, questions), errors });
    }],
    ['POST', /^\/api\/upload$/, async (req, res) => {
      const buf = await readBody(req, 8 * 1024 * 1024);
      const ext = imageType(buf);
      if (!ext) throw new UserError('Chỉ nhận ảnh PNG, JPG, WEBP hoặc GIF');
      const name = `${randomUUID()}.${ext}`;
      fs.writeFileSync(path.join(store.uploadDir, name), buf);
      sendJson(res, { url: `/uploads/${name}` });
    }],
  ], guard);
}

function upsert(store, list) {
  const at = new Map(store.questions.map((q, i) => [q.id, i]));
  let added = 0;
  let updated = 0;
  for (const q of list) {
    if (at.has(q.id)) {
      store.questions[at.get(q.id)] = q;
      updated++;
    } else {
      at.set(q.id, store.questions.push(q) - 1);
      added++;
    }
  }
  store.saveQuestions();
  return { added, updated };
}

function imageType(b) {
  if (b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'png';
  if (b.subarray(0, 3).toString('hex') === 'ffd8ff') return 'jpg';
  if (b.subarray(0, 4).toString('latin1') === 'GIF8') return 'gif';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return '';
}
