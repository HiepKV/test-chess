// Lưu dữ liệu bằng file JSON trong thư mục data/. Ghi ra file tạm rồi đổi tên
// để mất điện giữa chừng cũng không làm hỏng file cũ.
import fs from 'node:fs';
import path from 'node:path';

export function writeJson(file, value) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 1));
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      // Trên Windows, phần mềm diệt virus có thể giữ file trong chốc lát.
      if (i >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
}

function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`File dữ liệu bị hỏng: ${file} (${e.message})`);
  }
}

export class Store {
  constructor(dir, seedFile) {
    this.dir = dir;
    this.seedFile = seedFile;
    this.attemptDir = path.join(dir, 'attempts');
    this.uploadDir = path.join(dir, 'uploads');
    fs.mkdirSync(this.attemptDir, { recursive: true });
    fs.mkdirSync(this.uploadDir, { recursive: true });

    this.questions = readJson(path.join(dir, 'questions.json'), null);
    if (!this.questions) {
      this.questions = [];
      this.seed();
    }
    this.exams = readJson(path.join(dir, 'exams.json'), []);
    this.attempts = new Map();
    for (const f of fs.readdirSync(this.attemptDir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const a = readJson(path.join(this.attemptDir, f));
        this.attempts.set(a.id, a);
      } catch (e) {
        console.warn('Bỏ qua bài làm không đọc được:', e.message);
      }
    }
  }

  /** Thêm các câu mẫu còn thiếu, không đụng tới câu đã có. */
  seed() {
    const have = new Set(this.questions.map((q) => q.id));
    const add = readJson(this.seedFile, []).filter((q) => !have.has(q.id));
    this.questions.push(...add);
    this.saveQuestions();
    return add.length;
  }

  saveQuestions() {
    writeJson(path.join(this.dir, 'questions.json'), this.questions);
  }
  saveExams() {
    writeJson(path.join(this.dir, 'exams.json'), this.exams);
  }
  saveAttempt(a) {
    this.attempts.set(a.id, a);
    writeJson(path.join(this.attemptDir, `${a.id}.json`), a);
  }
  deleteAttempt(id) {
    if (!this.attempts.delete(id)) return false;
    fs.rmSync(path.join(this.attemptDir, `${id}.json`), { force: true });
    return true;
  }
}
