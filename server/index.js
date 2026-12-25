import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { adminServer, studentServer } from './app.js';
import { Store } from './store.js';
import { Tunnel } from './tunnel.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.env.DATA_DIR || path.join(root, 'data');
const pub = path.join(root, 'public');

const store = new Store(dataDir, path.join(root, 'seed', 'questions.json'));
const port = Number(process.env.PORT) || 8000;
const adminPort = Number(process.env.ADMIN_PORT) || 8001;
const tunnel = new Tunnel(port, path.join(root, 'bin'), dataDir);

// Chỉ nghe trên máy này; học viên vào qua Cloudflare Tunnel.
const listen = (server, p, env) => new Promise((resolve) => {
  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE'
      ? `Cổng ${p} đang được dùng (ứng dụng này ở cửa sổ khác, hoặc Docker...). Hãy tắt chương trình đó, hoặc đổi cổng bằng biến môi trường ${env}.`
      : e.message);
    process.exit(1);
  });
  server.listen(p, '127.0.0.1', resolve);
});
await listen(studentServer(store, pub), port, 'PORT');
await listen(adminServer(store, pub, tunnel, port), adminPort, 'ADMIN_PORT');

const adminUrl = `http://localhost:${adminPort}`;
console.log(`
  Trang quản lý (giáo viên):  ${adminUrl}
  Trang làm bài (học viên):   http://localhost:${port}
  Ngân hàng câu hỏi:          ${store.questions.length} câu

  Giữ cửa sổ này mở trong lúc học viên làm bài. Nhấn Ctrl+C để tắt.
`);

if (!process.env.NO_OPEN) {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', adminUrl]]
    : process.platform === 'darwin' ? ['open', [adminUrl]] : ['xdg-open', [adminUrl]];
  spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true }).on('error', () => {}).unref();
}

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => process.exit(0));
process.on('exit', () => tunnel.stop());
