const NAMES = { k: 'Vua', q: 'Hậu', r: 'Xe', b: 'Tượng', n: 'Mã', p: 'Tốt' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Vẽ bàn cờ SVG từ FEN. Bên đến lượt đi luôn ở phía dưới. */
export function board(fen, arrow = '') {
  const [pos, turn = 'w'] = fen.split(/\s+/);
  const flip = turn === 'b';
  const xy = (f, r) => (flip ? [7 - f, r] : [f, 7 - r]);
  let squares = '';
  let pieces = '';
  const seen = { w: [], b: [] };
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const [x, y] = xy(f, r);
      const light = (f + r) % 2;
      const hot = arrow && [arrow.slice(0, 2), arrow.slice(2, 4)].includes('abcdefgh'[f] + (r + 1));
      squares += `<rect x="${x * 45}" y="${y * 45}" width="45" height="45" fill="${hot ? (light ? '#f3df7c' : '#cdb53f') : light ? '#eeeed2' : '#769656'}"/>`;
      const ink = light ? '#5f7d43' : '#eeeed2';
      if (x === 0) squares += `<text x="${3}" y="${y * 45 + 11}" fill="${ink}">${r + 1}</text>`;
      if (y === 7) squares += `<text x="${x * 45 + 42}" y="357" text-anchor="end" fill="${ink}">${'abcdefgh'[f]}</text>`;
    }
  }
  pos.split('/').forEach((row, i) => {
    let f = 0;
    for (const c of row) {
      if (/\d/.test(c)) { f += +c; continue; }
      const color = c === c.toUpperCase() ? 'w' : 'b';
      const [x, y] = xy(f, 7 - i);
      pieces += `<image href="/shared/pieces/${color}${c.toUpperCase()}.svg" x="${x * 45}" y="${y * 45}" width="45" height="45"/>`;
      seen[color].push(`${NAMES[c.toLowerCase()]} ${'abcdefgh'[f]}${8 - i}`);
      f++;
    }
  });
  let line = '';
  if (arrow) {
    const at = (s) => xy(s.charCodeAt(0) - 97, +s[1] - 1).map((v) => v * 45 + 22.5);
    const [[x1, y1], [x2, y2]] = [at(arrow.slice(0, 2)), at(arrow.slice(2, 4))];
    const a = Math.atan2(y2 - y1, x2 - x1);
    const p = (d, t) => `${x2 - d * Math.cos(a + t)},${y2 - d * Math.sin(a + t)}`;
    line = `<g opacity=".8" fill="#c9581f" stroke="#c9581f"><path d="M${x1},${y1}L${p(14, 0)}" stroke-width="7"/><path stroke="none" d="M${x2},${y2}L${p(20, 0.55)}L${p(20, -0.55)}Z"/></g>`;
  }
  const label = `Bàn cờ, ${turn === 'w' ? 'Trắng' : 'Đen'} đi. Trắng: ${seen.w.join(', ')}. Đen: ${seen.b.join(', ')}.`;
  return `<svg class="board" viewBox="0 0 360 360" role="img" aria-label="${esc(label)}" font-size="10" font-weight="600">${squares}${pieces}${line}</svg>`;
}

export function figure(q, arrow = '') {
  if (q.image) return `<img class="board" src="${esc(q.image)}" alt="Hình của câu hỏi">`;
  if (q.fen) return board(q.fen, arrow);
  return '<div class="board noboard" aria-hidden="true">?</div>';
}

export async function api(url, { method = 'GET', json, body, headers = {} } = {}) {
  const res = await fetch(url, {
    method,
    headers: { ...(json ? { 'content-type': 'application/json' } : {}), ...headers },
    body: json ? JSON.stringify(json) : body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Lỗi máy chủ (${res.status})`), { status: res.status });
  return data;
}

export const review = (items, answers) => items.map((q, i) => {
  const a = answers[i];
  const ok = a === q.answer;
  return `<article class="rv">${figure(q, q.arrow)}<div>
    <div class="tag">Câu ${i + 1} · ${esc(q.category)}</div>
    <p class="rvq">${esc(q.question)}</p>
    <p><b class="${ok ? 'ok' : 'bad'}">${ok ? 'Đúng' : a < 0 ? 'Bỏ trống' : 'Sai'}</b>${!ok && a >= 0 ? ` · Đã chọn ${'ABCD'[a]}. ${esc(q.options[a])}` : ''}</p>
    <p>Đáp án: <b>${'ABCD'[q.answer]}. ${esc(q.options[q.answer])}</b></p>
    <p class="note">${esc(q.explanation)}</p></div></article>`;
}).join('');

export const bars = (by) => Object.entries(by).map(([g, [a, b]]) =>
  `<div class="bar"><span>${esc(g)}</span><s><i style="width:${(a / b) * 100}%"></i></s><span>${a}/${b}</span></div>`).join('');
