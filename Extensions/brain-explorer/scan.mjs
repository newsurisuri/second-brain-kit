// 폴더를 읽어 노드(폴더·문서)와 선(포함·링크)을 만든다. 파일은 읽기만 하고 고치지 않는다.
import fs from 'node:fs/promises';
import path from 'node:path';

export const MAX_NODES = 1500;
const MAX_TEXT = 1024 * 1024; // 이보다 큰 파일은 앞부분만 읽는다
const TEXT_EXT = new Set(['.md', '.markdown', '.txt', '.html', '.htm', '.json', '.csv', '.tsv', '.yml', '.yaml', '.js', '.mjs', '.ts', '.css', '.py', '.sh', '.xml', '.log']);
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg']);
const SKIP_DIRS = new Set(['node_modules', '__pycache__', 'venv']);
const SECRET = /^(?:.*\.(?:pem|key|p12|pfx|keystore|jks|env)|id_(?:rsa|ed25519|ecdsa|dsa).*|(?:credentials?|secrets?|tokens?|service[-_]?account.*)(?:\..*)?)$/i;

// 맥은 한글 파일명을 자모로 나눠 저장하기도 해서, 비교할 때는 항상 합친 글자로 바꾼다.
const nfc = (s) => s.normalize('NFC');
const toId = (root, abs) => nfc(path.relative(root, abs).split(path.sep).join('/')) || '.';
const isHidden = (name) => name.startsWith('.');
const isInside = (base, target) => {
  const rel = path.relative(base, target);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
};

export function previewKind(name) {
  const ext = path.extname(name).toLowerCase();
  if (ext === '.md' || ext === '.markdown') return 'markdown';
  if (TEXT_EXT.has(ext)) return 'text';
  if (IMAGE_EXT.has(ext)) return 'image';
  if (ext === '.pdf') return 'pdf';
  return 'none';
}

export async function readText(abs, limit = MAX_TEXT) {
  const handle = await fs.open(abs, 'r');
  try {
    const { size } = await handle.stat();
    const buffer = Buffer.alloc(Math.min(size, limit));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return { text: nfc(buffer.subarray(0, bytesRead).toString('utf8')), truncated: size > limit };
  } finally {
    await handle.close();
  }
}

// 문서 안에 적힌 링크 주소를 뽑는다. 코드 예시 안의 링크는 진짜 링크가 아니므로 뺀다.
export function extractLinks(text, name) {
  const found = [];
  const ext = path.extname(name).toLowerCase();
  if (ext === '.md' || ext === '.markdown') {
    const body = text
      .replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[^\n]*$|$(?![\s\S]))/gm, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/(`+)[^`\n]+\1/g, '');
    for (const m of body.matchAll(/\[(?:[^\]\\\n]|\\.)*\]\(\s*(?:<([^>\n]+)>|([^()\s<>]*(?:\([^()\n]*\)[^()\s<>]*)*))(?:\s+["'][^\n]*?["'])?\s*\)/g)) {
      found.push({ target: m[1] ?? m[2], type: 'path' });
    }
    for (const m of body.matchAll(/^ {0,3}\[[^\]\n]+\]:\s*(?:<([^>\n]+)>|(\S+))/gm)) found.push({ target: m[1] ?? m[2], type: 'path' });
    for (const m of body.matchAll(/\[\[([^\]|#\n]+)(?:[|#][^\]\n]*)?\]\]/g)) found.push({ target: m[1].trim(), type: 'wiki' });
    if (/^claude(\.local)?\.md$/i.test(name)) {
      for (const m of body.matchAll(/(?:^|\s)@([^\s@~/][^\s@]*\.\w+)/g)) found.push({ target: m[1], type: 'path' });
    }
  } else if (ext === '.html' || ext === '.htm') {
    const body = text.replace(/<!--[\s\S]*?-->/g, '');
    for (const m of body.matchAll(/\s(?:href|src|data-composition-src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) found.push({ target: m[1] ?? m[2], type: 'path' });
  }
  return found.filter(({ target }) => target && !target.startsWith('#') && !target.startsWith('/') && !/^[a-z][a-z\d+.-]*:/i.test(target));
}

export async function scan(rootInput, { ownDir } = {}) {
  const root = await fs.realpath(rootInput);
  const workspace = path.dirname(root);
  const nodes = new Map();
  const texts = new Map();
  const edges = new Map();
  const skipped = { secret: 0, hidden: 0, symlink: 0, unreadable: 0, overLimit: 0 };

  const addEdge = (source, target, type) => {
    if (source !== target) edges.set(`${type}\n${source}\n${target}`, { source, target, type });
  };
  const addNode = (abs, kind, extra = {}) => {
    const id = toId(root, abs);
    const name = nfc(path.basename(abs));
    const node = { id, name, kind, abs, field: null, external: false, preview: kind === 'doc' ? previewKind(name) : 'none', broken: [], ...extra };
    nodes.set(id, node);
    return node;
  };

  async function walk(dir, parent, field) {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      skipped.unreadable++;
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      if (SECRET.test(entry.name) || /^\.env/i.test(entry.name)) { skipped.secret++; continue; }
      if (isHidden(entry.name)) { skipped.hidden++; continue; }
      if (entry.isSymbolicLink()) { skipped.symlink++; continue; }
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || abs === ownDir) continue;
        if (ownDir && path.dirname(ownDir) === abs) {
          const others = (await fs.readdir(abs)).filter((n) => !isHidden(n) && path.join(abs, n) !== ownDir);
          if (!others.length) continue; // 이 탐색기만 들어 있는 폴더는 보여 줄 내용이 없다
        }
      } else if (!entry.isFile()) continue;
      if (nodes.size >= MAX_NODES) { skipped.overLimit++; continue; }
      const isDir = entry.isDirectory();
      const node = addNode(abs, isDir ? 'folder' : 'doc');
      node.field = field ?? (isDir ? node.name : null);
      addEdge(parent.id, node.id, 'contain');
      if (isDir) await walk(abs, node, node.field);
    }
  }
  await walk(root, addNode(root, 'folder'), null);

  const inner = [...nodes.values()];
  const byName = new Map();
  for (const n of inner) {
    if (n.kind !== 'doc') continue;
    for (const key of new Set([n.name.toLowerCase(), n.name.replace(/\.(md|markdown)$/i, '').toLowerCase()])) {
      byName.set(key, [...(byName.get(key) ?? []), n]);
    }
  }

  async function resolvePath(from, raw) {
    const clean = raw.replace(/[?#].*$/, '');
    const candidates = [raw, clean];
    try { candidates.push(decodeURIComponent(clean)); } catch { /* 잘못된 % 표기는 원문 그대로 쓴다 */ }
    for (const candidate of new Set(candidates)) {
      if (!candidate) continue;
      const abs = path.resolve(path.dirname(from.abs), candidate);
      const known = nodes.get(toId(root, abs));
      if (known) return known;
      // 색인 폴더 바깥의 원본: 바로 위 작업 폴더 안에 실제로 있을 때만 연결한다.
      try {
        const real = await fs.realpath(abs);
        if (!isInside(workspace, real) || isInside(root, real)) continue;
        const parts = path.relative(workspace, real).split(path.sep);
        if (parts.some((p) => isHidden(p) || SECRET.test(p) || SKIP_DIRS.has(p))) continue;
        const again = nodes.get(toId(root, real));
        if (again) return again;
        if (nodes.size >= MAX_NODES) { skipped.overLimit++; continue; }
        const stat = await fs.stat(real);
        if (stat.isFile() || stat.isDirectory()) return addNode(real, stat.isDirectory() ? 'folder' : 'doc', { external: true });
      } catch { /* 없는 파일 */ }
    }
    return null;
  }
  function resolveWiki(target) {
    const key = nfc(target).toLowerCase();
    const exact = nodes.get(nfc(target)) ?? nodes.get(`${nfc(target)}.md`);
    if (exact) return exact;
    const matches = byName.get(key) ?? [];
    return matches.length === 1 ? matches[0] : null; // 같은 이름이 여럿이면 추측하지 않는다
  }

  for (const node of inner) {
    if (node.kind !== 'doc' || !['markdown', 'text'].includes(node.preview)) continue;
    try {
      const { text } = await readText(node.abs);
      texts.set(node.id, text);
      for (const { target, type } of extractLinks(text, node.name)) {
        const hit = type === 'wiki' ? resolveWiki(target) : await resolvePath(node, target);
        if (hit) addEdge(node.id, hit.id, 'link');
        else if (!node.broken.includes(target)) node.broken.push(target);
      }
    } catch {
      skipped.unreadable++;
    }
  }

  // 바깥 원본의 본문도 검색되게 하고, 분야는 자신을 링크한 문서에서 가져온다(여러 분야면 공통).
  for (const node of nodes.values()) {
    if (!node.external) continue;
    const fields = new Set([...edges.values()].filter((e) => e.target === node.id).map((e) => nodes.get(e.source).field));
    node.field = fields.size === 1 ? [...fields][0] : null;
    if (['markdown', 'text'].includes(node.preview)) {
      try { texts.set(node.id, (await readText(node.abs)).text); } catch { skipped.unreadable++; }
    }
  }

  const fields = [...new Set(inner.filter((n) => n.kind === 'folder' && n.field).map((n) => n.field))];
  return { root, nodes, texts, edges: [...edges.values()], fields, skipped };
}

export function search(graph, query) {
  const words = nfc(query).toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const results = [];
  for (const node of graph.nodes.values()) {
    const name = node.name.toLowerCase();
    const text = graph.texts.get(node.id) ?? '';
    const lower = text.toLowerCase();
    if (!words.every((w) => name.includes(w) || lower.includes(w))) continue;
    const inName = words.every((w) => name.includes(w));
    const word = words.find((w) => lower.includes(w));
    let snippet = '';
    if (word) {
      const at = lower.indexOf(word);
      const start = Math.max(0, at - 30);
      snippet = (start ? '…' : '') + text.slice(start, at + 70).replace(/\s+/g, ' ').trim() + (at + 70 < text.length ? '…' : '');
    }
    results.push({ id: node.id, inName, snippet });
  }
  return results.sort((a, b) => Number(b.inName) - Number(a.inName) || a.id.localeCompare(b.id, 'ko'));
}
