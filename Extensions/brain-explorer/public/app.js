import { createLayout } from '/layout.js';
import { renderMarkdown } from '/markdown.js';

const $ = (s) => document.querySelector(s);
const canvas = $('#map'), ctx = canvas.getContext('2d'), stage = $('#stage'), panel = $('#panel'), tip = $('#tip'), input = $('#q'), resultsBox = $('#results');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.flat());
  return node;
};

let graph, nodes = [], byId = new Map(), edges = [], near = new Map();
let layout2, layout3, colors = {};
const view = { mode: 3, flat: 0, yaw: 0.5, pitch: -0.35, zoom: 1, panX: 0, panY: 0, depth: 900, auto: true, drag: 'rotate' };
let hover = null, selected = null, matches = null, dirty = true, width = 0, height = 0, resultIds = [];

/* ---------- 데이터 ---------- */
async function load(rescan) {
  const response = await fetch(`/api/graph${rescan ? '?rescan' : ''}`);
  if (!response.ok) throw new Error('폴더를 읽지 못했어요.');
  const old2 = new Map(), old3 = new Map();
  if (graph) nodes.forEach((n, i) => { old2.set(n.id, layout2.pos.slice(i * 3, i * 3 + 3)); old3.set(n.id, layout3.pos.slice(i * 3, i * 3 + 3)); });
  graph = await response.json();
  nodes = graph.nodes;
  byId = new Map(nodes.map((n) => [n.id, n]));
  edges = graph.edges.map((e) => ({ ...e, a: byId.get(e.source), b: byId.get(e.target) }));
  near = new Map(nodes.map((n) => [n.id, new Set([n.id])]));
  for (const e of edges) { near.get(e.source).add(e.target); near.get(e.target).add(e.source); }
  const top = new Set(edges.filter((e) => e.source === '.' && e.type === 'contain').map((e) => e.target));
  nodes.forEach((n, i) => {
    n.i = i;
    n.rank = n.id === '.' ? 3 : n.kind === 'folder' && top.has(n.id) ? 2 : n.kind === 'folder' ? 1 : 0;
    n.size = [6, 8, 11, 14][n.rank];
    const slot = graph.fields.indexOf(n.field);
    n.color = slot >= 0 && slot < 8 ? `s${slot + 1}` : 'neutral';
  });
  layout2 = createLayout(nodes, edges, 2, old2.size ? old2 : null);
  layout3 = createLayout(nodes, edges, 3, old3.size ? old3 : null);
  $('#title').textContent = byId.get('.').name;
  $('#title').title = graph.root;
  document.title = `${byId.get('.').name} · 브레인 탐색기`;
  const over = graph.skipped.overLimit, only = nodes.length === 1;
  $('#notice').textContent = over ? `항목이 많아서 ${nodes.length}개까지만 보여요. ${over}개는 빠졌어요.` : only ? '이 폴더에는 보여 줄 문서가 아직 없어요.' : '';
  drawLegend();
  selected = selected && byId.get(selected.id) || null;
  hover = null;
  showPanel();
  if (input.value.trim()) runSearch();
  dirty = true;
}

/* ---------- 모양 ---------- */
function icon(node) {
  const stroke = node.external ? `fill="none" stroke="var(--${node.color})" stroke-width="2"` : `fill="var(--${node.color})"`;
  return svg(node.kind === 'folder' ? `<rect x="2.5" y="2.5" width="11" height="11" rx="2" ${stroke}/>` : `<circle cx="8" cy="8" r="5" ${stroke}/>`);
}
function svg(inner, w = 16) {
  const holder = document.createElement('template');
  holder.innerHTML = `<svg width="${w}" height="16" viewBox="0 0 ${w} 16" aria-hidden="true">${inner}</svg>`; // 고정 문자열만 들어온다
  return holder.content.firstChild;
}
function drawLegend() {
  const row = (mark, label, count) => el('div', {}, mark, el('span', { textContent: label }), ...(count === undefined ? [] : [el('b', { textContent: count })]));
  const dot = (c) => svg(`<rect x="3" y="3" width="10" height="10" rx="5" fill="var(--${c})"/>`);
  const count = (test) => nodes.filter(test).length;
  const body = $('#legend-body');
  body.replaceChildren(...graph.fields.slice(0, 8).map((f, i) => row(dot(`s${i + 1}`), f, count((n) => n.field === f))));
  const rest = count((n) => n.color === 'neutral');
  if (rest) body.append(row(dot('neutral'), graph.fields.length > 8 ? '공통·그 밖의 분야' : '공통', rest));
  body.append(el('hr'),
    row(icon({ kind: 'folder', color: 'neutral' }), '폴더', count((n) => n.kind === 'folder')),
    row(icon({ kind: 'doc', color: 'neutral' }), '문서', count((n) => n.kind === 'doc')));
  if (nodes.some((n) => n.external)) body.append(row(icon({ kind: 'doc', color: 'neutral', external: true }), '폴더 바깥의 원본', count((n) => n.external)));
  body.append(el('hr'),
    row(svg('<path d="M1 8H27" stroke="var(--edge)" stroke-width="1.5"/>', 28), '폴더에 들어 있음', edges.filter((e) => e.type === 'contain').length),
    row(svg('<path d="M1 8H21" stroke="var(--link)" stroke-width="1.5" stroke-dasharray="4 3"/><path d="M27 8l-7-3.5v7z" fill="var(--link)"/>', 28), '문서가 링크함', edges.filter((e) => e.type === 'link').length));
}
function readColors() {
  const style = getComputedStyle(document.documentElement);
  for (const key of ['surface', 'ink', 'muted', 'edge', 'link', 'neutral', 's1', 's2', 's3', 's4', 's5', 's6', 's7', 's8']) colors[key] = style.getPropertyValue(`--${key}`).trim();
  dirty = true;
}

/* ---------- 화면 계산 ---------- */
// flat: 0이면 3D, 1이면 2D. 그 사이 값으로 부드럽게 바뀐다.
function project() {
  const t = 1 - view.flat;
  const cy = Math.cos(view.yaw * t), sy = Math.sin(view.yaw * t), cp = Math.cos(view.pitch * t), sp = Math.sin(view.pitch * t);
  for (const n of nodes) {
    const k = n.i * 3;
    const x = layout2.pos[k] * view.flat + layout3.pos[k] * t, y = layout2.pos[k + 1] * view.flat + layout3.pos[k + 1] * t, z = layout3.pos[k + 2] * t;
    const x1 = x * cy + z * sy, z1 = z * cy - x * sy;
    const y1 = y * cp - z1 * sp, z2 = z1 * cp + y * sp;
    n.s = Math.min(4, view.depth / Math.max(view.depth * 0.25, view.depth + z2 * t));
    n.px = x1 * n.s; n.py = y1 * n.s; n.z = z2;
  }
}
function place() {
  project();
  for (const n of nodes) {
    n.x = width / 2 + view.panX + n.px * view.zoom;
    n.y = height / 2 + view.panY + n.py * view.zoom;
    n.r = n.size * n.s * Math.min(1.7, Math.max(0.55, Math.sqrt(view.zoom)));
  }
}
function fit() {
  let far = 1;
  for (const p of layout3.pos) far = Math.max(far, Math.abs(p));
  view.depth = far * 3.2;
  project();
  const xs = nodes.map((n) => n.px), ys = nodes.map((n) => n.py);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const legend = $('#legend'), inset = legend.open && width > 700 ? legend.offsetWidth + 16 : 0; // 범례가 지도를 덮지 않게 비켜 놓는다
  view.zoom = Math.min(2.2, (width - inset - 120) / Math.max(x1 - x0, 60), (height - 130) / Math.max(y1 - y0, 60));
  view.zoom = Math.max(0.05, view.zoom);
  view.panX = inset / 2 - ((x0 + x1) / 2) * view.zoom;
  view.panY = -((y0 + y1) / 2) * view.zoom;
  dirty = true;
}
function zoomAt(factor, x = width / 2, y = height / 2) {
  const next = Math.min(12, Math.max(0.05, view.zoom * factor)), k = next / view.zoom;
  view.panX = (x - width / 2) * (1 - k) + view.panX * k;
  view.panY = (y - height / 2) * (1 - k) + view.panY * k;
  view.zoom = next; view.auto = false; dirty = true;
}

/* ---------- 그리기 ---------- */
function draw() {
  place();
  const ratio = canvas.width / width;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const focus = hover ?? (matches && !resultsBox.hidden ? null : selected); // 검색 중에는 찾은 항목을 먼저 강조한다
  const lit = focus ? near.get(focus.id) : null;
  const strong = (n) => (lit ? lit.has(n.id) : matches ? matches.has(n.id) : true);
  const far = view.depth / 3.2;
  const fog = (z) => 1 - Math.max(0, Math.min(0.45, ((z + far) / (2 * far)) * 0.45)) * (1 - view.flat);

  for (const e of edges) {
    const on = focus ? e.a === focus || e.b === focus : matches ? matches.has(e.source) && matches.has(e.target) : true;
    ctx.globalAlpha = (on ? 1 : 0.15) * fog((e.a.z + e.b.z) / 2);
    const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, d = Math.hypot(dx, dy);
    if (d < 1) continue;
    ctx.lineWidth = on && focus ? 2 : 1.3;
    ctx.beginPath();
    if (e.type === 'contain') {
      ctx.strokeStyle = colors.edge;
      ctx.moveTo(e.a.x, e.a.y); ctx.lineTo(e.b.x, e.b.y); ctx.stroke();
      continue;
    }
    // 링크는 살짝 휜 점선 + 화살표라서 같은 두 항목 사이의 포함 선과 겹치지 않는다.
    const mx = (e.a.x + e.b.x) / 2 - dy * 0.16, my = (e.a.y + e.b.y) / 2 + dx * 0.16;
    const ex = e.b.x - mx, ey = e.b.y - my, el2 = Math.hypot(ex, ey) || 1, ux = ex / el2, uy = ey / el2;
    const tx = e.b.x - ux * (e.b.r + 3), ty = e.b.y - uy * (e.b.r + 3);
    ctx.strokeStyle = ctx.fillStyle = colors.link;
    ctx.setLineDash([5, 4]);
    ctx.moveTo(e.a.x, e.a.y); ctx.quadraticCurveTo(mx, my, tx - ux * 6, ty - uy * 6); ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(tx - ux * 8 - uy * 4, ty - uy * 8 + ux * 4); ctx.lineTo(tx - ux * 8 + uy * 4, ty - uy * 8 - ux * 4); ctx.fill();
  }

  const shape = (n, r) => { ctx.beginPath(); if (n.kind === 'folder') ctx.roundRect(n.x - r, n.y - r, r * 2, r * 2, r * 0.3); else ctx.arc(n.x, n.y, r, 0, Math.PI * 2); };
  for (const n of [...nodes].sort((a, b) => b.z - a.z)) {
    ctx.globalAlpha = 1;
    shape(n, n.r + 2); ctx.fillStyle = colors.surface; ctx.fill();
    ctx.globalAlpha = (strong(n) ? 1 : 0.2) * fog(n.z);
    if (n.external) { shape(n, n.r - 1); ctx.lineWidth = 2.5; ctx.strokeStyle = colors[n.color]; ctx.stroke(); }
    else { shape(n, n.r); ctx.fillStyle = colors[n.color]; ctx.fill(); }
    if (n === selected || n === hover) { ctx.globalAlpha = 1; shape(n, n.r + 4); ctx.lineWidth = 2; ctx.strokeStyle = colors.ink; ctx.stroke(); }
  }

  // 이름은 중요한 것부터 넣고, 겹치면 뺀다.
  const score = (n) => (n === focus ? 100 : 0) + (lit?.has(n.id) ? 40 : 0) + (matches?.has(n.id) ? 30 : 0) + n.rank * 10 + n.s;
  const taken = nodes.map((n) => [n.x - n.r, n.y - n.r, n.x + n.r, n.y + n.r, n]);
  ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.lineJoin = 'round';
  for (const n of [...nodes].sort((a, b) => score(b) - score(a))) {
    if (n.x < -80 || n.x > width + 80 || n.y < -30 || n.y > height + 10 || (!strong(n) && n !== focus)) continue;
    ctx.font = `${n.rank >= 2 ? '600 14px' : '12px'} "Apple SD Gothic Neo", "Malgun Gothic", system-ui, sans-serif`;
    const label = n.name.length > 26 && n !== focus ? `${n.name.slice(0, 24)}…` : n.name;
    const w = ctx.measureText(label).width / 2 + 3, h = n.rank >= 2 ? 18 : 16;
    const box = [n.x - w, n.y + n.r + 4, n.x + w, n.y + n.r + 4 + h, n];
    if (n !== focus && taken.some((b) => b[4] !== n && !(n.rank >= 2 && b[4]) && // 분야 이름은 다른 이름과 겹칠 때만 뺀다
      box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
    taken.push([box[0], box[1], box[2], box[3], null]);
    ctx.globalAlpha = 1;
    ctx.lineWidth = 4; ctx.strokeStyle = colors.surface; ctx.strokeText(label, n.x, box[1]);
    ctx.fillStyle = colors.ink; ctx.fillText(label, n.x, box[1]);
  }
  ctx.globalAlpha = 1;
}
function frame() {
  if (graph && width) {
    if (!layout2.done || !layout3.done) {
      const budget = reduced.matches ? 1e4 : 7;
      layout3.run(budget); layout2.run(budget);
      if (view.auto) fit();
      dirty = true;
    }
    const goal = view.mode === 2 ? 1 : 0;
    if (view.flat !== goal) {
      const step = reduced.matches ? 1 : 0.07;
      view.flat = goal ? Math.min(1, view.flat + step) : Math.max(0, view.flat - step);
      if (view.auto) fit();
      dirty = true;
    }
    if (dirty) { dirty = false; draw(); }
  }
  requestAnimationFrame(frame);
}

/* ---------- 마우스·터치·키보드 ---------- */
const pointers = new Map();
let press = null;
const at = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
function pick(x, y) {
  let best = null, score = Infinity;
  for (const n of nodes) {
    const d = Math.hypot(n.x - x, n.y - y) - n.r;
    if (d < 8 && d + n.z * 0.001 < score) { best = n; score = d + n.z * 0.001; }
  }
  return best;
}
function moveNode(n, dx, dy) {
  const k = n.i * 3, sx = dx / (view.zoom * n.s), sy = dy / (view.zoom * n.s);
  if (view.mode === 2) { layout2.pos[k] += sx; layout2.pos[k + 1] += sy; return; }
  const cy = Math.cos(view.yaw), siny = Math.sin(view.yaw), cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
  const z1 = -sy * sp;
  layout3.pos[k] += sx * cy - z1 * siny;
  layout3.pos[k + 1] += sy * cp;
  layout3.pos[k + 2] += sx * siny + z1 * cy;
}
canvas.addEventListener('pointerdown', (e) => {
  const [x, y] = at(e);
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, [x, y]);
  press = { x, y, moved: pointers.size > 1, node: pointers.size === 1 && e.button === 0 ? pick(x, y) : null, pan: e.button !== 0 || e.shiftKey };
  tip.hidden = true;
});
canvas.addEventListener('pointermove', (e) => {
  const [x, y] = at(e), last = pointers.get(e.pointerId);
  if (!last) {
    const n = pick(x, y);
    if (n !== hover) { hover = n; dirty = true; canvas.classList.toggle('over', !!n); }
    tip.hidden = !n;
    if (n) {
      tip.replaceChildren(n.name, el('small', { textContent: `${describe(n)} · 연결 ${near.get(n.id).size - 1}개` }));
      tip.style.left = `${Math.max(0, Math.min(x + 14, width - tip.offsetWidth - 8))}px`;
      tip.style.top = `${Math.max(0, Math.min(y + 14, height - tip.offsetHeight - 8))}px`;
    }
    return;
  }
  const dx = x - last[0], dy = y - last[1];
  if (pointers.size === 2) {
    const other = [...pointers].find(([id]) => id !== e.pointerId)[1];
    const before = Math.hypot(last[0] - other[0], last[1] - other[1]), after = Math.hypot(x - other[0], y - other[1]);
    view.panX += dx / 2; view.panY += dy / 2;
    if (before > 10) zoomAt(after / before, (x + other[0]) / 2, (y + other[1]) / 2);
  } else {
    if (!press.moved && Math.hypot(x - press.x, y - press.y) < 4) return;
    press.moved = true;
    canvas.classList.add('dragging');
    view.auto = false;
    if (press.node) moveNode(press.node, dx, dy);
    else if (view.mode === 2 || press.pan || view.drag === 'pan') { view.panX += dx; view.panY += dy; }
    else { view.yaw -= dx * 0.006; view.pitch = Math.max(-1.5, Math.min(1.5, view.pitch + dy * 0.006)); }
  }
  pointers.set(e.pointerId, [x, y]);
  dirty = true;
});
function release(e) {
  if (!pointers.delete(e.pointerId)) return;
  canvas.classList.remove('dragging');
  if (e.type === 'pointerup' && press && !press.moved && e.button === 0) select(press.node);
  if (pointers.size) press = { ...press, moved: true, node: null };
}
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
canvas.addEventListener('pointerleave', () => { if (!pointers.size) { hover = null; tip.hidden = true; dirty = true; } });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('wheel', (e) => { e.preventDefault(); tip.hidden = true; zoomAt(Math.exp(-Math.max(-60, Math.min(60, e.deltaMode ? e.deltaY * 16 : e.deltaY)) * (e.ctrlKey ? 0.012 : 0.004)), ...at(e)); }, { passive: false });
canvas.addEventListener('keydown', (e) => {
  const move = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }[e.key];
  if (move) { view.panX += move[0]; view.panY += move[1]; view.auto = false; dirty = true; }
  else if (e.key === '+' || e.key === '=') zoomAt(1.25);
  else if (e.key === '-') zoomAt(0.8);
  else if (e.key === '0') { view.auto = true; fit(); }
  else if (e.key === 'Escape') select(null);
  else return;
  e.preventDefault();
});
const press1 = (selector, chosen) => document.querySelectorAll(selector).forEach((b) => b.setAttribute('aria-pressed', String(b === chosen)));
document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
  view.mode = Number(b.dataset.mode); view.auto = true; $('#drag').hidden = view.mode === 2; dirty = true; press1('[data-mode]', b);
}));
document.querySelectorAll('[data-drag]').forEach((b) => b.addEventListener('click', () => { view.drag = b.dataset.drag; press1('[data-drag]', b); }));
$('#in').addEventListener('click', () => zoomAt(1.3));
$('#out').addEventListener('click', () => zoomAt(1 / 1.3));
$('#fit').addEventListener('click', () => { view.auto = true; fit(); });
$('#rescan').addEventListener('click', async (e) => {
  e.target.disabled = true;
  try { await load(true); } catch { $('#notice').textContent = '폴더를 다시 읽지 못했어요. 터미널에서 서버가 켜져 있는지 확인해 주세요.'; }
  e.target.disabled = false;
});

/* ---------- 오른쪽 패널 ---------- */
const describe = (n) => `${n.external ? '폴더 바깥의 원본 ' : ''}${n.kind === 'folder' ? '폴더' : '문서'}${n.field ? ` · ${n.field}` : ''}`;
function rowFor(n, extra) {
  const text = el('span', {}, n.name);
  if (extra) text.append(el('small', {}, extra));
  return el('button', { className: 'row', onclick: () => select(n, true) }, icon(n), text);
}
function select(n, center) {
  selected = n;
  hover = null;
  if (n && center) {
    place();
    if (n.x < 60 || n.x > width - 60 || n.y < 60 || n.y > height - 60) { view.panX += width / 2 - n.x; view.panY += height / 2 - n.y; view.auto = false; }
  }
  dirty = true;
  showPanel();
}
function showPanel() {
  panel.scrollTop = 0;
  if (!selected) return showOutline();
  const n = selected;
  const items = (test, side) => edges.filter(test).map((e) => e[side]).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  const groups = [
    ['들어 있는 폴더', items((e) => e.type === 'contain' && e.b === n, 'a')],
    ['안에 있는 항목', items((e) => e.type === 'contain' && e.a === n, 'b')],
    ['이 문서가 링크한 항목', items((e) => e.type === 'link' && e.a === n, 'b')],
    [`이 ${n.kind === 'folder' ? '폴더' : '문서'}를 링크한 문서`, items((e) => e.type === 'link' && e.b === n, 'a')],
  ];
  const copy = el('button', { textContent: '복사', onclick: async () => {
    try { await navigator.clipboard.writeText(n.abs); copy.textContent = '복사됨'; } catch { copy.textContent = '복사 실패'; }
    setTimeout(() => { copy.textContent = '복사'; }, 1500);
  } });
  panel.replaceChildren(
    el('button', { className: 'back', textContent: '← 전체 목록', onclick: () => select(null) }),
    el('h2', { textContent: n.name }), el('p', { textContent: describe(n) }),
    el('div', { className: 'path' }, el('code', { textContent: n.abs }), copy));
  for (const [title, list] of groups) if (list.length) panel.append(el('h3', { textContent: `${title} ${list.length}개` }), ...list.map((x) => rowFor(x)));
  if (n.broken.length) panel.append(el('h3', { textContent: `찾지 못한 링크 ${n.broken.length}개 (지도에는 없음)` }), el('ul', { className: 'broken' }, n.broken.map((b) => el('li', { textContent: b }))));
  if (n.kind === 'doc') {
    const box = el('div', { className: 'preview', textContent: '불러오는 중…' });
    panel.append(el('h3', { textContent: '미리보기' }), box);
    preview(n, box);
  }
}
async function preview(n, box) {
  const raw = `/api/raw?id=${encodeURIComponent(n.id)}`;
  if (n.preview === 'image') return box.replaceChildren(el('img', { src: raw, alt: n.name }));
  if (n.preview === 'pdf') return box.replaceChildren(el('iframe', { src: raw, title: n.name }));
  if (n.preview === 'none') return box.replaceChildren('이 형식은 미리 볼 수 없어요. 경로를 복사해서 직접 열어 주세요.');
  try {
    const response = await fetch(`/api/file?id=${encodeURIComponent(n.id)}`);
    const data = await response.json();
    if (selected !== n) return;
    if (!response.ok) return box.replaceChildren(data.error);
    if (!data.text.trim()) return box.replaceChildren('빈 문서예요.');
    box.replaceChildren(n.preview === 'markdown' ? renderMarkdown(data.text, (target, label) => linkIn(n, target, label)) : el('pre', { textContent: data.text }));
    if (data.truncated) box.append(el('p', { textContent: '문서가 길어서 앞부분만 보여요.' }));
  } catch {
    if (selected === n) box.replaceChildren('미리보기를 불러오지 못했어요. 터미널에서 서버가 켜져 있는지 확인해 주세요.');
  }
}
function linkIn(from, target, label) {
  if (/^https?:\/\//i.test(target)) return el('a', { href: target, target: '_blank', rel: 'noopener noreferrer', textContent: label });
  let path = target.replace(/[?#].*$/, '');
  try { path = decodeURIComponent(path); } catch { /* 원문 그대로 */ }
  const parts = from.id.split('/').slice(0, -1);
  for (const p of path.split('/')) {
    if (p === '..') { if (parts.length && parts.at(-1) !== '..') parts.pop(); else parts.push('..'); } else if (p && p !== '.') parts.push(p);
  }
  const linked = edges.filter((e) => e.type === 'link' && e.a === from).map((e) => e.b);
  const hit = linked.find((n) => n.id === parts.join('/').normalize('NFC')) ?? linked.find((n) => n.id === path || n.id === `${path}.md` || n.name.replace(/\.md$/i, '').toLowerCase() === path.toLowerCase());
  return hit ? el('button', { className: 'inlink', textContent: label, onclick: () => select(hit, true) }) : el('span', { className: 'deadlink', textContent: label });
}
function showOutline() {
  const s = graph.skipped, hidden = [];
  if (s.secret) hidden.push(`열쇠·인증 파일 ${s.secret}개`);
  if (s.hidden) hidden.push(`숨김 항목 ${s.hidden}개`);
  if (s.symlink) hidden.push(`바로가기 ${s.symlink}개`);
  if (s.unreadable) hidden.push(`읽지 못한 항목 ${s.unreadable}개`);
  panel.replaceChildren(el('h2', { textContent: '전체 목록' }), el('p', { textContent: '지도나 목록에서 항목을 누르면 내용이 나와요.' }));
  const children = new Map();
  for (const e of edges) if (e.type === 'contain') children.set(e.a, [...(children.get(e.a) ?? []), e.b]);
  const add = (n, depth) => {
    const row = rowFor(n);
    row.style.paddingLeft = `${8 + depth * 16}px`;
    panel.append(row);
    (children.get(n) ?? []).forEach((c) => add(c, depth + 1));
  };
  add(byId.get('.'), 0);
  const outside = nodes.filter((n) => n.external);
  if (outside.length) panel.append(el('h3', { textContent: `폴더 바깥의 원본 ${outside.length}개` }), ...outside.map((n) => rowFor(n)));
  if (hidden.length) panel.append(el('h3', { textContent: '지도에서 뺀 것' }), el('p', { textContent: hidden.join(', ') }));
}

/* ---------- 검색 ---------- */
let searchRun = 0, timer;
function marked(text, words) {
  const pattern = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi');
  const out = []; let last = 0;
  for (const m of text.matchAll(pattern)) { out.push(text.slice(last, m.index), el('mark', { textContent: m[0] })); last = m.index + m[0].length; }
  return [...out, text.slice(last)];
}
async function runSearch() {
  const run = ++searchRun, query = input.value.trim().normalize('NFC');
  if (!query) { matches = null; resultIds = []; resultsBox.hidden = true; dirty = true; return; }
  try {
    const found = await (await fetch(`/api/search?q=${encodeURIComponent(query)}`)).json();
    if (run !== searchRun) return;
    const list = found.filter((f) => byId.has(f.id));
    matches = new Set(list.map((f) => f.id));
    resultIds = list.map((f) => f.id);
    const words = query.split(/\s+/);
    resultsBox.replaceChildren(el('p', { textContent: list.length ? `${list.length}개 찾음${list.length > 50 ? ' (50개까지 표시)' : ''}` : '찾은 항목이 없어요. 다른 낱말로 찾아 보세요.' }),
      ...list.slice(0, 50).map((f) => { const row = rowFor(byId.get(f.id), marked(f.snippet || f.id, words)); row.addEventListener('click', () => { resultsBox.hidden = true; dirty = true; }); return row; }));
  } catch {
    if (run !== searchRun) return;
    resultsBox.replaceChildren(el('p', { textContent: '검색하지 못했어요. 터미널에서 서버가 켜져 있는지 확인해 주세요.' }));
  }
  resultsBox.hidden = document.activeElement !== input;
  dirty = true;
}
input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(runSearch, 150); });
input.addEventListener('focus', () => { if (input.value.trim() && resultsBox.childElementCount) { resultsBox.hidden = false; dirty = true; } });
input.addEventListener('keydown', async (e) => {
  if (e.isComposing) return; // 한글을 조합하는 중의 Enter는 무시한다
  if (e.key === 'Enter') { clearTimeout(timer); await runSearch(); if (resultIds[0]) { select(byId.get(resultIds[0]), true); resultsBox.hidden = true; dirty = true; } }
  else if (e.key === 'Escape') { input.value = ''; runSearch(); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); resultsBox.querySelector('button')?.focus(); }
});
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.search')) { resultsBox.hidden = true; dirty = true; } });

/* ---------- 시작 ---------- */
new ResizeObserver(() => {
  width = stage.clientWidth; height = stage.clientHeight;
  const ratio = devicePixelRatio || 1;
  canvas.width = width * ratio; canvas.height = height * ratio;
  if (graph && view.auto) fit();
  dirty = true;
}).observe(stage);
$('#legend').addEventListener('toggle', () => { if (graph && view.auto) fit(); });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', readColors);
if (innerWidth <= 800) $('#legend').open = false;
readColors();
load().then(() => requestAnimationFrame(frame)).catch((e) => { $('#notice').textContent = `${e.message} 터미널에서 서버가 켜져 있는지 확인해 주세요.`; });
