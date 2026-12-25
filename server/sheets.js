import { CATEGORIES, LEVELS, UserError, cleanQuestion } from './quiz.js';
import { readCsv, readXlsx, writeXlsx } from './xlsx.js';

const COLS = ['Mã', 'Mức độ', 'Thể loại', 'Câu hỏi', 'FEN', 'Ảnh (link)', 'Đáp án A', 'Đáp án B', 'Đáp án C', 'Đáp án D', 'Đáp án đúng', 'Giải thích', 'Mũi tên', 'Nguồn'];
const WIDTHS = [14, 12, 18, 46, 60, 24, 22, 22, 22, 22, 12, 60, 10, 36];
const norm = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]/g, '');
const LEVEL_BY = Object.fromEntries(Object.entries(LEVELS).flatMap(([k, v]) => [[norm(k), k], [norm(v), k]]));
const CAT_BY = Object.fromEntries(CATEGORIES.map((c) => [norm(c), c]));

const toRow = (q) => [q.id, LEVELS[q.level], q.category, q.question, q.fen, q.image, ...q.options, 'ABCD'[q.answer], q.explanation, q.arrow, q.source];

export const exportQuestions = (qs) => writeXlsx([{ name: 'Câu hỏi', widths: WIDTHS, rows: [COLS, ...qs.map(toRow)] }]);

export function template() {
  const sample = {
    id: '', level: 'so-cap', category: 'Chiếu hết', question: 'Trắng đi. Nước nào chiếu hết ngay?',
    fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', image: '', options: ['Xd7', 'Xd8#', 'Xe1', 'h3'], answer: 1,
    explanation: 'Xe chiếu hết ở hàng cuối, Vua Đen bị chính các Tốt của mình chặn.', arrow: 'd1d8', source: '',
  };
  return writeXlsx([
    { name: 'Câu hỏi', widths: WIDTHS, rows: [COLS, toRow(sample)] },
    { name: 'Hướng dẫn', widths: [18, 100], rows: [
      ['Cột', 'Cách điền'],
      ['Mã', 'Để trống khi thêm câu mới. Trùng mã với câu đã có thì câu đó được cập nhật.'],
      ['Mức độ', Object.values(LEVELS).join(' / ')],
      ['Thể loại', `${CATEGORIES.join(' / ')}, hoặc tên thể loại khác của riêng bạn`],
      ['FEN', 'Mã thế cờ để tự vẽ bàn cờ. Lấy tại lichess.org/editor. Có thể để trống nếu dùng Ảnh.'],
      ['Ảnh (link)', 'Link https:// tới ảnh. Có ảnh thì ảnh được hiển thị thay cho bàn cờ. Có thể để trống.'],
      ['Đáp án đúng', 'A, B, C hoặc D'],
      ['Mũi tên', 'Không bắt buộc. Nước đúng dạng d1d8, dùng để vẽ mũi tên trong lời giải.'],
      ['Nguồn', 'Không bắt buộc'],
    ] },
  ]);
}

/** Trả về { questions, errors }. Dòng lỗi được báo lại, dòng đúng vẫn dùng được. */
export function parseQuestions(buf) {
  let rows;
  try {
    rows = buf.subarray(0, 2).toString('latin1') === 'PK' ? readXlsx(buf) : readCsv(buf.toString('utf8'));
  } catch {
    throw new UserError('Không đọc được file. Hãy dùng file .xlsx hoặc .csv theo mẫu.');
  }
  const head = (rows[0] || []).map(norm);
  const at = Object.fromEntries(COLS.map((c) => [c, head.indexOf(norm(c))]));
  const missing = ['Mức độ', 'Thể loại', 'Câu hỏi', 'Đáp án A', 'Đáp án B', 'Đáp án C', 'Đáp án D', 'Đáp án đúng'].filter((c) => at[c] < 0);
  if (missing.length) throw new UserError(`File thiếu cột: ${missing.join(', ')}. Hãy tải file mẫu để xem định dạng.`);
  const questions = [];
  const errors = [];
  rows.slice(1).forEach((r, i) => {
    if (r.every((v) => !String(v).trim())) return;
    const g = (c) => String(at[c] >= 0 ? r[at[c]] ?? '' : '').trim();
    try {
      const ans = g('Đáp án đúng').toUpperCase();
      questions.push(cleanQuestion({
        id: g('Mã'), level: LEVEL_BY[norm(g('Mức độ'))], category: CAT_BY[norm(g('Thể loại'))] || g('Thể loại'),
        question: g('Câu hỏi'), fen: g('FEN'), image: g('Ảnh (link)'),
        options: ['A', 'B', 'C', 'D'].map((l) => g(`Đáp án ${l}`)), answer: ans.length === 1 ? 'ABCD'.indexOf(ans) : -1,
        explanation: g('Giải thích'), arrow: g('Mũi tên'), source: g('Nguồn'),
      }));
    } catch (e) {
      errors.push(`Dòng ${i + 2}: ${e.message}`);
    }
  });
  return { questions, errors };
}

const time = (ms) => (ms ? new Date(ms).toLocaleString('vi-VN', { hour12: false }) : '');

export function exportResults(attempts, exams) {
  const title = (a) => exams.find((e) => e.id === a.examId)?.title ?? '(đã xóa)';
  const cats = [...new Set(attempts.flatMap((a) => a.items.map((q) => q.category)))]
    .sort((a, b) => (CATEGORIES.indexOf(a) + 1 || 99) - (CATEGORIES.indexOf(b) + 1 || 99));
  const rows = attempts.map((a, i) => [
    i + 1, a.name, a.cls, title(a), LEVELS[a.level], a.submittedAt ? 'Đã nộp' : 'Đang làm',
    a.result?.score ?? '', a.items.length, a.result ? Math.round((a.result.score / a.result.total) * 100) / 10 : '',
    ...cats.map((c) => (a.result?.by[c] ? `${a.result.by[c][0]}/${a.result.by[c][1]}` : '')),
    time(a.startedAt), time(a.submittedAt), a.submittedAt ? Math.round((a.submittedAt - a.startedAt) / 6000) / 10 : '',
  ]);
  const detail = attempts.filter((a) => a.submittedAt).flatMap((a) => a.items.map((q, i) => [
    a.name, a.cls, title(a), i + 1, q.category, q.question, a.answers[i] < 0 ? '(bỏ trống)' : q.options[a.answers[i]],
    q.options[q.answer], a.answers[i] === q.answer ? 'Đúng' : 'Sai',
  ]));
  return writeXlsx([
    { name: 'Kết quả', widths: [6, 26, 14, 32, 12, 11, 10, 9, 11, ...cats.map(() => 16), 20, 20, 14],
      rows: [['STT', 'Họ và tên', 'Lớp / nhóm', 'Bài kiểm tra', 'Mức độ', 'Trạng thái', 'Số câu đúng', 'Tổng câu', 'Điểm /10', ...cats, 'Bắt đầu', 'Nộp bài', 'Số phút làm'], ...rows] },
    { name: 'Chi tiết', widths: [26, 14, 32, 6, 18, 46, 24, 24, 9],
      rows: [['Họ và tên', 'Lớp / nhóm', 'Bài kiểm tra', 'Câu', 'Thể loại', 'Câu hỏi', 'Đã chọn', 'Đáp án đúng', 'Kết quả'], ...detail] },
  ]);
}
