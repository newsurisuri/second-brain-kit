// 노드 자리 잡기: 서로 밀어내고, 선으로 이어진 것끼리 당긴다. 2D와 3D 자리를 따로 계산한다.
export function createLayout(nodes, edges, dims, previous) {
  const n = nodes.length;
  const index = new Map(nodes.map((node, i) => [node.id, i]));
  const pos = new Float64Array(n * 3);
  const vel = new Float64Array(n * 3);
  const degree = new Float64Array(n);
  const links = edges.map((e) => ({ a: index.get(e.source), b: index.get(e.target), rest: e.type === 'contain' ? 62 : 120, pull: e.type === 'contain' ? 0.5 : 0.06 }));
  for (const l of links) { degree[l.a]++; degree[l.b]++; }
  // 첫 자리는 항상 같은 규칙으로 정해서, 다시 열어도 같은 그림이 나온다.
  for (let i = 0; i < n; i++) {
    const old = previous?.get(nodes[i].id);
    const r = 26 * Math.cbrt(i + 0.5) * (dims === 2 ? 1.6 : 1);
    const angle = i * 2.399963;
    const h = dims === 3 ? 1 - (2 * (i + 0.5)) / n : 0;
    const flat = Math.sqrt(1 - h * h);
    pos[i * 3] = old ? old[0] : r * flat * Math.cos(angle);
    pos[i * 3 + 1] = old ? old[1] : r * flat * Math.sin(angle);
    pos[i * 3 + 2] = dims === 3 ? (old ? old[2] : r * h) : 0;
  }
  let alpha = previous ? 0.35 : 1;

  function step() {
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let dx = pos[i * 3] - pos[j * 3], dy = pos[i * 3 + 1] - pos[j * 3 + 1], dz = pos[i * 3 + 2] - pos[j * 3 + 2];
        let d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < 1) { dx = ((i * 7 + j) % 3) - 1 || 0.5; dy = ((i + j * 5) % 3) - 1 || -0.5; d2 = 1; }
        const f = (alpha * 900) / Math.max(d2, 60);
        vel[i * 3] += dx * f; vel[i * 3 + 1] += dy * f;
        vel[j * 3] -= dx * f; vel[j * 3 + 1] -= dy * f;
        if (dims === 3) { vel[i * 3 + 2] += dz * f; vel[j * 3 + 2] -= dz * f; }
      }
    }
    for (const { a, b, rest, pull } of links) {
      const dx = pos[b * 3] - pos[a * 3], dy = pos[b * 3 + 1] - pos[a * 3 + 1], dz = pos[b * 3 + 2] - pos[a * 3 + 2];
      const d = Math.hypot(dx, dy, dz) || 1;
      const f = ((d - rest) / d) * alpha * pull;
      const wa = degree[b] / (degree[a] + degree[b]);
      for (const [k, v] of [[0, dx], [1, dy], [2, dz]]) { vel[a * 3 + k] += v * f * wa; vel[b * 3 + k] -= v * f * (1 - wa); }
    }
    for (let k = 0; k < n * 3; k++) {
      vel[k] = (vel[k] - pos[k] * alpha * 0.025) * 0.6;
      pos[k] += Math.max(-40, Math.min(40, vel[k]));
    }
    alpha *= 0.985;
  }
  return {
    pos,
    get done() { return alpha < 0.01; },
    run(budgetMs) { const end = performance.now() + budgetMs; while (!this.done && performance.now() < end) step(); },
  };
}
