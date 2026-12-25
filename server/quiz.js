import { randomInt, randomUUID } from 'node:crypto';

export const LEVELS = { 'so-cap': 'Sơ cấp', 'trung-cap': 'Trung cấp', 'cao-cap': 'Cao cấp' };
export const CATEGORIES = ['Khai cuộc', 'Chiến thuật', 'Chiếu hết', 'Tàn cuộc', 'Đánh giá thế cờ'];
const GRACE_MS = 20_000; // bù độ trễ mạng khi hết giờ

export class UserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export function validFen(fen) {
  const [board, turn = 'w'] = String(fen).trim().split(/\s+/);
  const ranks = board.split('/');
  if (ranks.length !== 8 || !/^[wb]$/.test(turn)) return false;
  for (const r of ranks) {
    if (!/^[1-8KQRBNPkqrbnp]+$/.test(r)) return false;
    let n = 0;
    for (const c of r) n += /\d/.test(c) ? +c : 1;
    if (n !== 8) return false;
  }
  return (board.match(/K/g) || []).length === 1 && (board.match(/k/g) || []).length === 1;
}

/** Kiểm tra và chuẩn hóa một câu hỏi từ form hoặc file import. */
export function cleanQuestion(raw) {
  const q = {
    id: text(raw.id, 80) || randomUUID(),
    level: raw.level,
    category: text(raw.category, 40),
    question: text(raw.question, 500),
    fen: text(raw.fen, 120),
    image: text(raw.image, 1000),
    options: (Array.isArray(raw.options) ? raw.options : []).map((o) => text(o, 200)),
    answer: Number(raw.answer),
    explanation: text(raw.explanation, 1500),
    arrow: /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(raw.arrow || '') ? raw.arrow : '',
    source: /^https:\/\//.test(raw.source || '') ? text(raw.source, 300) : '',
  };
  if (!Object.hasOwn(LEVELS, q.level)) throw new UserError('Mức độ phải là Sơ cấp, Trung cấp hoặc Cao cấp');
  if (!q.category) throw new UserError('Thiếu thể loại');
  if (!q.question) throw new UserError('Thiếu nội dung câu hỏi');
  if (q.options.length !== 4 || q.options.some((o) => !o)) throw new UserError('Cần đủ 4 đáp án');
  if (new Set(q.options).size !== 4) throw new UserError('Các đáp án bị trùng nhau');
  if (![0, 1, 2, 3].includes(q.answer)) throw new UserError('Đáp án đúng phải là A, B, C hoặc D');
  if (q.fen && !validFen(q.fen)) throw new UserError('FEN không hợp lệ');
  if (q.image && !/^(https:\/\/\S+|\/uploads\/[\w-]+\.(png|jpg|webp|gif))$/.test(q.image)) {
    throw new UserError('Ảnh phải là link https:// hoặc ảnh tải lên từ máy');
  }
  return q;
}

export function matching(questions, level, categories) {
  return questions.filter((q) => q.level === level && (!categories.length || categories.includes(q.category)));
}

export function createExam(raw, questions) {
  const level = raw.level;
  if (level !== 'any' && !Object.hasOwn(LEVELS, level)) throw new UserError('Hãy chọn mức độ');
  const categories = [...new Set((raw.categories || []).map((c) => text(c, 40)).filter(Boolean))];
  const count = Number(raw.count);
  const minutes = Number(raw.minutes);
  if (!Number.isInteger(count) || count < 1 || count > 100) throw new UserError('Số câu phải từ 1 đến 100');
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 300) throw new UserError('Thời gian phải từ 1 đến 300 phút');
  for (const l of level === 'any' ? Object.keys(LEVELS) : [level]) {
    const n = matching(questions, l, categories).length;
    if (n < count) throw new UserError(`Mức ${LEVELS[l]} chỉ có ${n} câu phù hợp, chưa đủ ${count} câu`);
  }
  const exam = {
    id: randomUUID().replaceAll('-', '').slice(0, 10),
    title: text(raw.title, 120) || `Kiểm tra cờ vua ${level === 'any' ? '' : LEVELS[level].toLowerCase()}`.trim(),
    level,
    categories,
    count,
    minutes,
    sameSet: Boolean(raw.sameSet),
    showAnswers: raw.showAnswers !== false,
    open: true,
    createdAt: Date.now(),
  };
  if (exam.sameSet) {
    exam.fixed = {};
    for (const l of level === 'any' ? Object.keys(LEVELS) : [level]) {
      exam.fixed[l] = pick(questions, l, categories, count).map((q) => q.id);
    }
  }
  return exam;
}

/** Chọn ngẫu nhiên, chia đều các thể loại, rồi xếp theo thể loại. */
export function pick(questions, level, categories, count) {
  const groups = new Map();
  for (const q of shuffle(matching(questions, level, categories))) {
    if (!groups.has(q.category)) groups.set(q.category, []);
    groups.get(q.category).push(q);
  }
  const lists = shuffle([...groups.values()]);
  const out = [];
  while (out.length < count && lists.some((l) => l.length)) {
    for (const l of lists) if (l.length && out.length < count) out.push(l.pop());
  }
  const order = (c) => (CATEGORIES.indexOf(c) + 1 || 99);
  return out.sort((a, b) => order(a.category) - order(b.category) || a.category.localeCompare(b.category));
}

export function startAttempt(exam, questions, raw, now = Date.now()) {
  if (!exam.open) throw new UserError('Bài kiểm tra đã đóng', 403);
  const name = text(raw.name, 80);
  if (!name) throw new UserError('Hãy nhập họ và tên');
  const level = exam.level === 'any' ? raw.level : exam.level;
  if (!Object.hasOwn(LEVELS, level)) throw new UserError('Hãy chọn mức độ');
  let chosen = [];
  if (exam.fixed) {
    const byId = new Map(questions.map((q) => [q.id, q]));
    chosen = exam.fixed[level].map((id) => byId.get(id)).filter(Boolean);
  } else {
    chosen = pick(questions, level, exam.categories, exam.count);
  }
  if (!chosen.length) throw new UserError('Bài kiểm tra không còn câu hỏi nào, hãy báo giáo viên', 409);
  // Lưu bản chụp câu hỏi để sửa ngân hàng sau này không làm sai bài đã nộp.
  const items = chosen.map((q) => {
    const order = shuffle([0, 1, 2, 3]);
    return { ...q, options: order.map((i) => q.options[i]), answer: order.indexOf(q.answer) };
  });
  return {
    id: randomUUID(),
    examId: exam.id,
    name,
    cls: text(raw.cls, 60),
    level,
    items,
    answers: items.map(() => -1),
    startedAt: now,
    deadline: now + exam.minutes * 60_000,
    submittedAt: null,
    result: null,
  };
}

export function setAnswers(attempt, answers, now = Date.now()) {
  if (attempt.submittedAt || now > attempt.deadline + GRACE_MS) return false;
  if (!Array.isArray(answers) || answers.length !== attempt.items.length) throw new UserError('Dữ liệu bài làm không hợp lệ');
  attempt.answers = answers.map((a) => ([0, 1, 2, 3].includes(a) ? a : -1));
  return true;
}

export function finish(attempt, now = Date.now()) {
  if (attempt.submittedAt) return attempt;
  const by = {};
  let score = 0;
  attempt.items.forEach((q, i) => {
    by[q.category] ??= [0, 0];
    by[q.category][1]++;
    if (attempt.answers[i] === q.answer) {
      by[q.category][0]++;
      score++;
    }
  });
  attempt.submittedAt = Math.min(now, attempt.deadline);
  attempt.result = { score, total: attempt.items.length, by };
  return attempt;
}

export const expired = (a, now = Date.now()) => !a.submittedAt && now > a.deadline + GRACE_MS;

/** Dữ liệu gửi cho học viên. Chưa nộp thì tuyệt đối không kèm đáp án. */
export function studentView(attempt, exam, now = Date.now()) {
  const done = Boolean(attempt.submittedAt);
  const reveal = done && exam.showAnswers;
  return {
    id: attempt.id,
    examId: exam.id,
    title: exam.title,
    name: attempt.name,
    cls: attempt.cls,
    level: LEVELS[attempt.level],
    remainingMs: Math.max(0, attempt.deadline - now),
    answers: attempt.answers,
    done,
    result: attempt.result,
    showAnswers: exam.showAnswers,
    items: done && !reveal ? [] : attempt.items.map((q) => ({
      category: q.category,
      question: q.question,
      fen: q.fen,
      image: q.image,
      options: q.options,
      ...(reveal ? { answer: q.answer, explanation: q.explanation, arrow: q.arrow } : {}),
    })),
  };
}
