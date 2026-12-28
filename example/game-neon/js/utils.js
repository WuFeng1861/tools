'use strict';

// ===================== 数学 / 杂项工具 =====================
const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
const randInt = (a, b) => Math.floor(rand(a, b + 1));
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const dist = (x1, y1, x2, y2) => Math.hypot(x2 - x1, y2 - y1);
const tileC = i => i * TILE + TILE / 2; // 瓦片索引 → 中心像素
const tileOf = p => Math.floor(p / TILE);
// 按目标类别（Boss / 精英 / 普通）取对应的百分比伤害系数
const pctFor = (e, p) => (e.type === 'boss' ? p.boss : e.elite ? p.elite : p.normal);

// 将角度 a 向 b 旋转，最多旋转 max 弧度
function rotateTowards(a, b, max) {
  let d = b - a;
  while (d > Math.PI) d -= TAU;
  while (d < -Math.PI) d += TAU;
  return Math.abs(d) <= max ? b : a + Math.sign(d) * max;
}
function angleDiff(a, b) {
  let d = b - a;
  while (d > Math.PI) d -= TAU;
  while (d < -Math.PI) d += TAU;
  return d;
}
// 点到线段的最短距离
function segDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return Math.hypot(px - x1, py - y1);
  const t = clamp(((px - x1) * dx + (py - y1) * dy) / l2, 0, 1);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

// 颜色工具
function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function withAlpha(hex, a) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}
function shade(hex, amt) {
  const [r, g, b] = hexToRgb(hex);
  const f = v => clamp(Math.round(amt > 0 ? v + (255 - v) * amt : v * (1 + amt)), 0, 255);
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}

// 可复现随机数（用于静态装饰）
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ===================== 流场寻路（从源点做 4 方向 BFS） =====================
class FlowField {
  constructor() {
    this.dist = new Int16Array(COLS * ROWS);
    this.queue = new Int32Array(COLS * ROWS);
    this.valid = false;
  }
  // isWalkable(x, y) → 布尔；sources = [{x, y}, ...]
  compute(isWalkable, sources) {
    const d = this.dist, q = this.queue;
    d.fill(-1);
    let head = 0, tail = 0;
    for (const s of sources) {
      const i = s.y * COLS + s.x;
      if (d[i] !== 0) { d[i] = 0; q[tail++] = i; }
    }
    while (head < tail) {
      const i = q[head++];
      const x = i % COLS, y = (i / COLS) | 0;
      const nd = d[i] + 1;
      if (x > 0) { const j = i - 1; if (d[j] < 0 && isWalkable(x - 1, y)) { d[j] = nd; q[tail++] = j; } }
      if (x < COLS - 1) { const j = i + 1; if (d[j] < 0 && isWalkable(x + 1, y)) { d[j] = nd; q[tail++] = j; } }
      if (y > 0) { const j = i - COLS; if (d[j] < 0 && isWalkable(x, y - 1)) { d[j] = nd; q[tail++] = j; } }
      if (y < ROWS - 1) { const j = i + COLS; if (d[j] < 0 && isWalkable(x, y + 1)) { d[j] = nd; q[tail++] = j; } }
    }
    this.valid = true;
    return this;
  }
  at(gx, gy) {
    if (gx < 0 || gy < 0 || gx >= COLS || gy >= ROWS) return -1;
    return this.dist[gy * COLS + gx];
  }
  // 返回距离更小（更接近源点）的相邻瓦片
  next(gx, gy) {
    const d = this.at(gx, gy);
    if (d <= 0) return null;
    if (this.at(gx - 1, gy) === d - 1) return [gx - 1, gy];
    if (this.at(gx + 1, gy) === d - 1) return [gx + 1, gy];
    if (this.at(gx, gy - 1) === d - 1) return [gx, gy - 1];
    if (this.at(gx, gy + 1) === d - 1) return [gx, gy + 1];
    return null;
  }
}
