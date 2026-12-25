import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { UserError } from './quiz.js';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
};

export function sendFile(res, root, rel) {
  const file = path.resolve(root, rel);
  const type = TYPES[path.extname(file)];
  if (!type || !file.startsWith(path.resolve(root) + path.sep) || !fs.existsSync(file)) throw new UserError('Không tìm thấy', 404);
  res.writeHead(200, { 'content-type': type, 'cache-control': /\.(svg|png|jpg|webp|gif)$/.test(file) ? 'max-age=86400' : 'no-cache' });
  fs.createReadStream(file).pipe(res);
}

export function sendJson(res, value, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
}

export function sendXlsx(res, buf, name) {
  res.writeHead(200, {
    'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'content-disposition': `attachment; filename="${name}"`,
    'cache-control': 'no-store',
  });
  res.end(buf);
}

export async function readBody(req, max) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > max) throw new UserError('Dữ liệu gửi lên quá lớn', 413);
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

export async function readJsonBody(req, max = 64 * 1024) {
  try {
    const v = JSON.parse((await readBody(req, max)).toString('utf8'));
    if (v && typeof v === 'object') return v;
  } catch (e) {
    if (e instanceof UserError) throw e;
  }
  throw new UserError('Dữ liệu gửi lên không hợp lệ');
}

/** routes: [method, RegExp, handler(req, res, ...groups)] */
export function createServer(routes, guard) {
  return http.createServer(async (req, res) => {
    try {
      res.setHeader('x-content-type-options', 'nosniff');
      res.setHeader('referrer-policy', 'no-referrer');
      res.setHeader('x-frame-options', 'DENY');
      const { pathname, searchParams } = new URL(req.url, 'http://x');
      req.query = searchParams;
      guard?.(req);
      for (const [method, re, handler] of routes) {
        const m = (method === req.method || (method === 'GET' && req.method === 'HEAD')) && pathname.match(re);
        if (m) return await handler(req, res, ...m.slice(1));
      }
      throw new UserError('Không tìm thấy', 404);
    } catch (e) {
      const known = e instanceof UserError;
      if (!known) console.error(e);
      if (res.headersSent) return res.destroy();
      sendJson(res, { error: known ? e.message : 'Máy chủ gặp lỗi' }, known ? e.status : 500);
    }
  });
}
