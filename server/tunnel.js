// Tự tải cloudflared (nếu máy chưa có) và mở một quick tunnel tới cổng học viên.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';

const run = promisify(execFile);
const BASE = 'https://github.com/cloudflare/cloudflared/releases/latest/download/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function assetName(platform = process.platform, arch = process.arch) {
  // Windows ARM chạy được bản amd64 nhờ giả lập.
  if (platform === 'win32') return arch === 'ia32' ? 'cloudflared-windows-386.exe' : 'cloudflared-windows-amd64.exe';
  if (platform === 'darwin') return `cloudflared-darwin-${arch === 'arm64' ? 'arm64' : 'amd64'}.tgz`;
  const linux = { x64: 'amd64', arm64: 'arm64', arm: 'arm' }[arch];
  if (platform === 'linux' && linux) return `cloudflared-linux-${linux}`;
  throw new Error(`Chưa hỗ trợ tự tải cloudflared cho ${platform}/${arch}. Hãy tự cài cloudflared rồi chạy lại.`);
}

export class Tunnel {
  constructor(port, binDir, dataDir) {
    this.port = port;
    this.binDir = binDir;
    this.config = path.join(dataDir, 'cloudflared.yml');
    this.state = { status: 'off', url: '', message: '' };
    this.wanted = false;
    this.run = 0; // tăng mỗi lần bật, để vòng lặp cũ tự dừng nếu tắt rồi bật lại nhanh
    this.child = null;
  }

  async works(bin) {
    try {
      await run(bin, ['--version'], { timeout: 20_000, windowsHide: true });
      return true;
    } catch {
      return false;
    }
  }

  async binary() {
    const local = path.join(this.binDir, process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');
    if (fs.existsSync(local) && (await this.works(local))) return local;
    if (await this.works('cloudflared')) return 'cloudflared';

    const asset = assetName();
    fs.mkdirSync(this.binDir, { recursive: true });
    const tmp = path.join(this.binDir, `${asset}.part`);
    this.set('downloading', 'Đang tải cloudflared (chỉ lần đầu)...');
    console.log('Đang tải', BASE + asset);
    const res = await fetch(BASE + asset);
    if (!res.ok) throw new Error(`Không tải được cloudflared (HTTP ${res.status})`);
    const total = Number(res.headers.get('content-length')) || 0;
    let got = 0;
    const body = Readable.fromWeb(res.body);
    body.on('data', (c) => {
      got += c.length;
      if (total) this.state.message = `Đang tải cloudflared (chỉ lần đầu)... ${Math.floor((got / total) * 100)}%`;
    });
    await pipeline(body, fs.createWriteStream(tmp));
    if (asset.endsWith('.tgz')) {
      await run('tar', ['-xzf', tmp, '-C', this.binDir]);
      fs.rmSync(tmp);
    } else {
      fs.renameSync(tmp, local);
    }
    if (process.platform !== 'win32') fs.chmodSync(local, 0o755);
    if (!(await this.works(local))) throw new Error('Đã tải cloudflared nhưng không chạy được. Phần mềm diệt virus có thể đang chặn.');
    return local;
  }

  set(status, message = '', url = '') {
    this.state = { status, message, url };
  }

  start() {
    if (this.wanted) return;
    this.wanted = true;
    this.loop(++this.run);
  }

  async loop(id) {
    const active = () => this.wanted && this.run === id;
    let failures = 0;
    while (active()) {
      try {
        this.set('starting', 'Đang chuẩn bị...');
        const bin = await this.binary();
        if (!active()) break;
        this.set('starting', 'Đang kết nối Cloudflare...');
        if (await this.connect(bin)) failures = 0;
        if (!active()) break;
        throw new Error('Kết nối Cloudflare bị ngắt');
      } catch (e) {
        if (!active()) break;
        console.error('Tunnel:', e.message);
        const wait = Math.min(60, 5 * 2 ** failures++);
        this.set('error', `${e.message}. Tự thử lại sau ${wait} giây.`);
        await sleep(wait * 1000);
      }
    }
    if (this.run === id) this.set('off');
  }

  /** Chạy tới khi cloudflared thoát. Trả về true nếu đã từng kết nối được. */
  connect(bin) {
    // File cấu hình rỗng riêng: quick tunnel không chạy nếu máy đã có sẵn ~/.cloudflared/config.yml.
    fs.writeFileSync(this.config, '# trống\n');
    return new Promise((resolve, reject) => {
      const child = spawn(bin, ['tunnel', '--config', this.config, '--no-autoupdate', '--url', `http://127.0.0.1:${this.port}`], { windowsHide: true });
      this.child = child;
      let log = '';
      let url = '';
      let ready = false;
      const read = (chunk) => {
        log = (log + chunk).slice(-8000);
        url ||= log.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/)?.[0] || '';
        if (!ready && url && /Registered tunnel connection/.test(log)) {
          ready = true;
          this.waitDns(url).then(() => {
            if (this.child !== child) return;
            this.set('on', '', url);
            console.log('Link công khai:', url);
          });
        }
      };
      child.stdout.on('data', read);
      child.stderr.on('data', read);
      child.on('error', (e) => { if (this.child === child) this.child = null; reject(e); });
      child.on('exit', (code) => {
        if (this.child === child) this.child = null;
        if (ready || !this.wanted) return resolve(ready);
        const reason = log.split('\n').filter((l) => / ERR |failed/i.test(l)).at(-1)?.trim().slice(0, 300);
        reject(new Error(reason || `cloudflared đã thoát (mã ${code})`));
      });
    });
  }

  // Hỏi DNS của Cloudflare trực tiếp: mở link quá sớm sẽ khiến máy nhớ kết quả "không tồn tại".
  async waitDns(url) {
    const host = new URL(url).hostname;
    for (let i = 0; i < 15; i++) {
      try {
        const r = await fetch(`https://1.1.1.1/dns-query?name=${host}&type=A`, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(4000) });
        if ((await r.json()).Answer?.length) return;
      } catch { /* mạng chặn 1.1.1.1 thì vẫn chờ theo thời gian */ }
      await sleep(1500);
    }
  }

  stop() {
    this.wanted = false;
    this.child?.kill();
    this.child = null;
    this.set('off');
  }
}
