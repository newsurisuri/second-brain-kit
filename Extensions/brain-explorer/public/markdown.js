// 작은 마크다운 미리보기. 파일 내용은 글자로만 넣고 HTML로 실행하지 않는다.
const el = (tag, children = [], props = {}) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...[children].flat());
  return node;
};

function inline(text, openLink) {
  const out = [];
  const pattern = /(`+)([^`]+)\1|\*\*(.+?)\*\*|(!?)\[([^\]]*)\]\(\s*(?:<([^>]+)>|([^()\s]*(?:\([^()]*\)[^()\s]*)*))[^)]*\)|\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;
  let last = 0;
  for (const m of text.matchAll(pattern)) {
    out.push(text.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[2] !== undefined) out.push(el('code', m[2]));
    else if (m[3] !== undefined) out.push(el('strong', inline(m[3], openLink)));
    else out.push(openLink(m[8] ?? m[6] ?? m[7] ?? '', m[9] ?? m[8] ?? (m[5] || m[6] || m[7])));
  }
  out.push(text.slice(last));
  return out;
}

export function renderMarkdown(source, openLink) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const root = document.createDocumentFragment();
  const put = (s) => inline(s, openLink);
  const cells = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
  const listItem = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
  let i = 0;
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    if (end > 0) { root.append(el('pre', lines.slice(1, end).join('\n'), { className: 'front' })); i = end + 1; }
  }
  while (i < lines.length) {
    const line = lines[i];
    const fence = line.match(/^\s*(`{3,}|~{3,})/);
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (!line.trim()) i++;
    else if (fence) {
      const body = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence[1]); i++) body.push(lines[i]);
      i++;
      root.append(el('pre', body.join('\n')));
    } else if (heading) {
      root.append(el(`h${Math.min(heading[1].length + 2, 6)}`, put(heading[2])));
      i++;
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { root.append(el('hr')); i++; }
    else if (line.includes('|') && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1] ?? '')) {
      const head = el('tr', cells(line).map((c) => el('th', put(c))));
      const rows = [];
      for (i += 2; i < lines.length && lines[i].includes('|'); i++) rows.push(el('tr', cells(lines[i]).map((c) => el('td', put(c)))));
      root.append(el('div', el('table', [el('thead', head), el('tbody', rows)]), { className: 'table' }));
    } else if (listItem.test(line)) {
      const list = el(/^\s*\d/.test(line) ? 'ol' : 'ul');
      for (let m; i < lines.length && (m = lines[i].match(listItem)); i++) {
        const item = el('li', put(m[3]));
        item.style.marginLeft = `${Math.min(Math.floor(m[1].length / 2), 4) * 14}px`;
        if (/^\d/.test(m[2])) item.value = parseInt(m[2], 10);
        list.append(item);
      }
      root.append(list);
    } else if (/^\s*>/.test(line)) {
      const body = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) body.push(lines[i].replace(/^\s*>\s?/, ''));
      root.append(el('blockquote', body.flatMap((b, k) => (k ? [el('br'), ...put(b)] : put(b)))));
    } else {
      const body = [line];
      for (i++; i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\s*(`{3,}|~{3,}|>|[-*+]\s|\d+[.)]\s|\|))/.test(lines[i]); i++) body.push(lines[i]);
      root.append(el('p', put(body.join(' '))));
    }
  }
  return root;
}
