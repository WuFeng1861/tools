'use strict';

// ===================== 绘图小工具 =====================
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function polyPath(ctx, n, r, rot = 0) {
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const a = rot + (i * TAU) / n;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.closePath();
}
function starPath(ctx, n, r1, r2, rot = 0) {
  ctx.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const a = rot + (i * TAU) / (n * 2);
    const r = i % 2 ? r2 : r1;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.closePath();
}
function drawBar(ctx, x, y, w, ratio, color) {
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(x - w / 2 - 1, y - 1, w + 2, 5);
  ctx.fillStyle = color || (ratio > 0.5 ? COLORS.lime : ratio > 0.25 ? COLORS.yellow : COLORS.red);
  ctx.fillRect(x - w / 2, y, w * clamp(ratio, 0, 1), 3);
}

// 陷阱装置（聚变炸弹 / 脉冲地雷）：圆形机体，不使用方块底座。供图标、放置预览与战场共用
// o.fuseRatio：引爆进度 1 → 0；o.armed / o.armRatio：地雷是否已武装及布设进度
function paintTrap(ctx, type, o, t) {
  if (type === 'bomb') {
    const p = o.fuseRatio == null ? 1 : o.fuseRatio;
    const pulse = 1 + (1 - p) * 0.35 + Math.sin(t * (8 + (1 - p) * 30)) * 0.06;
    ctx.scale(pulse, pulse);
    ctx.drawImage(RENDERER.glow(COLORS.red), -22, -22, 44, 44);
    ctx.fillStyle = '#2a0a12'; ctx.beginPath(); ctx.arc(0, 1, 12, 0, TAU); ctx.fill();
    ctx.strokeStyle = COLORS.red; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = COLORS.red; ctx.beginPath(); ctx.arc(0, 1, 5 + (1 - p) * 3, 0, TAU); ctx.fill();
    ctx.fillStyle = '#ffe3ea'; ctx.beginPath(); ctx.arc(-4, -3, 2, 0, TAU); ctx.fill();
    ctx.strokeStyle = COLORS.amber; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(4, -10); ctx.quadraticCurveTo(9, -15, 7, -19); ctx.stroke();
    ctx.fillStyle = COLORS.white; ctx.beginPath(); ctx.arc(7, -19, 2 + Math.sin(t * 40), 0, TAU); ctx.fill();
  } else {
    const armed = o.armed == null ? true : o.armed;
    const prog = o.armRatio == null ? 1 : o.armRatio;
    const lit = '#ffd23f';
    ctx.drawImage(RENDERER.glow(armed ? lit : '#6b5a1a'), -18, -18, 36, 36);
    ctx.fillStyle = '#1c1a10'; ctx.beginPath(); ctx.arc(0, 1, 11, 0, TAU); ctx.fill();
    ctx.strokeStyle = armed ? lit : 'rgba(255,210,63,0.45)'; ctx.lineWidth = 1.5; ctx.stroke();
    if (!armed) {
      ctx.strokeStyle = COLORS.amber; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 1, 7.5, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(prog, 0, 1)); ctx.stroke();
    }
    ctx.strokeStyle = armed ? lit : 'rgba(255,210,63,0.4)'; ctx.lineWidth = 1.2;
    for (let i = 0; i < 4; i++) {
      const a = (i * TAU) / 4 + Math.PI / 4;
      ctx.beginPath(); ctx.moveTo(Math.cos(a) * 10, 1 + Math.sin(a) * 10); ctx.lineTo(Math.cos(a) * 14.5, 1 + Math.sin(a) * 14.5); ctx.stroke();
    }
    ctx.globalAlpha = armed ? 0.55 + 0.45 * Math.sin(t * 9) : 0.25 + 0.15 * Math.sin(t * 2);
    ctx.fillStyle = lit; ctx.beginPath(); ctx.arc(0, 1, armed ? 4.5 : 2.5, 0, TAU); ctx.fill();
    ctx.globalAlpha = 1;
  }
}

// 地面元素区域（图标 / 预览用）：以原点为中心的地块纹理
function paintFieldBody(ctx, type, o, t) {
  ctx.save();
  const r = 17;
  ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU);
  if (type === 'lava') {
    const g = ctx.createRadialGradient(0, 0, 2, 0, 0, r);
    g.addColorStop(0, '#ffd23f'); g.addColorStop(0.45, '#ff5a2a'); g.addColorStop(1, '#5a1408');
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = '#ff8c42'; ctx.lineWidth = 1.6; ctx.stroke();
    ctx.strokeStyle = 'rgba(255,210,63,0.85)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(-11, -3); ctx.quadraticCurveTo(-3, 2, 4, -4); ctx.lineTo(11, -2); ctx.stroke();
  } else if (type === 'mire') {
    ctx.fillStyle = '#0d3329'; ctx.fill();
    ctx.strokeStyle = '#3ddc97'; ctx.lineWidth = 1.6; ctx.stroke();
    ctx.fillStyle = 'rgba(61,220,151,0.45)';
    for (const [x, y, rr] of [[-6, -4, 4], [6, 3, 3.2], [-2, 8, 2.6], [7, -7, 2.2]]) { ctx.beginPath(); ctx.arc(x, y, rr, 0, TAU); ctx.fill(); }
  } else {
    ctx.fillStyle = '#162b10'; ctx.fill();
    ctx.strokeStyle = '#a4ff3e'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.strokeStyle = '#a4ff3e'; ctx.lineWidth = 1.4;
    for (let i = 0; i < 9; i++) {
      const a = (i * TAU) / 9 + 0.2;
      ctx.beginPath(); ctx.moveTo(Math.cos(a) * 3, Math.sin(a) * 3);
      ctx.quadraticCurveTo(Math.cos(a + 0.35) * 9, Math.sin(a + 0.35) * 9, Math.cos(a) * 14, Math.sin(a) * 14); ctx.stroke();
    }
    ctx.fillStyle = '#e8ffb0'; ctx.beginPath(); ctx.arc(0, 0, 3, 0, TAU); ctx.fill();
  }
  ctx.restore();
}

// 仅真正拥有范围力场的辅助/控制塔才绘制常驻光环（攻击塔不再铺满全屏造成巨量过度绘制）
const AURA_TOWER_TYPES = new Set(['cryo', 'emp', 'graviton', 'shield', 'repair']);
// 塔数达到该阈值后不再每帧叠加半透明光环填充图（范围圈始终烘焙在静态层）
const AURA_DENSE_COUNT = 25;

// 以原点为中心绘制一座建筑（用于图标 / 建造预览 / 首次离屏烘焙 2× 超采样精灵）
function drawTowerBody(ctx, type, o, now) {
  const d = TOWERS[type];
  const c = d.color;
  const t = now == null ? (o.anim || 0) : now + (o.anim || 0);
  const lvl = o.lvl || 1;
  ctx.save();
  if (d.trap) {
    paintTrap(ctx, type, o, t);
  } else if (d.field) {
    paintFieldBody(ctx, type, o, t);
  } else if (type === 'wall') {
    roundRect(ctx, -19, -19, 38, 38, 3);
    ctx.fillStyle = '#1a2335'; ctx.fill();
    ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.stroke();
    ctx.strokeStyle = 'rgba(255,179,71,0.28)'; ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(-17, -1); ctx.lineTo(1, -18);
    ctx.moveTo(-17, 15); ctx.lineTo(15, -17);
    ctx.moveTo(-4, 17); ctx.lineTo(17, -4);
    ctx.moveTo(11, 17); ctx.lineTo(17, 11);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(138,163,189,0.55)'; ctx.lineWidth = 1; roundRect(ctx, -10, -10, 20, 20, 2); ctx.stroke();
    ctx.fillStyle = c;
    for (const [sx, sy] of [[-15, -15], [15, -15], [-15, 15], [15, 15]]) { ctx.beginPath(); ctx.arc(sx, sy, 1.6, 0, TAU); ctx.fill(); }
  } else {
    roundRect(ctx, -16, -16, 32, 32, 5);
    ctx.fillStyle = '#0f1730'; ctx.fill();
    ctx.strokeStyle = c; ctx.lineWidth = 1.5; ctx.globalAlpha = 0.9; ctx.stroke(); ctx.globalAlpha = 1;
    ctx.fillStyle = c;
    for (const [sx, sy] of [[-12, -12], [12, -12], [-12, 12], [12, 12]]) {
      ctx.globalAlpha = 0.45 + 0.45 * Math.sin(t * 4 + sx * sy);
      ctx.fillRect(sx - 1.5, sy - 1.5, 3, 3);
    }
    ctx.globalAlpha = 1;
    for (let i = 0; i < lvl; i++) {
      ctx.fillStyle = i >= 3 ? COLORS.amber : COLORS.white; ctx.globalAlpha = 0.9;
      ctx.fillRect(-(lvl * 6 - 2) / 2 + i * 6, 11, 4, 2);
    }
    ctx.globalAlpha = 1;

    switch (type) {
      case 'pulse': {
        ctx.save(); ctx.rotate(o.angle || 0);
        ctx.fillStyle = '#1c2b4d'; ctx.beginPath(); ctx.arc(0, 0, 11, 0, TAU); ctx.fill();
        ctx.strokeStyle = c; ctx.lineWidth = 1.5; ctx.stroke();
        const rec = (o.recoil || 0) * 4;
        ctx.fillStyle = c; roundRect(ctx, 4 - rec, -3, 15, 6, 2); ctx.fill();
        ctx.fillStyle = '#0b1226'; ctx.fillRect(14 - rec, -1.5, 5, 3);
        ctx.restore();
        ctx.fillStyle = c; ctx.beginPath(); ctx.arc(0, 0, 4, 0, TAU); ctx.fill();
        break;
      }
      case 'tesla': {
        for (let i = 0; i < 3; i++) {
          ctx.strokeStyle = c; ctx.globalAlpha = 0.45 + i * 0.2; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.ellipse(0, 6 - i * 5, 12 - i * 3, 4, 0, 0, TAU); ctx.stroke();
        }
        ctx.globalAlpha = 1;
        ctx.fillStyle = COLORS.white; ctx.beginPath(); ctx.arc(0, -9, 3, 0, TAU); ctx.fill();
        ctx.drawImage(RENDERER.glow(c), -14, -22, 28, 28);
        break;
      }
      case 'laser': {
        ctx.save(); ctx.rotate(o.angle || 0);
        ctx.fillStyle = '#2a0f2a'; ctx.strokeStyle = c; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(14, 0); ctx.lineTo(0, -9); ctx.lineTo(-10, 0); ctx.lineTo(0, 9); ctx.closePath();
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = o.firing ? COLORS.white : c; ctx.beginPath(); ctx.arc(10, 0, 3, 0, TAU); ctx.fill();
        ctx.restore();
        break;
      }
      case 'missile': {
        ctx.save(); ctx.rotate(o.angle || 0);
        roundRect(ctx, -10, -11, 20, 22, 3);
        ctx.fillStyle = '#2a1f10'; ctx.fill(); ctx.strokeStyle = c; ctx.lineWidth = 1.5; ctx.stroke();
        for (const [x, y] of [[4, -5], [4, 5], [-4, -5], [-4, 5]]) {
          ctx.fillStyle = '#0b1226'; ctx.beginPath(); ctx.arc(x, y, 3.5, 0, TAU); ctx.fill();
          ctx.strokeStyle = c; ctx.lineWidth = 1; ctx.stroke();
        }
        ctx.restore();
        break;
      }
      case 'rift': {
        ctx.save(); ctx.rotate(o.angle || 0);
        ctx.fillStyle = '#14200f'; ctx.strokeStyle = c; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(16, 0); ctx.lineTo(6, -7); ctx.lineTo(-9, -5); ctx.lineTo(-12, 0); ctx.lineTo(-9, 5); ctx.lineTo(6, 7); ctx.closePath();
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = c; ctx.beginPath(); ctx.arc(9, 0, 3, 0, TAU); ctx.fill();
        ctx.restore();
        break;
      }
      case 'execute': {
        ctx.save(); ctx.rotate(o.angle || 0);
        const rec = (o.recoil || 0) * 5;
        ctx.fillStyle = '#1b2233'; ctx.strokeStyle = c; ctx.lineWidth = 1.5;
        roundRect(ctx, -9 - rec, -5, 24, 10, 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = c; ctx.fillRect(12 - rec, -4, 7, 2.5); ctx.fillRect(12 - rec, 1.5, 7, 2.5);
        ctx.fillStyle = '#0b1226'; ctx.beginPath(); ctx.arc(-2 - rec, 0, 4.5, 0, TAU); ctx.fill(); ctx.stroke();
        ctx.restore();
        break;
      }
      case 'cryo': {
        ctx.save(); ctx.rotate(t * 0.8);
        ctx.strokeStyle = c; ctx.lineWidth = 2; polyPath(ctx, 6, 12); ctx.stroke();
        ctx.globalAlpha = 0.7;
        for (let i = 0; i < 6; i++) { ctx.rotate(TAU / 6); ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -12); ctx.stroke(); }
        ctx.globalAlpha = 1;
        ctx.restore();
        ctx.fillStyle = COLORS.white; ctx.beginPath(); ctx.arc(0, 0, 3, 0, TAU); ctx.fill();
        break;
      }
      case 'emp': {
        const pulse = 1 + 0.08 * Math.sin(t * 5);
        ctx.strokeStyle = c; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(0, 0, 11 * pulse, 0, TAU); ctx.stroke();
        ctx.lineWidth = 1; ctx.globalAlpha = 0.6; ctx.beginPath(); ctx.arc(0, 0, 15 * pulse, 0, TAU); ctx.stroke(); ctx.globalAlpha = 1;
        ctx.fillStyle = COLORS.white; ctx.beginPath(); ctx.arc(0, 0, 3.5, 0, TAU); ctx.fill();
        ctx.strokeStyle = c; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(0, -4); ctx.lineTo(0, -14); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, -15, 2, 0, TAU); ctx.fillStyle = c; ctx.fill();
        break;
      }
      case 'graviton': {
        ctx.fillStyle = '#1a0f08'; ctx.beginPath(); ctx.arc(0, 0, 12, 0, TAU); ctx.fill();
        ctx.strokeStyle = c; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.fillStyle = '#000'; ctx.beginPath(); ctx.arc(0, 0, 5, 0, TAU); ctx.fill();
        for (let i = 0; i < 3; i++) {
          const a = t * 2.5 + (i * TAU) / 3;
          const r = 9 + 3 * Math.sin(t * 3 + i);
          ctx.fillStyle = c; ctx.beginPath(); ctx.arc(Math.cos(a) * r, Math.sin(a) * r, 2.2, 0, TAU); ctx.fill();
        }
        break;
      }
      case 'shield': {
        const ratio = o.poolMax ? clamp((o.pool || 0) / o.poolMax, 0, 1) : 1;
        ctx.strokeStyle = c; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(0, 3, 12, Math.PI, 0); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-12, 3); ctx.lineTo(12, 3); ctx.stroke();
        ctx.strokeStyle = COLORS.white; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(0, 3, 12, Math.PI, Math.PI + Math.PI * ratio); ctx.stroke();
        ctx.drawImage(RENDERER.glow(c), -13, -13, 26, 26);
        break;
      }
      case 'repair': {
        ctx.save(); ctx.rotate(-t * 0.8);
        ctx.setLineDash([4, 4]); ctx.strokeStyle = c; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(0, 0, 13, 0, TAU); ctx.stroke();
        ctx.setLineDash([]); ctx.restore();
        ctx.fillStyle = c; ctx.fillRect(-2.5, -8, 5, 16); ctx.fillRect(-8, -2.5, 16, 5);
        break;
      }
      default: break;
    }
  }
  if (o.flash > 0) {
    ctx.globalAlpha = o.flash * 0.8; ctx.fillStyle = '#fff';
    if (type === 'wall') { roundRect(ctx, -19, -19, 38, 38, 3); ctx.fill(); }
    else { roundRect(ctx, -16, -16, 32, 32, 5); ctx.fill(); }
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

// 绘制敌人矢量原型（用于首次离屏烘焙 2× 超采样精灵，战斗帧不再重复跑多边形/腿/刺描边）
function paintEnemyVector(ctx, type, def, r, now, phase, flashWhite) {
  const c = flashWhite ? '#ffffff' : def.color;
  ctx.lineWidth = 2; ctx.strokeStyle = c;
  switch (type) {
    case 'crawler': {
      ctx.fillStyle = flashWhite ? '#ffffff' : '#2a0d1a';
      polyPath(ctx, 6, r, Math.PI / 6); ctx.fill();
      if (!flashWhite) {
        ctx.stroke();
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let i = -1; i <= 1; i++) {
          const w = Math.sin(phase + i * 1.5) * 2.5;
          ctx.moveTo(i * 5, -r + 2); ctx.lineTo(i * 5 + w, -r - 5);
          ctx.moveTo(i * 5, r - 2); ctx.lineTo(i * 5 - w, r + 5);
        }
        ctx.stroke();
        ctx.fillStyle = '#ffd1dc'; ctx.beginPath(); ctx.arc(r * 0.5, 0, 2.5, 0, TAU); ctx.fill();
      }
      break;
    }
    case 'runner': {
      ctx.fillStyle = flashWhite ? '#ffffff' : '#2b1608';
      ctx.beginPath(); ctx.moveTo(r + 5, 0); ctx.lineTo(-r, -r * 0.75); ctx.lineTo(-r * 0.4, 0); ctx.lineTo(-r, r * 0.75); ctx.closePath();
      ctx.fill();
      if (!flashWhite) {
        ctx.stroke();
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(r * 0.2, 0, 1.8, 0, TAU); ctx.fill();
      }
      break;
    }
    case 'tank': {
      ctx.fillStyle = flashWhite ? '#ffffff' : '#2b0f22';
      ctx.fillRect(-r, -r, r * 2, r * 2);
      if (!flashWhite) {
        ctx.lineWidth = 3; ctx.strokeRect(-r, -r, r * 2, r * 2);
        ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(255,255,255,0.3)';
        ctx.strokeRect(-r + 5, -r + 5, r * 2 - 10, r * 2 - 10);
        ctx.fillStyle = shade(c, 0.25); ctx.fillRect(r - 6, -r + 2, 5, r * 2 - 4);
        ctx.fillStyle = '#ffd1dc'; ctx.beginPath(); ctx.arc(r * 0.3, 0, 2.5, 0, TAU); ctx.fill();
      }
      break;
    }
    case 'flyer': {
      ctx.fillStyle = flashWhite ? '#ffffff' : '#1d0a2e';
      ctx.beginPath(); ctx.moveTo(r + 3, 0); ctx.lineTo(0, -r); ctx.lineTo(-r, 0); ctx.lineTo(0, r); ctx.closePath();
      ctx.fill();
      if (!flashWhite) {
        ctx.stroke();
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(-3, 0, r + 6, -1.2, -0.35); ctx.stroke();
        ctx.beginPath(); ctx.arc(-3, 0, r + 6, 0.35, 1.2); ctx.stroke();
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(2, 0, 1.8, 0, TAU); ctx.fill();
      }
      break;
    }
    case 'bomber': {
      ctx.fillStyle = flashWhite ? '#ffffff' : '#2b2208';
      ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
      if (!flashWhite) {
        ctx.stroke();
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let i = 0; i < 8; i++) { const a = (i * TAU) / 8; ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r); ctx.lineTo(Math.cos(a) * (r + 4), Math.sin(a) * (r + 4)); }
        ctx.stroke();
      }
      break;
    }
    case 'healer': {
      ctx.fillStyle = flashWhite ? '#ffffff' : '#2a0a26';
      ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
      if (!flashWhite) ctx.stroke();
      break;
    }
    case 'hunter': {
      ctx.fillStyle = flashWhite ? '#ffffff' : '#2a0808';
      ctx.beginPath(); ctx.moveTo(r + 6, 0); ctx.lineTo(-r, -r * 0.85); ctx.lineTo(-r * 0.3, 0); ctx.lineTo(-r, r * 0.85); ctx.closePath();
      ctx.fill();
      if (!flashWhite) {
        ctx.stroke();
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(r * 0.35, 0, 2, 0, TAU); ctx.fill();
      }
      break;
    }
    case 'ravager': {
      ctx.fillStyle = flashWhite ? '#ffffff' : '#2a0a0a';
      starPath(ctx, 4, r + 4, r * 0.5, Math.PI / 4); ctx.fill();
      if (!flashWhite) {
        ctx.stroke();
        ctx.fillStyle = c; ctx.beginPath(); ctx.arc(0, 0, 3, 0, TAU); ctx.fill();
      }
      break;
    }
    case 'demolisher': {
      // 攻城爆破兽：橙红八角爆破壳 + 危险三角标
      ctx.fillStyle = flashWhite ? '#ffffff' : '#2e1105';
      starPath(ctx, 8, r + 4, r * 0.78, Math.PI / 8); ctx.fill();
      if (!flashWhite) {
        ctx.lineWidth = 2.2; ctx.stroke();
        ctx.fillStyle = '#ffb347';
        ctx.beginPath(); ctx.moveTo(0, -6.5); ctx.lineTo(6.5, 5.5); ctx.lineTo(-6.5, 5.5); ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#2e1105'; ctx.fillRect(-1, -2.5, 2, 4.5); ctx.fillRect(-1, 2.8, 2, 1.8);
      }
      break;
    }
    case 'boss': {
      ctx.fillStyle = flashWhite ? '#ffffff' : '#2a0714';
      polyPath(ctx, 6, r, Math.PI / 6); ctx.fill();
      if (!flashWhite) {
        ctx.lineWidth = 4; ctx.stroke();
        ctx.fillStyle = shade(c, 0.3);
        for (let i = 0; i < 6; i++) { const a = Math.PI / 6 + (i * TAU) / 6; ctx.beginPath(); ctx.arc(Math.cos(a) * (r - 2), Math.sin(a) * (r - 2), 3, 0, TAU); ctx.fill(); }
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(r * 0.35, 0, 4, 0, TAU); ctx.fill();
      }
      break;
    }
    default: break;
  }
}

// ===================== 渲染器 =====================
const RENDERER = { glow: () => null, aura: () => null };

class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: true });
    // 常驻静态背景画布：只在地形/建筑底座/范围圈变动或窗口缩放时重绘，浏览器直接以独立 GPU 图层合成
    this.bgCanvas = document.getElementById('bg');
    this.bgCtx = this.bgCanvas ? this.bgCanvas.getContext('2d', { alpha: false }) : null;
    this.enemyEliteSprites = {};
    // 矩阵去重：连续调用 setTransform 传入完全相同的 6 个参数是空操作，直接跳过以减轻 GPU 命令流；
    // 任何 restore / translate / transform / rotate / scale 之后失效缓存，保证行为 100% 等价。
    {
      const ctx = this.ctx;
      const rawSetT = ctx.setTransform.bind(ctx);
      let t0 = 0, t1 = 0, t2 = 0, t3 = 0, t4 = 0, t5 = 0, valid = false;
      ctx.setTransform = (a, b, c, d, e, f) => {
        if (valid && t0 === a && t1 === b && t2 === c && t3 === d && t4 === e && t5 === f) return;
        t0 = a; t1 = b; t2 = c; t3 = d; t4 = e; t5 = f; valid = true;
        rawSetT(a, b, c, d, e, f);
      };
      for (const m of ['restore', 'translate', 'transform', 'rotate', 'scale', 'resetTransform']) {
        const fn = ctx[m].bind(ctx);
        ctx[m] = (...args) => { valid = false; return fn(...args); };
      }
    }
    this.static = document.createElement('canvas');
    this.glows = {};
    this.auras = {};
    this.rings = {};
    this.streaks = {};
    this.lines = {};
    this.discs = {};
    this.shapes = {};
    this._atlas = null; this._atlasCtx = null;
    this._atlasX = 2; this._atlasY = 2; this._atlasShelfH = 0; this._atlasFull = false;
    this._affixBars = {}; this._sparkBuckets = []; this._sparkUsed = [];
    this._auraSig = 0;
    this._sortBuf = [];
    this.wallSprite = null;
    this.whiteWallFlash = null;
    this.whiteTowerFlash = null;
    this.towerBases = {};
    this.towerRotors = {};
    this.enemySprites = {};
    this.enemyFlash = {};
    this.affixSprites = {};
    RENDERER.glow = color => this.glow(color);
    RENDERER.aura = color => this.aura(color);
  }

  _makeSprite(w, h, drawFn) {
    const cv = document.createElement('canvas');
    cv.width = w * 2; cv.height = h * 2;
    const c = cv.getContext('2d');
    c.scale(2, 2);
    c.translate(w / 2, h / 2);
    drawFn(c);
    this._atlasify(cv);
    return cv;
  }

  // 把所有预烘焙精灵合并到同一张纹理图集：不同离屏 canvas 是不同 GPU 纹理，
  // 会打断 Skia 批处理导致每个 drawImage 独立切换纹理与提交 draw call。
  _atlasify(cv) {
    if (cv._inAtlas !== undefined) return;
    if (this._atlasFull) { cv._inAtlas = false; return; }
    if (!this._atlas) {
      this._atlas = document.createElement('canvas');
      this._atlas.width = 4096; this._atlas.height = 2048;
      this._atlasCtx = this._atlas.getContext('2d', { alpha: true });
    }
    const w = cv.width, h = cv.height;
    let px = this._atlasX, py = this._atlasY, sh = this._atlasShelfH;
    if (px + w + 2 > 4096) { px = 2; py += sh + 2; sh = 0; }
    if (py + h + 2 > 2048) { this._atlasFull = true; cv._inAtlas = false; return; }
    this._atlasCtx.drawImage(cv, px, py);
    this._atlasX = px + w + 2; this._atlasY = py; this._atlasShelfH = Math.max(sh, h);
    cv._ax = px; cv._ay = py; cv._inAtlas = true;
    cv._gen = (this._atlasGen = (this._atlasGen || 0) + 1);
    this._atlasDirty = true;
  }

  // 优先从图集取样绘制（同纹理连续调用可被 GPU 批处理合并），未入图集则回退原画布
  _blit(s, x, y, w, h) {
    const ctx = this.ctx;
    // 优先用 ImageBitmap 快照（纯静态 GPU 纹理，不触发 <canvas> 源的 RasterCHROMIUM 重光栅）；
    // 尚未进快照的新精灵回退画原精灵小画布，避免采到图集未上传区域
    if (s._inAtlas && this._atlasBmp && s._gen <= this._atlasBmpGen) {
      ctx.drawImage(this._atlasBmp, s._ax, s._ay, s.width, s.height, x, y, w, h);
    } else ctx.drawImage(s, x, y, w, h);
  }

  // 将图集 / 静态背景 <canvas> 转成不可变 ImageBitmap（GPU 纹理快照），消除跨画布绘制开销
  _refreshBitmaps(forceStatic) {
    if (forceStatic && !this._staticBmpPending) {
      this._staticBmpPending = true;
      createImageBitmap(this.static).then(bmp => {
        if (this._staticBmp) this._staticBmp.close();
        this._staticBmp = bmp; this._staticBmpPending = false;
      }).catch(() => { this._staticBmpPending = false; });
    }
    if (this._atlasDirty && !this._atlasBmpPending) {
      const now = performance.now();
      if (now - (this._atlasBmpT || 0) < 150) return;
      this._atlasBmpT = now; this._atlasDirty = false; this._atlasBmpPending = true;
      const gen = this._atlasGen;
      createImageBitmap(this._atlas).then(bmp => {
        if (this._atlasBmp) this._atlasBmp.close();
        this._atlasBmp = bmp; this._atlasBmpGen = gen; this._atlasBmpPending = false;
      }).catch(() => { this._atlasBmpPending = false; });
    }
  }

  getWallSprite() {
    if (!this.wallSprite) {
      this.wallSprite = this._makeSprite(TILE, TILE, c => {
        c.scale(TILE / 40, TILE / 40);
        drawTowerBody(c, 'wall', { anim: 0 }, 0);
      });
    }
    return this.wallSprite;
  }

  getWhiteWallFlash() {
    if (!this.whiteWallFlash) {
      this.whiteWallFlash = this._makeSprite(TILE, TILE, c => {
        const h = 19 * (TILE / 40);
        roundRect(c, -h, -h, h * 2, h * 2, 3); c.fillStyle = '#fff'; c.fill();
      });
    }
    return this.whiteWallFlash;
  }

  getWhiteTowerFlash() {
    if (!this.whiteTowerFlash) {
      this.whiteTowerFlash = this._makeSprite(48, 48, c => {
        roundRect(c, -16, -16, 32, 32, 5); c.fillStyle = '#fff'; c.fill();
      });
    }
    return this.whiteTowerFlash;
  }

  getTowerBase(type, lvl) {
    const key = type + lvl;
    let sp = this.towerBases[key];
    if (!sp) {
      const d = TOWERS[type], cCol = d.color;
      sp = this._makeSprite(48, 48, c => {
        roundRect(c, -16, -16, 32, 32, 5);
        c.fillStyle = '#0f1730'; c.fill();
        c.strokeStyle = cCol; c.lineWidth = 1.5; c.globalAlpha = 0.9; c.stroke(); c.globalAlpha = 1;
        c.fillStyle = cCol; c.globalAlpha = 0.7;
        for (const [sx, sy] of [[-12, -12], [12, -12], [-12, 12], [12, 12]]) c.fillRect(sx - 1.5, sy - 1.5, 3, 3);
        c.globalAlpha = 0.9;
        for (let i = 0; i < lvl; i++) {
          c.fillStyle = i >= 3 ? COLORS.amber : COLORS.white;
          c.fillRect(-(lvl * 6 - 2) / 2 + i * 6, 11, 4, 2);
        }
        c.globalAlpha = 1;
        if (type === 'tesla') {
          for (let i = 0; i < 3; i++) {
            c.strokeStyle = cCol; c.globalAlpha = 0.45 + i * 0.2; c.lineWidth = 2;
            c.beginPath(); c.ellipse(0, 6 - i * 5, 12 - i * 3, 4, 0, 0, TAU); c.stroke();
          }
          c.globalAlpha = 1;
          c.fillStyle = COLORS.white; c.beginPath(); c.arc(0, -9, 3, 0, TAU); c.fill();
        } else if (type === 'emp') {
          c.strokeStyle = cCol; c.lineWidth = 1.5;
          c.beginPath(); c.moveTo(0, -4); c.lineTo(0, -14); c.stroke();
          c.beginPath(); c.arc(0, -15, 2, 0, TAU); c.fillStyle = cCol; c.fill();
          c.fillStyle = COLORS.white; c.beginPath(); c.arc(0, 0, 3.5, 0, TAU); c.fill();
        } else if (type === 'shield') {
          c.strokeStyle = cCol; c.lineWidth = 2;
          c.beginPath(); c.arc(0, 3, 12, Math.PI, 0); c.stroke();
          c.beginPath(); c.moveTo(-12, 3); c.lineTo(12, 3); c.stroke();
        } else if (type === 'graviton') {
          c.fillStyle = '#1a0f08'; c.beginPath(); c.arc(0, 0, 12, 0, TAU); c.fill();
          c.strokeStyle = cCol; c.lineWidth = 1.5; c.stroke();
          c.fillStyle = '#000'; c.beginPath(); c.arc(0, 0, 5, 0, TAU); c.fill();
        }
      });
      this.towerBases[key] = sp;
    }
    return sp;
  }

  getTowerRotor(type) {
    let sp = this.towerRotors[type];
    if (!sp) {
      const cCol = TOWERS[type].color;
      sp = this._makeSprite(48, 48, c => {
        if (type === 'pulse') {
          c.fillStyle = '#1c2b4d'; c.beginPath(); c.arc(0, 0, 11, 0, TAU); c.fill();
          c.strokeStyle = cCol; c.lineWidth = 1.5; c.stroke();
          c.fillStyle = cCol; roundRect(c, 4, -3, 15, 6, 2); c.fill();
          c.fillStyle = '#0b1226'; c.fillRect(14, -1.5, 5, 3);
          c.fillStyle = cCol; c.beginPath(); c.arc(0, 0, 4, 0, TAU); c.fill();
        } else if (type === 'laser') {
          c.fillStyle = '#2a0f2a'; c.strokeStyle = cCol; c.lineWidth = 1.5;
          c.beginPath(); c.moveTo(14, 0); c.lineTo(0, -9); c.lineTo(-10, 0); c.lineTo(0, 9); c.closePath();
          c.fill(); c.stroke();
          c.fillStyle = cCol; c.beginPath(); c.arc(10, 0, 3, 0, TAU); c.fill();
        } else if (type === 'missile') {
          roundRect(c, -10, -11, 20, 22, 3);
          c.fillStyle = '#2a1f10'; c.fill(); c.strokeStyle = cCol; c.lineWidth = 1.5; c.stroke();
          for (const [x, y] of [[4, -5], [4, 5], [-4, -5], [-4, 5]]) {
            c.fillStyle = '#0b1226'; c.beginPath(); c.arc(x, y, 3.5, 0, TAU); c.fill();
            c.strokeStyle = cCol; c.lineWidth = 1; c.stroke();
          }
        } else if (type === 'cryo') {
          c.strokeStyle = cCol; c.lineWidth = 2; polyPath(c, 6, 12); c.stroke();
          c.globalAlpha = 0.7;
          c.beginPath();
          for (let i = 0; i < 6; i++) { const a = (i * TAU) / 6; c.moveTo(0, 0); c.lineTo(Math.cos(a) * 12, Math.sin(a) * 12); }
          c.stroke(); c.globalAlpha = 1;
          c.fillStyle = COLORS.white; c.beginPath(); c.arc(0, 0, 3, 0, TAU); c.fill();
        } else if (type === 'repair') {
          c.setLineDash([4, 4]); c.strokeStyle = cCol; c.lineWidth = 1.5;
          c.beginPath(); c.arc(0, 0, 13, 0, TAU); c.stroke();
          c.setLineDash([]);
          c.fillStyle = cCol; c.fillRect(-2.5, -8, 5, 16); c.fillRect(-8, -2.5, 16, 5);
        } else if (type === 'rift') {
          c.fillStyle = '#14200f'; c.strokeStyle = cCol; c.lineWidth = 1.5;
          c.beginPath(); c.moveTo(16, 0); c.lineTo(6, -7); c.lineTo(-9, -5); c.lineTo(-12, 0); c.lineTo(-9, 5); c.lineTo(6, 7); c.closePath();
          c.fill(); c.stroke();
          c.fillStyle = cCol; c.beginPath(); c.arc(9, 0, 3, 0, TAU); c.fill();
        } else if (type === 'execute') {
          c.fillStyle = '#1b2233'; c.strokeStyle = cCol; c.lineWidth = 1.5;
          roundRect(c, -9, -5, 24, 10, 2); c.fill(); c.stroke();
          c.fillStyle = cCol; c.fillRect(12, -4, 7, 2.5); c.fillRect(12, 1.5, 7, 2.5);
          c.fillStyle = '#0b1226'; c.beginPath(); c.arc(-2, 0, 4.5, 0, TAU); c.fill(); c.stroke();
        }
      });
      this.towerRotors[type] = sp;
    }
    return sp;
  }

  getEnemySprite(type, flashWhite = false, eliteMode = false) {
    if (eliteMode && !flashWhite) {
      let es = this.enemyEliteSprites[type];
      if (!es) {
        const def = ENEMIES[type], r = def.r, sm = ELITE.sizeMul;
        const dim = Math.ceil((r + 18) * 2), glowR = (r + 18) / sm;
        es = this._makeSprite(dim, dim, c => {
          const gr = c.createRadialGradient(0, 0, 0, 0, 0, glowR);
          gr.addColorStop(0, ELITE.color); gr.addColorStop(0.35, withAlpha(ELITE.color, 0.45)); gr.addColorStop(1, withAlpha(ELITE.color, 0));
          c.fillStyle = gr; c.fillRect(-glowR, -glowR, glowR * 2, glowR * 2);
          paintEnemyVector(c, type, def, r, 0, 0, false);
        });
        this.enemyEliteSprites[type] = es;
      }
      return es;
    }
    const map = flashWhite ? this.enemyFlash : this.enemySprites;
    let sp = map[type];
    if (!sp) {
      const def = ENEMIES[type], r = def.r;
      const pad = type === 'boss' ? 10 : 10;
      const dim = Math.ceil((r + pad) * 2);
      sp = this._makeSprite(dim, dim, c => paintEnemyVector(c, type, def, r, 0, 0, flashWhite));
      map[type] = sp;
    }
    return sp;
  }

  glow(color) {
    let g = this.glows[color];
    if (!g) {
      g = document.createElement('canvas');
      g.width = g.height = 64;
      const c = g.getContext('2d');
      const gr = c.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, color);
      gr.addColorStop(0.35, withAlpha(color, 0.45));
      gr.addColorStop(1, withAlpha(color, 0));
      c.fillStyle = gr;
      c.fillRect(0, 0, 64, 64);
      this._atlasify(g);
      this.glows[color] = g;
    }
    return g;
  }

  // 预烘焙径向光环贴图，替代每帧数十次 createRadialGradient 分配与过度绘制
  aura(color) {
    let a = this.auras[color];
    if (!a) {
      a = document.createElement('canvas');
      a.width = a.height = 128;
      const c = a.getContext('2d');
      const gr = c.createRadialGradient(64, 64, 0, 64, 64, 64);
      gr.addColorStop(0, withAlpha(color, 0.14));
      gr.addColorStop(0.6, withAlpha(color, 0.06));
      gr.addColorStop(0.95, withAlpha(color, 0.03));
      gr.addColorStop(1, withAlpha(color, 0));
      c.fillStyle = gr;
      c.fillRect(0, 0, 128, 128);
      this._atlasify(a);
      this.auras[color] = a;
    }
    return a;
  }

  drawGlow(x, y, size, color, alpha = 1) {
    const ctx = this.ctx;
    const prev = ctx.globalAlpha;
    ctx.globalAlpha = alpha;
    this._blit(this.glow(color), x - size / 2, y - size / 2, size, size);
    ctx.globalAlpha = prev;
  }

  // 纯色圆盘贴图（粒子 / 小圆点用，取代每帧 arc+fill）
  disc(color) {
    let d = this.discs[color];
    if (!d) {
      d = document.createElement('canvas');
      d.width = d.height = 32;
      const c = d.getContext('2d');
      c.fillStyle = color;
      c.beginPath(); c.arc(16, 16, 15, 0, TAU); c.fill();
      this._atlasify(d);
      this.discs[color] = d;
    }
    return d;
  }

  // ---------- 预烘焙描边贴图 ----------
  // 核显上 GPU 画布的每次 stroke 走 CPU 光栅化掩码再上传（单次约 0.1ms，与线长无关、与包围盒面积相关），
  // 数十个圆环/光束每帧重画会占掉约 20ms；贴图 drawImage 仅约 5µs，故按参数缓存贴图替代实时描边
  ringSprite(color, r, lw, dash) {
    const key = color + '|' + Math.round(r * 2) + '|' + Math.round(lw * 10) + '|' + (dash ? dash.join(',') : '');
    let s = this.rings[key];
    if (!s) {
      if (Object.keys(this.rings).length > 160) this.rings = {};
      const R = r + lw / 2 + 2, S = 2;
      s = document.createElement('canvas');
      s.width = s.height = Math.ceil(R * 2 * S);
      const c = s.getContext('2d');
      c.scale(S, S); c.translate(R, R);
      c.strokeStyle = color; c.lineWidth = lw;
      if (dash) c.setLineDash(dash);
      c.beginPath(); c.arc(0, 0, r, 0, TAU); c.stroke();
      this._atlasify(s);
      this.rings[key] = s;
    }
    return s;
  }

  // 在逻辑坐标 (x, y) 处绘制圆环贴图；k/ox/oy 为当前帧的画布变换
  drawRing(k, ox, oy, x, y, color, r, lw, alpha, rot = 0, dash = null, scale = 1) {
    const ctx = this.ctx;
    const s = this.ringSprite(color, r, lw, dash), half = (s.width / 4) * scale;
    ctx.globalAlpha = alpha;
    // 无 dash 的实心圆环旋转对称，忽略 rot；非旋转环直接在基础变换下按世界坐标画（setTransform 会被去重合并）
    if (rot && dash) {
      const ca = Math.cos(rot), sa = Math.sin(rot);
      ctx.setTransform(k * ca, k * sa, -k * sa, k * ca, ox + k * x, oy + k * y);
      this._blit(s, -half, -half, half * 2, half * 2);
    } else {
      ctx.setTransform(k, 0, 0, k, ox, oy);
      this._blit(s, x - half, y - half, half * 2, half * 2);
    }
  }

  streakSprite(color, w) {
    const key = color + '|' + w;
    let s = this.streaks[key];
    if (!s) {
      const S = 2, L = 64, cap = Math.ceil(w * 1.1 + 2), H = cap * 2;
      s = document.createElement('canvas');
      s.width = L * S; s.height = H * S;
      const c = s.getContext('2d');
      c.scale(S, S); c.lineCap = 'round';
      c.strokeStyle = color; c.globalAlpha = 0.45; c.lineWidth = w * 2.2;
      c.beginPath(); c.moveTo(cap, H / 2); c.lineTo(L - cap, H / 2); c.stroke();
      c.globalAlpha = 1; c.strokeStyle = '#fff'; c.lineWidth = Math.min(2.2, w);
      c.beginPath(); c.moveTo(cap, H / 2); c.lineTo(L - cap, H / 2); c.stroke();
      s._cap = cap;
      this._atlasify(s);
      this.streaks[key] = s;
    }
    return s;
  }

  // 从 (x1, y1) 到 (x2, y2) 的发光光束：彩色外晕 + 白色内核合并为一张贴图
  drawStreak(k, ox, oy, x1, y1, x2, y2, color, w, alpha) {
    const ctx = this.ctx;
    const s = this.streakSprite(color, w), sw = s.width / 2, sh = s.height / 2, cap = s._cap;
    const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
    if (L < 0.01) return;
    const ca = Math.cos(a), sa = Math.sin(a), total = L + cap * 2;
    ctx.setTransform(k * ca, k * sa, -k * sa, k * ca, ox + k * (x1 + x2) / 2, oy + k * (y1 + y2) / 2);
    ctx.globalAlpha = alpha;
    this._blit(s, -total / 2, -sh / 2, total, sh);
  }

  // 半径缩放用单位圆环贴图（半径为 64，宽度 lw），用于扩散波纹等动态半径的圆环
  drawRingUnit(k, ox, oy, x, y, color, lw, rad, alpha) {
    const ctx = this.ctx, baseR = 64;
    const s = this.ringSprite(color, baseR, lw, null);
    const half = (s.width / 4) * (rad / baseR);
    ctx.setTransform(k, 0, 0, k, ox, oy);
    ctx.globalAlpha = alpha;
    this._blit(s, x - half, y - half, half * 2, half * 2);
  }

  // 普通细线贴图（无白芯，用于治疗连线 / 追击线 / 自瞄线），可带虚线
  lineSprite(color, w, dash) {
    const key = color + '|' + w + '|' + (dash ? dash.join(',') : '');
    let s = this.lines[key];
    if (!s) {
      const S = 2, L = 64, H = Math.ceil(w) + 2;
      s = document.createElement('canvas');
      s.width = L * S; s.height = H * S;
      const c = s.getContext('2d');
      c.scale(S, S);
      c.strokeStyle = color; c.lineWidth = w; c.lineCap = 'butt';
      if (dash) c.setLineDash(dash);
      c.beginPath(); c.moveTo(0, H / 2); c.lineTo(L, H / 2); c.stroke();
      this._atlasify(s);
      this.lines[key] = s;
    }
    return s;
  }

  drawLine(k, ox, oy, x1, y1, x2, y2, color, w, alpha = 1, dash = null) {
    const ctx = this.ctx;
    const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy);
    if (L < 0.5) return;
    const s = this.lineSprite(color, w, dash), sh = s.height / 2;
    const a = Math.atan2(dy, dx), ca = Math.cos(a), sa = Math.sin(a);
    ctx.setTransform(k * ca, k * sa, -k * sa, k * ca, ox + k * (x1 + x2) / 2, oy + k * (y1 + y2) / 2);
    ctx.globalAlpha = alpha;
    this._blit(s, -L / 2, -sh / 2, L, sh);
  }

  // 精英词条徽记（圆角框 + 免疫字样）预烘焙贴图
  affixSprite(name) {
    let s = this.affixSprites[name];
    if (!s) {
      const ax = ELITE_AFFIXES[name];
      s = this._makeSprite(16, 16, c => {
        roundRect(c, -8, -8, 16, 16, 3);
        c.fillStyle = 'rgba(6,8,18,0.88)'; c.fill();
        c.strokeStyle = ax.color; c.lineWidth = 1.2; c.stroke();
        c.fillStyle = ax.color;
        c.font = 'bold 11px "Microsoft YaHei", "Segoe UI", sans-serif';
        c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText(ax.glyph, 0, 0.5);
      });
      this.affixSprites[name] = s;
    }
    return s;
  }

  // 多词条徽记横向组合贴图：词条组合种类很少（最多 3 选 2/3），烘焙成一张后每个精英只画 1 次 drawImage
  affixBarSprite(affixes, wBar) {
    const key = affixes.join(',');
    let s = this._affixBars[key];
    if (!s) {
      const list = affixes.slice(), bw = 16, bg = 2;
      s = this._makeSprite(wBar, 16, c => {
        const x0 = -wBar / 2;
        for (let j = 0; j < list.length; j++) c.drawImage(this.affixSprite(list[j]), x0 + j * (bw + bg), -8, bw, bw);
      });
      this._affixBars[key] = s;
    }
    return s;
  }

  // 眩晕闪电（单侧）贴图
  boltSprite() {
    return this.shapeSprite('bolt', 12, 10, c => {
      c.strokeStyle = COLORS.yellow; c.lineWidth = 1.5;
      c.beginPath();
      c.moveTo(-4, 0); c.lineTo(0, -3); c.lineTo(-1, 1); c.lineTo(4, -3);
      c.stroke();
    });
  }

  projectileSprite(color) {
    return this.shapeSprite('proj-' + color, 20, 12, c => {
      c.lineCap = 'round';
      c.strokeStyle = color; c.lineWidth = 3;
      c.beginPath(); c.moveTo(-7, 0); c.lineTo(4, 0); c.stroke();
      c.strokeStyle = '#fff'; c.lineWidth = 1.2;
      c.beginPath(); c.moveTo(-3, 0); c.lineTo(4, 0); c.stroke();
    });
  }

  missileSprite() {
    return this.shapeSprite('projMissile', 22, 12, c => {
      c.fillStyle = '#e9eef7';
      c.beginPath(); c.moveTo(9, 0); c.lineTo(-5, -4); c.lineTo(-5, 4); c.closePath(); c.fill();
      c.fillStyle = COLORS.amber; c.beginPath(); c.arc(-6, 0, 2.5, 0, TAU); c.fill();
    });
  }

  // 陷阱机体（聚变炸弹 / 地雷武装态 / 地雷未武装态）
  trapBodySprite(type) {
    return this.shapeSprite('trap-' + type, 56, 56, c => {
      if (type === 'bomb') {
        c.fillStyle = '#2a0a12'; c.beginPath(); c.arc(0, 1, 12, 0, TAU); c.fill();
        c.strokeStyle = COLORS.red; c.lineWidth = 2; c.stroke();
        c.fillStyle = '#ffe3ea'; c.beginPath(); c.arc(-4, -3, 2, 0, TAU); c.fill();
        c.strokeStyle = COLORS.amber; c.lineWidth = 1.5;
        c.beginPath(); c.moveTo(4, -10); c.quadraticCurveTo(9, -15, 7, -19); c.stroke();
        c.fillStyle = '#ffd23f'; c.beginPath(); c.arc(7, -19, 2, 0, TAU); c.fill();
      } else if (type === 'mineOn') {
        c.fillStyle = '#1c1a10'; c.beginPath(); c.arc(0, 1, 11, 0, TAU); c.fill();
        c.strokeStyle = '#ffd23f'; c.lineWidth = 1.5; c.stroke();
        c.strokeStyle = '#ffd23f'; c.lineWidth = 1.2;
        for (let i = 0; i < 4; i++) {
          const a = (i * TAU) / 4 + Math.PI / 4;
          c.beginPath(); c.moveTo(Math.cos(a) * 10, 1 + Math.sin(a) * 10); c.lineTo(Math.cos(a) * 14.5, 1 + Math.sin(a) * 14.5); c.stroke();
        }
      } else {
        c.fillStyle = '#1c1a10'; c.beginPath(); c.arc(0, 1, 11, 0, TAU); c.fill();
        c.strokeStyle = 'rgba(255,210,63,0.45)'; c.lineWidth = 1.5; c.stroke();
        c.strokeStyle = 'rgba(255,210,63,0.4)'; c.lineWidth = 1.2;
        for (let i = 0; i < 4; i++) {
          const a = (i * TAU) / 4 + Math.PI / 4;
          c.beginPath(); c.moveTo(Math.cos(a) * 10, 1 + Math.sin(a) * 10); c.lineTo(Math.cos(a) * 14.5, 1 + Math.sin(a) * 14.5); c.stroke();
        }
      }
    });
  }

  // 按键缓存的通用精灵（中心对齐，2× 分辨率）
  shapeSprite(key, w, h, drawFn) {
    let s = this.shapes[key];
    if (!s) { s = this._makeSprite(w, h, drawFn); this.shapes[key] = s; }
    return s;
  }

  drawShape(k, ox, oy, x, y, s, rot = 0, alpha = 1, scale = 1) {
    const ctx = this.ctx, w = (s.width / 4) * scale, h = (s.height / 4) * scale;
    const ca = Math.cos(rot), sa = Math.sin(rot);
    ctx.setTransform(k * ca, k * sa, -k * sa, k * ca, ox + k * x, oy + k * y);
    ctx.globalAlpha = alpha;
    this._blit(s, -w, -h, w * 2, h * 2);
  }

  // ---------- 静态层：背景 / 网格 / 废墟 / 边框 ----------
  rebuildStatic(game) {
    const k = (game.dpr || 1) * (game.viewScale || 1);
    const s = this.static;
    s.width = this.canvas.width; s.height = this.canvas.height;
    const c = s.getContext('2d');
    c.setTransform(k, 0, 0, k, 0, 0);
    const bg = c.createLinearGradient(0, 0, 0, VIEW_H);
    bg.addColorStop(0, COLORS.bg0); bg.addColorStop(1, COLORS.bg1);
    c.fillStyle = bg; c.fillRect(0, 0, VIEW_W, VIEW_H);
    const rg = c.createRadialGradient(game.coreCX, game.coreCY, 0, game.coreCX, game.coreCY, 380);
    rg.addColorStop(0, 'rgba(25,227,255,0.10)'); rg.addColorStop(1, 'rgba(25,227,255,0)');
    c.fillStyle = rg; c.fillRect(0, 0, VIEW_W, VIEW_H);
    // 星点
    const rnd = mulberry32(typeof game.levelIdx === 'number' ? 1337 + game.levelIdx * 77 : 99991);
    c.fillStyle = 'rgba(170,200,255,1)';
    for (let i = 0; i < 160; i++) {
      c.globalAlpha = 0.08 + rnd() * 0.3;
      c.fillRect(rnd() * VIEW_W, rnd() * VIEW_H, 1.5, 1.5);
    }
    c.globalAlpha = 1;
    // 网格
    c.lineWidth = 1;
    for (let x = 0; x <= COLS; x++) {
      c.strokeStyle = x % 4 === 0 ? COLORS.gridMajor : COLORS.grid;
      c.beginPath(); c.moveTo(x * TILE + 0.5, 0); c.lineTo(x * TILE + 0.5, VIEW_H); c.stroke();
    }
    for (let y = 0; y <= ROWS; y++) {
      c.strokeStyle = y % 4 === 0 ? COLORS.gridMajor : COLORS.grid;
      c.beginPath(); c.moveTo(0, y * TILE + 0.5); c.lineTo(VIEW_W, y * TILE + 0.5); c.stroke();
    }
    // 废墟
    const obs = new Set(game.level.obstacles.map(([x, y]) => x + ',' + y));
    for (const [x, y] of game.level.obstacles) this.drawObstacle(c, x, y, obs);
    // 边框 + 角标
    c.strokeStyle = 'rgba(25,227,255,0.35)'; c.lineWidth = 2; c.strokeRect(1, 1, VIEW_W - 2, VIEW_H - 2);
    c.strokeStyle = COLORS.cyan; c.lineWidth = 3;
    const L = 26;
    const corners = [[0, 0, 1, 1], [VIEW_W, 0, -1, 1], [0, VIEW_H, 1, -1], [VIEW_W, VIEW_H, -1, -1]];
    for (const [x, y, sx, sy] of corners) {
      c.beginPath(); c.moveTo(x + 1.5, y + sy * L); c.lineTo(x + 1.5, y + 1.5); c.lineTo(x + sx * L, y + 1.5); c.stroke();
    }
    // 坐标刻度
    c.fillStyle = 'rgba(111,143,184,0.55)'; c.font = '9px "Segoe UI", sans-serif'; c.textAlign = 'center';
    for (let x = 4; x < COLS; x += 4) c.fillText(String(x).padStart(2, '0'), x * TILE, 12);
    c.textAlign = 'left';
    for (let y = 4; y < ROWS; y += 4) c.fillText(String(y).padStart(2, '0'), 5, y * TILE + 12);
    // 区域标签
    c.font = '10px "Segoe UI", "Microsoft YaHei", sans-serif'; c.fillStyle = 'rgba(111,143,184,0.7)';
    c.fillText(`${game.level.sub} // ${game.level.name}`, 12, VIEW_H - 10);
    c.textAlign = 'right';
    c.fillText(`GRID ${COLS}×${ROWS}`, VIEW_W - 12, VIEW_H - 10);
    c.textAlign = 'left';
    this.drawCorePlatform(c, game);
    // 光环塔的范围圈烘进静态层，塔增删/升级时由 auraSig 触发重建（见 frame）
    this.drawStaticAuras(c, game, game.towers.length > 25);
    // 建筑底座与城墙一并烘进背景层：每帧主画布不再重复绘制这 ~120 个静态精灵
    const baseHalf = 24, baseSize = 48, wSp = this.getWallSprite();
    for (let i = 0; i < game.towers.length; i++) {
      const t = game.towers[i];
      if (t.dead || t.def.field || t.def.trap) continue;
      if (t.type === 'wall') c.drawImage(wSp, t.cx - TILE / 2, t.cy - TILE / 2, TILE, TILE);
      else c.drawImage(this.getTowerBase(t.type, t.lvl), t.cx - baseHalf, t.cy - baseHalf, baseSize, baseSize);
    }
    this._auraSig = this.auraSig(game);
    // 扫描线与暗角直接烘进画布，取代覆盖整个舞台、每帧都要全屏混合一次的 CSS 叠加层
    const w = s.width, h = s.height;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = 'rgba(0,0,0,0.10)';
    for (let y = 0; y < h; y += 3) c.fillRect(0, y, w, 1);
    c.save();
    c.translate(w / 2, h / 2); c.scale(1, h / w);
    const vg = c.createRadialGradient(0, 0, 0, 0, 0, w / 2);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(0.72, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.5)');
    c.fillStyle = vg; c.fillRect(-w / 2, -w / 2, w, w);
    c.restore();
    this._syncBgLayer();
  }

  auraSig(game) {
    let s = 7;
    const ts = game.towers;
    for (let i = 0; i < ts.length; i++) {
      const t = ts[i];
      if (t.def.field || t.def.trap) continue;
      // 同时覆盖光环范围圈与非光环建筑底座的位置/等级/存活状态（底座也烘进背景层）
      if (t.dead) { s = (Math.imul(s, 31) + t.gx * 17 + t.gy * 29 + 5) | 0; continue; }
      s = (Math.imul(s, 31) + i * 13 + t.gx * 3 + t.gy * 5 + t.lvl * 11 + (t.stats.range | 0) + t.def.color.charCodeAt(1) + t.type.charCodeAt(0) * 7) | 0;
    }
    return s;
  }

  // 把离屏 static 同步到常驻 DOM 背景画布，并同步 CSS 显示尺寸
  _syncBgLayer() {
    if (!this.bgCtx) return;
    const b = this.bgCanvas, s = this.static;
    if (b.width !== s.width || b.height !== s.height) { b.width = s.width; b.height = s.height; }
    b.style.width = this.canvas.style.width || (this.canvas.width + 'px');
    b.style.height = this.canvas.style.height || (this.canvas.height + 'px');
    this.bgCtx.setTransform(1, 0, 0, 1, 0, 0);
    this.bgCtx.drawImage(s, 0, 0);
  }

  drawStaticAuras(c, game, dense) {
    for (let i = 0; i < game.towers.length; i++) {
      const t = game.towers[i];
      if (t.dead || !t.stats.range || !AURA_TOWER_TYPES.has(t.type)) continue;
      c.strokeStyle = withAlpha(t.def.color, t.type === 'cryo' ? (dense ? 0.2 : 0.28) : (dense ? 0.16 : 0.2)); c.lineWidth = 1;
      c.beginPath(); c.arc(t.cx, t.cy, t.stats.range, 0, TAU); c.stroke();
    }
  }

  drawObstacle(c, x, y, obs) {
    const px = x * TILE, py = y * TILE;
    c.fillStyle = '#131b30'; c.fillRect(px, py, TILE, TILE);
    c.fillStyle = 'rgba(138,163,189,0.08)'; c.fillRect(px + 3, py + 3, TILE - 6, TILE - 6);
    c.strokeStyle = 'rgba(138,163,189,0.12)'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(px + 6, py + TILE - 6); c.lineTo(px + TILE - 6, py + 6); c.stroke();
    const has = (dx, dy) => obs.has((x + dx) + ',' + (y + dy));
    c.strokeStyle = 'rgba(138,163,189,0.55)'; c.lineWidth = 1.5; c.beginPath();
    if (!has(0, -1)) { c.moveTo(px, py + 0.5); c.lineTo(px + TILE, py + 0.5); }
    if (!has(0, 1)) { c.moveTo(px, py + TILE - 0.5); c.lineTo(px + TILE, py + TILE - 0.5); }
    if (!has(-1, 0)) { c.moveTo(px + 0.5, py); c.lineTo(px + 0.5, py + TILE); }
    if (!has(1, 0)) { c.moveTo(px + TILE - 0.5, py); c.lineTo(px + TILE - 0.5, py + TILE); }
    c.stroke();
    c.fillStyle = 'rgba(25,227,255,0.5)';
    const dots = [[-1, -1, 3, 3], [1, -1, TILE - 6, 3], [-1, 1, 3, TILE - 6], [1, 1, TILE - 6, TILE - 6]];
    for (const [dx, dy, ox, oy] of dots) if (!has(dx, 0) && !has(0, dy)) c.fillRect(px + ox, py + oy, 3, 3);
  }

  drawCorePlatform(c, game) {
    const x = game.core.x * TILE, y = game.core.y * TILE, w = game.core.w * TILE, h = game.core.h * TILE, k = 14;
    c.beginPath();
    c.moveTo(x + k, y); c.lineTo(x + w - k, y); c.lineTo(x + w, y + k); c.lineTo(x + w, y + h - k);
    c.lineTo(x + w - k, y + h); c.lineTo(x + k, y + h); c.lineTo(x, y + h - k); c.lineTo(x, y + k); c.closePath();
    c.fillStyle = '#0b1632'; c.fill();
    c.strokeStyle = 'rgba(25,227,255,0.5)'; c.lineWidth = 2; c.stroke();
    c.strokeStyle = 'rgba(25,227,255,0.18)'; c.lineWidth = 1; c.beginPath();
    c.moveTo(x + k, y + 8); c.lineTo(x + w - k, y + 8); c.lineTo(x + w - 8, y + k); c.lineTo(x + w - 8, y + h - k);
    c.lineTo(x + w - k, y + h - 8); c.lineTo(x + k, y + h - 8); c.lineTo(x + 8, y + h - k); c.lineTo(x + 8, y + k); c.closePath(); c.stroke();
  }

  // ---------- 每帧 ----------
  frame(game) {
    const ctx = this.ctx, now = performance.now() / 1000;
    const k = (game.dpr || 1) * (game.viewScale || 1);
    const sx = game.shakeMag > 0 ? rand(-game.shakeMag, game.shakeMag) : 0;
    const sy = game.shakeMag > 0 ? rand(-game.shakeMag, game.shakeMag) : 0;
    const ox = sx * k, oy = sy * k;
    this._k = k; this._ox = ox; this._oy = oy;
    if (this.auraSig(game) !== this._auraSig) this.rebuildStatic(game);
    else this._refreshBitmaps(false);
    // 背景由独立常驻 GPU 图层 <canvas id="bg"> 提供，主画布只需清空为透明再画动态实体
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(k, 0, 0, k, ox, oy);
    this.drawPortals(game, now);
    this.drawCore(game, now);
    this.drawAuras(game, now);
    this.drawFields(game, now, k, ox, oy);
    this.drawTowers(game, now, k, ox, oy);
    this.drawBuildGhost(game, now);
    this.drawEnemies(game, now, k, ox, oy);
    ctx.setTransform(k, 0, 0, k, ox, oy);
    this.drawHeroAutoAim(game, now);
    this.drawHero(game, now);
    this.drawAdditiveEffects(game);
    this.drawProjectiles(game, k, ox, oy);
    this.drawParticles(game);
    this.drawFloats(game);
    this.drawReticle(game, now);
    this.drawAnnounce(game);
    this.drawDanger(game, now);
  }

  // 核心完整度过低：边缘红色警示（三圈 fillRect 边框，取代全屏描边）
  drawDanger(game, now) {
    if (game.state !== 'playing') return;
    const ratio = game.coreHp / game.coreMax;
    if (ratio >= 0.3) return;
    const a = clamp(((0.3 - ratio) / 0.3) * (0.4 + 0.25 * Math.sin(now * 6)), 0, 1);
    const ctx = this.ctx;
    const W = VIEW_W, H = VIEW_H;
    for (const [t, k2] of [[17, 0.25], [8, 0.5], [2, 1]]) {
      ctx.fillStyle = withAlpha(COLORS.red, a * k2);
      ctx.fillRect(0, 0, W, t);
      ctx.fillRect(0, H - t, W, t);
      ctx.fillRect(0, t, t, H - t * 2);
      ctx.fillRect(W - t, t, t, H - t * 2);
    }
  }

  drawPortals(game, now) {
    const ctx = this.ctx, k = this._k, ox = this._ox, oy = this._oy;
    const ring = this.portalSprite(), glowImg = this.glow(COLORS.red);
    const portals = game.level.portals;
    ctx.setTransform(k, 0, 0, k, ox, oy);
    for (let i = 0; i < portals.length; i++) {
      const p = portals[i], cx = tileC(p.x), cy = tileC(p.y);
      const vertical = p.side === 'left' || p.side === 'right';
      const pulse = 0.5 + 0.5 * Math.sin(now * 3 + i);
      const gs = 96 + pulse * 16 + p.flash * 50;
      ctx.globalAlpha = 0.3 + p.flash * 0.45;
      this._blit(glowImg, cx - gs / 2, cy - gs / 2, gs, gs);
      ctx.globalAlpha = 0.75 + 0.3 * pulse + p.flash * 0.3;
      if (vertical) {
        this._blit(ring, cx - 20, cy - 40, 40, 80);
      } else {
        ctx.setTransform(0, k, -k, 0, ox + k * cx, oy + k * cy);
        this._blit(ring, -20, -40, 40, 80);
        ctx.setTransform(k, 0, 0, k, ox, oy);
      }
      const d = p.side === 'left' ? [1, 0] : p.side === 'right' ? [-1, 0] : p.side === 'top' ? [0, 1] : [0, -1];
      const arrowSp = this.shapeSprite('portalArrowDir' + d[0] + ',' + d[1], 24, 24, c => {
        const a = Math.atan2(d[1], d[0]);
        c.rotate(a);
        c.drawImage(this.portalArrow(), -7, -10, 14, 20);
      });
      for (let j = 0; j < 3; j++) {
        const off = ((now * 60 + j * 20) % 60) + 14;
        ctx.globalAlpha = (p.flash > 0 ? 0.9 : 0.35) * (1 - off / 80);
        this._blit(arrowSp, cx + d[0] * off - 12, cy + d[1] * off - 12, 24, 24);
      }
    }
    ctx.globalAlpha = 1;
    ctx.setTransform(k, 0, 0, k, ox, oy);
  }

  portalSprite() {
    return this.shapeSprite('portal', 40, 80, c => {
      c.strokeStyle = 'rgba(255,59,107,0.8)'; c.lineWidth = 3;
      c.beginPath(); c.ellipse(0, 0, 9, 27, 0, 0, TAU); c.stroke();
      c.fillStyle = 'rgba(255,59,107,0.35)';
      c.beginPath(); c.ellipse(0, 0, 5, 18, 0, 0, TAU); c.fill();
      c.setLineDash([7, 9]); c.strokeStyle = 'rgba(255,79,216,0.7)'; c.lineWidth = 2;
      c.beginPath(); c.ellipse(0, 0, 15, 36, 0, 0, TAU); c.stroke(); c.setLineDash([]);
    });
  }

  portalArrow() {
    return this.shapeSprite('portalArrow', 14, 20, c => {
      c.strokeStyle = COLORS.red; c.lineWidth = 2;
      c.beginPath(); c.moveTo(-5, -8); c.lineTo(3, 0); c.lineTo(-5, 8); c.stroke();
    });
  }

  drawCore(game, now) {
    const ctx = this.ctx, cx = game.coreCX, cy = game.coreCY, k = this._k, ox = this._ox, oy = this._oy;
    const hpRatio = clamp(game.coreHp / game.coreMax, 0, 1);
    const col = hpRatio > 0.5 ? COLORS.cyan : hpRatio > 0.25 ? COLORS.yellow : COLORS.red;
    this.drawGlow(cx, cy, 200 + Math.sin(now * 2) * 20 + game.coreFlash * 100, col, 0.35 + game.coreFlash * 0.6);
    this.drawRing(k, ox, oy, cx, cy, withAlpha(col, 0.55), 50, 2, 1, now * 0.6, [18, 12]);
    this.drawShape(k, ox, oy, cx, cy, this.shapeSprite('hex40' + col, 88, 88, c => {
      polyPath(c, 6, 40); c.fillStyle = '#0a1a3a'; c.fill(); c.strokeStyle = col; c.lineWidth = 3; c.stroke();
    }), now * 0.25);
    this.drawShape(k, ox, oy, cx, cy, this.shapeSprite('hex26', 58, 58, c => {
      polyPath(c, 6, 26); c.strokeStyle = withAlpha(COLORS.magenta, 0.7); c.lineWidth = 1.5; c.stroke();
    }), -now * 0.5);
    const rr = 14 + Math.sin(now * 4) * 2;
    ctx.setTransform(k, 0, 0, k, ox + k * cx, oy + k * cy);
    ctx.globalAlpha = 1;
    this.drawGlow(0, 0, rr * 2.2, col, 0.9);
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(0, 0, rr * 0.45, 0, TAU); ctx.fill();
    if (game.coreFlash > 0) { ctx.globalAlpha = game.coreFlash * 0.8; ctx.fillStyle = '#fff'; polyPath(ctx, 6, 44); ctx.fill(); ctx.globalAlpha = 1; }
    if (game.coreShieldTotal() > 0) {
      this.drawShape(k, ox, oy, cx, cy, this.shapeSprite('shieldHex', 124, 124, c => {
        polyPath(c, 6, 58); c.fillStyle = withAlpha(COLORS.blue, 0.08); c.fill(); c.strokeStyle = withAlpha(COLORS.blue, 0.65); c.lineWidth = 2; c.stroke();
      }), -now * 0.3, 0.85 + 0.15 * Math.sin(now * 5));
    }
    ctx.setTransform(k, 0, 0, k, ox, oy);
    ctx.globalAlpha = 1;
    const bw = 100, bh = 6, bx = cx - bw / 2, by = cy - 74;
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
    ctx.fillStyle = col; ctx.fillRect(bx, by, bw * hpRatio, bh);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1; ctx.strokeRect(bx - 0.5, by - 0.5, bw + 1, bh + 1);
    ctx.font = 'bold 10px "Segoe UI", "Microsoft YaHei", sans-serif'; ctx.fillStyle = COLORS.text; ctx.textAlign = 'center';
    ctx.fillText(`CORE ${Math.ceil(game.coreHp)} / ${game.coreMax}`, cx, by - 4);
    ctx.textAlign = 'left';
  }

  drawAuras(game, now) {
    const ctx = this.ctx;
    const ts = game.towers;
    if (ts.length > AURA_DENSE_COUNT) return;
    // 低密度时叠加半透明光环填充；范围圈已烘进静态层
    for (let i = 0; i < ts.length; i++) {
      const t = ts[i];
      if (t.dead || !t.stats.range || !AURA_TOWER_TYPES.has(t.type)) continue;
      const r = t.stats.range;
      this._blit(this.aura(t.def.color), t.cx - r, t.cy - r, r * 2, r * 2);
    }
  }

  // 地面元素区域：画在地面之上、怪物与建筑之下，怪物可直接从上面走过
  fieldPatchSprite(type) {
    return this.shapeSprite('field-' + type, 64, 64, c => {
      const r = 24;
      c.save();
      // 不规则外轮廓，看起来像自然地表而不是规整圆圈
      c.beginPath();
      for (let i = 0; i < 16; i++) {
        const a = (i * TAU) / 16, rr = r * (0.86 + 0.14 * Math.sin(i * 2.7 + 1));
        if (i) c.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); else c.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      c.closePath();
      if (type === 'lava') {
        const g = c.createRadialGradient(0, 0, 2, 0, 0, r);
        g.addColorStop(0, '#ffb347'); g.addColorStop(0.42, '#e6451e'); g.addColorStop(0.85, '#5e170b'); g.addColorStop(1, 'rgba(60,12,6,0.7)');
        c.fillStyle = g; c.fill();
        c.strokeStyle = 'rgba(255,110,50,0.55)'; c.lineWidth = 1.4; c.stroke();
        c.strokeStyle = 'rgba(255,215,80,0.65)'; c.lineWidth = 1.3;
        c.beginPath(); c.moveTo(-15, -3); c.quadraticCurveTo(-4, 4, 4, -5); c.lineTo(14, -2);
        c.moveTo(-4, 14); c.lineTo(2, 3); c.stroke();
      } else if (type === 'mire') {
        const g = c.createRadialGradient(0, 0, 2, 0, 0, r);
        g.addColorStop(0, 'rgba(30,120,88,0.85)'); g.addColorStop(0.7, 'rgba(16,74,58,0.88)'); g.addColorStop(1, 'rgba(12,48,38,0.55)');
        c.fillStyle = g; c.fill();
        c.strokeStyle = 'rgba(61,220,151,0.6)'; c.lineWidth = 1.4; c.stroke();
        c.fillStyle = 'rgba(130,255,190,0.28)';
        for (const [x, y, rr] of [[-8, -6, 4.5], [7, 5, 3.5], [-3, 10, 3], [9, -9, 2.8]]) { c.beginPath(); c.arc(x, y, rr, 0, TAU); c.fill(); }
      } else {
        c.fillStyle = 'rgba(24,58,18,0.85)'; c.fill();
        c.strokeStyle = 'rgba(164,255,62,0.5)'; c.lineWidth = 1.2; c.stroke();
        c.strokeStyle = 'rgba(164,255,62,0.62)'; c.lineWidth = 1.5;
        for (let i = 0; i < 14; i++) {
          const a = (i * TAU) / 14 + 0.15;
          c.beginPath(); c.moveTo(Math.cos(a) * 3, Math.sin(a) * 3);
          c.quadraticCurveTo(Math.cos(a + 0.3) * 12, Math.sin(a + 0.3) * 12, Math.cos(a) * (17 + (i % 3) * 2), Math.sin(a) * (17 + (i % 3) * 2)); c.stroke();
        }
        c.fillStyle = 'rgba(230,255,170,0.7)';
        for (const [x, y] of [[-6, -4], [7, -2], [0, 7], [-8, 8], [5, 10]]) { c.beginPath(); c.arc(x, y, 2, 0, TAU); c.fill(); }
      }
      c.restore();
    });
  }

  drawFields(game, now, k, ox, oy) {
    const ctx = this.ctx;
    let drawn = 0;
    for (let i = 0; i < game.towers.length; i++) {
      const t = game.towers[i];
      if (t.dead || !t.def.field) continue;
      const scale = Math.max(1, t.stats.range / 24);
      this.drawShape(k, ox, oy, t.cx, t.cy, this.fieldPatchSprite(t.type), t.anim, 0.95, scale);
      if (game.selected === t) {
        this.drawRing(k, ox, oy, t.cx, t.cy, withAlpha(t.def.color, 0.85), t.stats.range + 4, 1.5, 1, now, [4, 4]);
      }
      // 轻量动态波纹：仅在画面对数不极端时绘制
      if (drawn++ < 80) {
        const wave = ((now * 0.9 + t.anim) % 1);
        if (t.type === 'lava') {
          this.drawRing(k, ox, oy, t.cx, t.cy, 'rgba(255,190,80,0.55)', 4 + wave * (t.stats.range - 4), 1.4, (1 - wave) * 0.7);
        } else if (t.type === 'mire') {
          const bx = t.cx + Math.cos(t.anim * 7 + i) * 8, by = t.cy + Math.sin(t.anim * 5 + i) * 7;
          ctx.setTransform(k, 0, 0, k, ox + k * bx, oy + k * by);
          ctx.globalAlpha = (1 - wave) * 0.6; ctx.strokeStyle = '#7fffc4'; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.arc(0, 0, 1.5 + wave * 3, 0, TAU); ctx.stroke(); ctx.globalAlpha = 1;
        }
      }
    }
    ctx.setTransform(k, 0, 0, k, ox, oy);
    ctx.globalAlpha = 1;
  }

  drawTowers(game, now, k, ox, oy) {
    const ctx = this.ctx;
    const sel = game.selected;
    if (sel && !sel.dead && sel.stats.range) {
      const selDisc = this.shapeSprite('selDisc', 160, 160, c => { c.fillStyle = '#fff'; c.beginPath(); c.arc(0, 0, 80, 0, TAU); c.fill(); });
      this.drawShape(k, ox, oy, sel.cx, sel.cy, selDisc, 0, 0.05, sel.stats.range / 80);
      this.drawRing(k, ox, oy, sel.cx, sel.cy, 'rgba(255,255,255,0.6)', sel.stats.range, 1.5, 1, 0, [8, 6]);
      ctx.setTransform(k, 0, 0, k, ox, oy); ctx.globalAlpha = 1;
    }

    const ts = game.towers;
    const wallSp = this.getWallSprite();
    const wWallFl = this.getWhiteWallFlash();
    const wTowFl = this.getWhiteTowerFlash();
    const baseHalf = 24, baseSize = 48;

    // 1. 底座与城墙已烘进常驻背景层；此处只画动态陷阱
    ctx.setTransform(k, 0, 0, k, ox, oy);
    ctx.globalAlpha = 1;
    for (let i = 0; i < ts.length; i++) {
      const t = ts[i];
      if (t.dead || t.def.field) continue;
      if (t.def.trap) this.drawTrap(ctx, game, t, now, k, ox, oy);
    }

    // 2. 转子与塔身装饰：只有旋转转子需要切矩阵（且 setTransform 带连续去重）
    for (let i = 0; i < ts.length; i++) {
      const t = ts[i];
      if (t.dead || t.def.field || t.def.trap || t.type === 'wall') continue;
      const tp = t.type, tx = ox + k * t.cx, ty = oy + k * t.cy;
      if (tp === 'pulse' || tp === 'laser' || tp === 'missile' || tp === 'cryo' || tp === 'repair' || tp === 'rift' || tp === 'execute') {
        const ang = tp === 'cryo' ? (now + t.anim) * 0.8 : tp === 'repair' ? -(now + t.anim) * 0.8 : (t.angle || 0);
        const cos = Math.cos(ang), sin = Math.sin(ang);
        ctx.setTransform(k * cos, k * sin, -k * sin, k * cos, tx, ty);
        ctx.globalAlpha = 1;
        this._blit(this.getTowerRotor(tp), -baseHalf, -baseHalf, baseSize, baseSize);
      } else if (tp === 'graviton') {
        ctx.setTransform(k, 0, 0, k, ox, oy);
        ctx.globalAlpha = 1; ctx.fillStyle = COLORS.amber;
        const tt = now + t.anim;
        for (let j = 0; j < 3; j++) {
          const a = tt * 2.5 + (j * TAU) / 3;
          const r = 9 + 2.5 * Math.sin(tt * 3 + j);
          ctx.fillRect(t.cx + Math.cos(a) * r - 2, t.cy + Math.sin(a) * r - 2, 4, 4);
        }
      } else if (tp === 'tesla') {
        ctx.setTransform(k, 0, 0, k, ox, oy); ctx.globalAlpha = 1;
        this._blit(this.glow(COLORS.yellow), t.cx - 12, t.cy - 20, 24, 24);
      } else if (tp === 'emp') {
        const p = 1 + 0.08 * Math.sin((now + t.anim) * 5);
        this.drawRing(k, ox, oy, t.cx, t.cy, COLORS.violet, 11, 2, 1, 0, null, p);
        ctx.globalAlpha = 1;
      } else if (tp === 'shield') {
        ctx.setTransform(k, 0, 0, k, ox, oy); ctx.globalAlpha = 1;
        const ratio = t.poolMax ? clamp((t.pool || 0) / t.poolMax, 0, 1) : 1;
        const bucket = Math.round(ratio * 8) / 8;
        const sp = this.shapeSprite('shieldArc' + bucket, 30, 34, c => {
          if (bucket > 0) { c.strokeStyle = COLORS.white; c.lineWidth = 2.6; c.beginPath(); c.arc(0, 17, 12, Math.PI, Math.PI + Math.PI * bucket); c.stroke(); }
        });
        this._blit(sp, t.cx - 15, t.cy - 31, 30, 34);
      }
    }

    // 3. 手动充能环与受击白闪（非旋转，统一基础变换；drawManualState 内部自设矩阵）
    for (let i = 0; i < ts.length; i++) {
      const t = ts[i];
      if (t.dead || t.def.field) continue;
      if (t.def.manual && !t.def.trap) { ctx.setTransform(k, 0, 0, k, ox, oy); ctx.globalAlpha = 1; this.drawManualState(k, ox, oy, t, now); }
      if (t.flash > 0) {
        ctx.setTransform(k, 0, 0, k, ox, oy);
        ctx.globalAlpha = t.flash * 0.8;
        if (t.type === 'wall') this._blit(wWallFl, t.cx - TILE / 2, t.cy - TILE / 2, TILE, TILE);
        else this._blit(wTowFl, t.cx - baseHalf, t.cy - baseHalf, baseSize, baseSize);
        ctx.globalAlpha = 1;
      }
    }
    // 建筑血条批处理：统一变换下按底色与三档颜色批量 fillRect，不再逐塔 setTransform
    ctx.setTransform(k, 0, 0, k, ox, oy);
    ctx.globalAlpha = 1;
    let anyBar = false;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    for (let i = 0; i < ts.length; i++) {
      const t = ts[i];
      if (t.dead || t.hp >= t.maxHp || t.def.field || t.def.trap) continue;
      anyBar = true;
      ctx.fillRect(t.cx - 16, t.cy + 22, 32, 5);
    }
    if (anyBar) {
      const barCols = [COLORS.lime, COLORS.yellow, COLORS.red];
      for (let c = 0; c < 3; c++) {
        ctx.fillStyle = barCols[c];
        for (let i = 0; i < ts.length; i++) {
          const t = ts[i];
          if (t.dead || t.hp >= t.maxHp || t.def.field || t.def.trap) continue;
          const rt = clamp(t.hp / t.maxHp, 0, 1);
          const ci = rt > 0.5 ? 0 : rt > 0.25 ? 1 : 2;
          if (ci !== c) continue;
          ctx.fillRect(t.cx - 15, t.cy + 23, 30 * rt, 3);
        }
      }
    }
    if (!game.buildType && game.state === 'playing' && game.mouse.inside) {
      const t = game.towerAt(tileOf(game.mouse.x), tileOf(game.mouse.y));
      if (t) { ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1.5; ctx.strokeRect(t.gx * TILE + 2, t.gy * TILE + 2, TILE - 4, TILE - 4); }
    }
  }

  // 陷阱：聚变炸弹显示引爆警示圈，脉冲地雷显示布设进度 / 武装指示灯（贴图实现）
  drawTrap(ctx, game, t, now, k, ox, oy) {
    const s = t.stats;
    const tx = ox + k * t.cx, ty = oy + k * t.cy;
    if (t.type === 'bomb') {
      const p = clamp(t.fuse / t.def.fuse, 0, 1);
      const pulse = 0.5 + 0.5 * Math.sin(now * (10 + (1 - p) * 40));
      this.drawRing(k, ox, oy, t.cx, t.cy, COLORS.red, s.range, 1.5, 0.25 + 0.25 * pulse, 0, [8, 6]);
      ctx.setTransform(k, 0, 0, k, tx, ty);
      ctx.globalAlpha = 0.05 + (1 - p) * 0.1;
      this._blit(this.aura(COLORS.red), -s.range, -s.range, s.range * 2, s.range * 2);
      const ps = 1 + (1 - p) * 0.35 + Math.sin(now * (8 + (1 - p) * 30)) * 0.06;
      ctx.setTransform(k * ps, 0, 0, k * ps, tx, ty);
      ctx.globalAlpha = 1;
      this._blit(this.glow(COLORS.red), -22, -22, 44, 44);
      this._blit(this.trapBodySprite('bomb'), -28, -28, 56, 56);
      const cr = 5 + (1 - p) * 3;
      this._blit(this.disc(COLORS.red), -cr, 1 - cr, cr * 2, cr * 2);
      const sp = 4 + Math.sin(now * 40) * 1.5;
      this._blit(this.glow('#ffd23f'), 7 - sp, -19 - sp, sp * 2, sp * 2);
    } else {
      if (game.selected === t) {
        this.drawRing(k, ox, oy, t.cx, t.cy, withAlpha(t.def.color, 0.7), s.trigger, 1, 1, 0, [4, 4]);
      }
      ctx.setTransform(k, 0, 0, k, tx, ty);
      ctx.globalAlpha = 1;
      this._blit(this.glow(t.armed ? '#ffd23f' : '#6b5a1a'), -18, -18, 36, 36);
      this._blit(this.trapBodySprite(t.armed ? 'mineOn' : 'mineOff'), -28, -28, 56, 56);
      if (t.armed) {
        ctx.globalAlpha = 0.55 + 0.45 * Math.sin(now * 9);
        this._blit(this.disc('#ffd23f'), -4.5, 1 - 4.5, 9, 9);
        ctx.globalAlpha = 1;
      } else {
        const prog = clamp(1 - t.arm / s.arm, 0, 1);
        const bucket = Math.round(prog * 8) / 8;
        const arc = this.shapeSprite('mineProg' + bucket, 24, 24, c => {
          if (bucket > 0) { c.strokeStyle = COLORS.amber; c.lineWidth = 2; c.beginPath(); c.arc(0, 0, 7.5, -Math.PI / 2, -Math.PI / 2 + TAU * bucket); c.stroke(); }
        });
        this._blit(arc, -12, 1 - 12, 24, 24);
      }
    }
  }

  drawBuildGhost(game, now) {
    if (!game.buildType || !game.mouse.inside || game.state !== 'playing') return;
    const ctx = this.ctx, k = this._k, ox = this._ox, oy = this._oy;
    const gx = tileOf(game.mouse.x), gy = tileOf(game.mouse.y);
    if (gx < 0 || gy < 0 || gx >= COLS || gy >= ROWS) return;
    const type = game.buildType, def = TOWERS[type];
    const res = game.checkPlace(gx, gy);
    const col = !res.ok ? COLORS.red : game.energy < def.cost ? COLORS.amber : COLORS.lime;
    const cx = tileC(gx), cy = tileC(gy);
    ctx.setTransform(k, 0, 0, k, ox, oy);
    if (def.range) {
      const rr = def.range;
      ctx.globalAlpha = 0.55;
      this._blit(this.aura(col), cx - rr, cy - rr, rr * 2, rr * 2);
      this.drawRing(k, ox, oy, cx, cy, withAlpha(col, 0.5), rr, 1, 1, 0, [6, 6]);
      ctx.setTransform(k, 0, 0, k, ox, oy);
    }
    ctx.globalAlpha = 0.18; ctx.fillStyle = col; ctx.fillRect(gx * TILE, gy * TILE, TILE, TILE);
    ctx.globalAlpha = 1; ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.strokeRect(gx * TILE + 1, gy * TILE + 1, TILE - 2, TILE - 2);
    const tx = ox + k * cx, ty = oy + k * cy;
    ctx.globalAlpha = 0.6;
    if (def.field) {
      ctx.setTransform(k, 0, 0, k, tx, ty);
      paintFieldBody(ctx, type, {}, 1.3);
    } else if (def.trap) {
      ctx.setTransform(k, 0, 0, k, tx, ty);
      this._blit(this.trapBodySprite(type === 'bomb' ? 'bomb' : 'mineOn'), -28, -28, 56, 56);
    } else if (type === 'wall') {
      ctx.setTransform(k, 0, 0, k, tx, ty);
      this._blit(this.getWallSprite(), -TILE / 2, -TILE / 2, TILE, TILE);
    } else {
      ctx.setTransform(k, 0, 0, k, tx, ty);
      this._blit(this.getTowerBase(type, 1), -24, -24, 48, 48);
      const rotor = this.getTowerRotor(type);
      if (type === 'pulse' || type === 'laser' || type === 'missile' || type === 'cryo' || type === 'repair' || type === 'rift' || type === 'execute') {
        ctx.setTransform(0, -k, k, 0, tx, ty);
        this._blit(rotor, -24, -24, 48, 48);
      }
    }
    ctx.setTransform(k, 0, 0, k, ox, oy);
    ctx.globalAlpha = 1;
    if (!res.ok) {
      ctx.font = 'bold 12px "Segoe UI", "Microsoft YaHei", sans-serif'; ctx.textAlign = 'center';
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.8)'; ctx.fillStyle = COLORS.red;
      ctx.strokeText(res.reason, cx, cy + 36); ctx.fillText(res.reason, cx, cy + 36);
      ctx.textAlign = 'left';
    }
  }

  drawEnemies(game, now, k, ox, oy) {
    const ctx = this.ctx;
    const buf = this._sortBuf;
    const es = game.enemies;
    buf.length = es.length;
    for (let i = 0; i < es.length; i++) buf[i] = es[i];
    buf.sort((a, b) => (a.fly - b.fly) || (a.y - b.y));

    const bossGlow = this.glow('#ff2255');
    const eliteGlow = this.glow(ELITE.color);
    const slowCol = 'rgba(155,232,255,0.82)';
    const eliteRingCol = withAlpha(ELITE.color, 0.85);
    // Pass 0：飞行怪地面投影 + 精英金色底光（全部不旋转，单一基础变换连续绘制，画在所有怪物本体之下）
    ctx.setTransform(k, 0, 0, k, ox, oy);
    ctx.globalAlpha = 1;
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    for (let i = 0; i < buf.length; i++) {
      const e = buf[i];
      if (!e.dead && e.fly) {
        const r = e.r;
        ctx.fillRect(e.x - r * 0.8, e.y + 12 - r * 0.35, r * 1.6, r * 0.7);
      }
    }


    // Pass 1：怪物本体与随本体旋转的细节（每只怪仅 1 次旋转矩阵）
    ctx.globalAlpha = 1;
    for (let i = 0; i < buf.length; i++) {
      const e = buf[i];
      if (e.dead) continue;
      const r = e.r, tp = e.type;
      const bob = e.fly ? 9 + Math.sin(now * 5 + e.phase) * 3 : 0;
      const ex = e.x, ey = e.y - bob;
      const ang = e.dirA || 0;
      const cos = Math.cos(ang), sin = Math.sin(ang);
      ctx.setTransform(k * cos, k * sin, -k * sin, k * cos, ox + k * ex, oy + k * ey);

      if (tp === 'boss') { ctx.globalAlpha = 1; this._blit(bossGlow, -36, -36, 72, 72); }
      const sp = e.elite ? this.getEnemySprite(tp, false, true) : this.getEnemySprite(tp, false);
      const sz = sp.width * 0.5 * (e.elite ? ELITE.sizeMul : 1), half = sz * 0.5;
      ctx.globalAlpha = 1;
      this._blit(sp, -half, -half, sz, sz);
      if (e.flash > 0.3) {
        ctx.globalAlpha = e.flash * 0.88;
        this._blit(this.getEnemySprite(tp, true), -half, -half, sz, sz);
        ctx.globalAlpha = 1;
      }
      if (tp === 'bomber') {
        ctx.fillStyle = COLORS.red;
        ctx.globalAlpha = 0.4 + (0.5 + 0.5 * Math.sin(now * 14 + e.phase)) * 0.6;
        ctx.fillRect(-3, -3, 6, 6);
        ctx.globalAlpha = 1;
      } else if (tp === 'demolisher') {
        if (e.fuseDefused) {
          this._blit(this.disc(COLORS.lime), -3.2, -3.2, 6.4, 6.4);
        } else {
          const ratio = clamp(e.fuseTimer / (e.def.fuseTime || 8), 0, 1);
          const blinkRate = e.fuseActive ? (6 + (1 - ratio) * 22) : 4;
          ctx.globalAlpha = 0.45 + (0.5 + 0.5 * Math.sin(now * blinkRate + e.phase)) * 0.55;
          this._blit(this.disc(e.fuseActive ? '#ff2a1a' : '#ffd23f'), -3.5, -3.5, 7, 7);
          ctx.globalAlpha = 1;
        }
      } else if (tp === 'healer') {
        const a2 = now * 2, c2 = Math.cos(a2), s2 = Math.sin(a2);
        ctx.setTransform(k * c2, k * s2, -k * s2, k * c2, ox + k * ex, oy + k * ey);
        ctx.fillStyle = COLORS.lime;
        ctx.fillRect(-6, -1.2, 12, 2.4); ctx.fillRect(-1.2, -6, 2.4, 12);
      }
    }

    // Pass 2：状态环 / 灼烧光 / 眩晕闪电 / 精英虚线环与词条徽记 / Boss 环 —— 不旋转部分共享基础变换
    const bolt = this.boltSprite();
    const burnGlow = this.glow('#ff6a1a'), poisonDot = this.disc('#c6ff5e');
    ctx.setTransform(k, 0, 0, k, ox, oy);
    ctx.globalAlpha = 1;
    for (let i = 0; i < buf.length; i++) {
      const e = buf[i];
      if (e.dead) continue;
      const r = e.r, tp = e.type, ex = e.x, ey = e.y;
      if (e.slow > 0.05) this.drawRing(k, ox, oy, ex, ey, slowCol, r + 3, 1.5, 1);
      if (e.burn > 0) {
        const s = (r + 10) * 2;
        ctx.setTransform(k, 0, 0, k, ox, oy);
        ctx.globalAlpha = 0.75; this._blit(burnGlow, ex - s / 2, ey - s / 2, s, s);
        ctx.globalAlpha = 1;
        ctx.fillStyle = Math.sin(now * 22 + e.phase) > 0 ? '#ffb347' : '#ff5a2a';
        ctx.fillRect(ex - 3, ey - r - 6, 3, 5); ctx.fillRect(ex + 4, ey - r - 4, 3, 4);
      }
      if (e.poison > 0) {
        this.drawRing(k, ox, oy, ex, ey, '#a4ff3e', r + 5, 1.6, 0.85, now * 2, [3, 4]);
        ctx.setTransform(k, 0, 0, k, ox, oy);
        this._blit(poisonDot, ex + r * 0.6 - 2.2, ey + r * 0.5 - 2.2, 4.4, 4.4);
      }
      if (e.corrode > 0) this.drawRing(k, ox, oy, ex, ey, 'rgba(61,220,151,0.85)', r + 1.5, 1.5, 1);
      if (e.stun > 0) {
        ctx.setTransform(k, 0, 0, k, ox, oy);
        ctx.globalAlpha = 1;
        const by = ey - r - 6;
        this._blit(bolt, ex - r * 0.5 - 6, by - 5, 12, 10);
        this._blit(bolt, ex + r * 0.5 - 6, by - 5, 12, 10);
      }
      if (e.elite) {
        this.drawRing(k, ox, oy, ex, ey, eliteRingCol, r + 5, 1.4, 1, now * 1.6, [6, 5]);
        ctx.setTransform(k, 0, 0, k, ox, oy);
        ctx.globalAlpha = 1;
        const n = e.affixes.length, bw = 16, bg = 2, wBar = n * bw + (n - 1) * bg;
        const x0 = ex - wBar / 2, by = ey - r - 31;
        if (n === 1) this._blit(this.affixSprite(e.affixes[0]), x0, by, bw, bw);
        else this._blit(this.affixBarSprite(e.affixes, wBar), x0, by, wBar, bw);
      }
      if (tp === 'boss') this.drawRing(k, ox, oy, ex, ey, '#ff2255', r - 8, 1.8, 0.75, 0);
      if (tp === 'demolisher' && !e.fuseDefused && e.fuseActive) {
        this.drawRing(k, ox, oy, ex, ey, 'rgba(255,106,26,0.85)', r + 7, 1.6, 0.9, now * 5, [4, 3]);
        ctx.globalAlpha = 1;
      }
    }

    // 血条批处理：统一基础变换下按颜色分组批量 fillRect，避免每只敌人切一次 setTransform / fillStyle
    ctx.setTransform(k, 0, 0, k, ox, oy);
    ctx.globalAlpha = 1;
    const barCols = [ELITE.color, COLORS.lime, COLORS.yellow, COLORS.red];
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    for (let i = 0; i < buf.length; i++) {
      const e = buf[i];
      if (e.dead) continue;
      // 攻城爆破兽：头顶引信进度条（激活时亮橙色，满引信或倒计时中始终可见）
      if (e.type === 'demolisher' && !e.fuseDefused && (e.fuseActive || e.fuseTimer < (e.def.fuseTime || 8))) {
        const ratio = clamp(e.fuseTimer / (e.def.fuseTime || 8), 0, 1);
        const bw = 28, bx = e.x - bw / 2, by = e.y - e.r - (e.elite ? 37 : 12);
        ctx.fillStyle = 'rgba(0,0,0,0.75)';
        ctx.fillRect(bx - 1, by - 1, bw + 2, 6);
        ctx.fillStyle = ratio > 0.45 ? '#ff9a2a' : ratio > 0.2 ? '#ff5a1a' : '#ff1e3c';
        ctx.fillRect(bx, by, bw * ratio, 4);
        // 受击拆引信进度条（绿条在倒计时条下方）
        const defRatio = clamp((e.fuseDmgTaken || 0) / (e.fuseNeedDmg || 110), 0, 1);
        ctx.fillStyle = 'rgba(0,0,0,0.7)';
        ctx.fillRect(bx - 1, by + 5, bw + 2, 4);
        ctx.fillStyle = COLORS.lime;
        ctx.fillRect(bx, by + 6, bw * defRatio, 2.2);
      }
      if (e.hp >= e.maxHp) continue;
      const w = Math.max(18, e.r * 2);
      ctx.fillRect(e.x - w / 2 - 1, e.y + e.r + 5, w + 2, 5);
    }
    for (let c = 0; c < 4; c++) {
      ctx.fillStyle = barCols[c];
      for (let i = 0; i < buf.length; i++) {
        const e = buf[i];
        if (e.dead || e.hp >= e.maxHp) continue;
        const rt = clamp(e.hp / e.maxHp, 0, 1);
        const ci = e.elite ? 0 : rt > 0.5 ? 1 : rt > 0.25 ? 2 : 3;
        if (ci !== c) continue;
        const w = Math.max(18, e.r * 2);
        ctx.fillRect(e.x - w / 2, e.y + e.r + 6, w * rt, 3);
      }
    }

    // 追击英雄连线（虚线贴图）
    if (game.hero.alive) {
      for (let i = 0; i < buf.length; i++) {
        const e = buf[i];
        if (!e.dead && e.chasing) this.drawLine(k, ox, oy, e.x, e.y, game.hero.x, game.hero.y, 'rgba(255,42,42,0.22)', 1, 1, [4, 6]);
      }
    }
    ctx.setTransform(k, 0, 0, k, ox, oy);
    ctx.globalAlpha = 1;
  }

  drawHeroAutoAim(game, now) {
    const h = game.hero;
    if (!h.alive || game.state !== 'playing' || !game.autoFire || !h.autoTarget || h.autoTarget.dead) return;
    const t = h.autoTarget, ctx = this.ctx, k = this._k, ox = this._ox, oy = this._oy;
    this.drawLine(k, ox, oy, h.x, h.y, t.x, t.y, 'rgba(25,227,255,0.28)', 1.4, 1, [4, 6]);
    const sp = this.shapeSprite('aimDiamond', 40, 40, c => {
      c.strokeStyle = COLORS.cyan; c.lineWidth = 2;
      c.beginPath(); c.moveTo(0, -17); c.lineTo(17, 0); c.lineTo(0, 17); c.lineTo(-17, 0); c.closePath(); c.stroke();
    });
    this.drawShape(k, ox, oy, t.x, t.y, sp, now * 2.2, 1, (t.r + 7) / 17);
    ctx.setTransform(k, 0, 0, k, ox, oy);
    ctx.globalAlpha = 1;
  }

  drawHero(game, now) {
    const h = game.hero;
    if (!h.alive || game.state === 'menu') return;
    const ctx = this.ctx;
    ctx.save(); ctx.translate(h.x, h.y);
    const blink = h.invuln > 0 && Math.floor(now * 20) % 2 === 0;
    this.drawGlow(0, 0, 80, COLORS.cyan, 0.45);
    ctx.globalAlpha = blink ? 0.45 : 1;
    // 旋转弧环（预烘焙贴图）
    const ringSp = this.shapeSprite('heroRing', 48, 48, c => {
      c.strokeStyle = COLORS.cyan; c.lineWidth = 2.5;
      for (let i = 0; i < 3; i++) { c.beginPath(); c.arc(0, 0, 18, i * (TAU / 3), i * (TAU / 3) + 0.7); c.stroke(); }
    });
    const rr0 = now * 1.5, c0 = Math.cos(rr0), s0 = Math.sin(rr0);
    ctx.save(); ctx.transform(c0, s0, -s0, c0, 0, 0);
    this._blit(ringSp, -24, -24, 48, 48);
    ctx.restore();
    // 机体 + 炮口 + 核心（贴图）
    ctx.rotate(h.aim);
    const bodySp = this.shapeSprite('heroBody', 32, 32, c => {
      c.fillStyle = '#0b2a3a'; c.strokeStyle = COLORS.cyan; c.lineWidth = 2;
      c.beginPath(); c.arc(0, 0, 12, 0, TAU); c.fill(); c.stroke();
    });
    this._blit(bodySp, -16, -16, 32, 32);
    const noseSp = this.shapeSprite('heroNose', 22, 16, c => {
      c.fillStyle = COLORS.cyan;
      c.beginPath(); c.moveTo(7, 0); c.lineTo(-7, -6); c.lineTo(-7, 6); c.closePath(); c.fill();
    });
    const rec = h.recoil * 2;
    this._blit(noseSp, 13 - rec, -8, 22, 16);
    const cr = 4 + Math.sin(now * 8) * 0.8;
    this._blit(this.disc(COLORS.white), -cr, -cr, cr * 2, cr * 2);
    if (h.flash > 0) { ctx.globalAlpha = h.flash; this._blit(this.glow(COLORS.red), -16, -16, 32, 32); }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  // 合并所有叠加发光特效到单次 lighter 混合通道；全部使用预烘焙贴图，零每帧 stroke
  drawAdditiveEffects(game) {
    const ctx = this.ctx, k = this._k, ox = this._ox, oy = this._oy;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // 治疗连线
    for (let i = 0; i < game.healLinks.length; i++) {
      const l = game.healLinks[i];
      const a = 1 - l.t / l.dur;
      this.drawLine(k, ox, oy, l.x1, l.y1, l.x2, l.y2, l.color, 2, 0.6 * clamp(a, 0, 1));
    }

    // 处决光束等粗光束：外晕 + 白芯合并为一张贴图
    for (let i = 0; i < game.beams.length; i++) {
      const b = game.beams[i];
      this.drawStreak(k, ox, oy, b.x1, b.y1, b.x2, b.y2, b.color, b.w, clamp(1 - b.t / b.dur, 0, 1));
    }

    // 激光束：每塔 1 条，贴图绘制
    for (let i = 0; i < game.towers.length; i++) {
      const t = game.towers[i];
      if (!t.dead && t.beam) this.drawStreak(k, ox, oy, t.beam.x1, t.beam.y1, t.beam.x2, t.beam.y2, t.beam.color || COLORS.magenta, 3.6, 1);
    }

    // 特斯拉电弧：用短光束贴图逐段拼接（高密度时减少分段数）
    const arcs = game.arcs;
    if (arcs.length) {
      const segs = arcs.length > 12 ? 4 : 6;
      for (let ai = 0; ai < arcs.length; ai++) {
        const arc = arcs[ai];
        const alpha = clamp(1 - arc.t / arc.dur, 0, 1);
        const pts = arc.pts;
        let px = pts[0].x, py = pts[0].y;
        for (let i = 0; i < pts.length - 1; i++) {
          const p1 = pts[i], p2 = pts[i + 1];
          const nx = -(p2.y - p1.y), ny = p2.x - p1.x;
          const l = Math.hypot(nx, ny) || 1;
          for (let s = 1; s <= segs; s++) {
            const tt = s / segs, off = s === segs ? 0 : rand(-8, 8);
            const qx = lerp(p1.x, p2.x, tt) + (nx / l) * off, qy = lerp(p1.y, p2.y, tt) + (ny / l) * off;
            this.drawStreak(k, ox, oy, px, py, qx, qy, arc.color, 1.8, alpha);
            px = qx; py = qy;
          }
        }
      }
    }

    // 扩散波纹环（单位圆环贴图缩放）
    for (let i = 0; i < game.rings.length; i++) {
      const r = game.rings[i];
      const tt = clamp(r.t / r.dur, 0, 1);
      const e = 1 - Math.pow(1 - tt, 2);
      const rad = Math.max(0.1, lerp(r.r0, r.r1, e));
      this.drawRingUnit(k, ox, oy, r.x, r.y, r.color, r.width, rad, (1 - tt) * 0.88);
    }

    // 弹道辉光
    ctx.setTransform(k, 0, 0, k, ox, oy);
    ctx.globalAlpha = 0.55;
    for (let i = 0; i < game.projectiles.length; i++) {
      const p = game.projectiles[i];
      const gs = p.kind === 'missile' ? 24 : 18;
      this._blit(this.glow(p.color), p.x - gs / 2, p.y - gs / 2, gs, gs);
    }

    ctx.restore();
    ctx.setTransform(k, 0, 0, k, ox, oy);
    ctx.globalAlpha = 1;
  }

  drawProjectiles(game, k, ox, oy) {
    const ctx = this.ctx;
    const ps = game.projectiles;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      const cos = Math.cos(p.a), sin = Math.sin(p.a);
      ctx.setTransform(k * cos, k * sin, -k * sin, k * cos, ox + k * p.x, oy + k * p.y);
      ctx.globalAlpha = 1;
      if (p.kind === 'missile') this._blit(this.missileSprite(), -11, -6, 22, 12);
      else this._blit(this.projectileSprite(p.color), -10, -6, 20, 12);
    }
    ctx.setTransform(k, 0, 0, k, ox, oy);
  }

  drawParticles(game) {
    const ctx = this.ctx, k = this._k, ox = this._ox, oy = this._oy;
    const pts = game.particles;
    // 1. 非叠加粒子：全程单一变换，省去逐粒子 setTransform（小碎块不旋转视觉无差别）
    ctx.setTransform(k, 0, 0, k, ox, oy);
    const dmap = this._debrisMap || (this._debrisMap = new Map());
    dmap.clear();
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const a = clamp(p.life / p.max, 0, 1);
      if (p.type === 'smoke' || p.type === 'snow') {
        const r = p.type === 'smoke' ? p.size * (1.6 - a * 0.6) : p.size;
        ctx.globalAlpha = p.type === 'smoke' ? a * 0.45 : a * 0.75;
        this._blit(this.disc(p.color), p.x - r, p.y - r, r * 2, r * 2);
      } else if (p.type === 'debris') {
        const ab = a > 0.66 ? 1 : a > 0.33 ? 0.66 : 0.33;
        const key = p.color + '|' + ab;
        let d = dmap.get(key);
        if (!d) { d = { col: p.color, a: ab, arr: [] }; dmap.set(key, d); }
        const s = p.size, rA = d.arr;
        rA.push(p.x - s * 0.5, p.y - s * 0.5, s);
      } else if (p.type === 'heal') {
        const sp = this.shapeSprite('plus-' + p.color, 16, 16, c => {
          c.strokeStyle = p.color; c.lineWidth = 2;
          c.beginPath(); c.moveTo(-4, 0); c.lineTo(4, 0); c.moveTo(0, -4); c.lineTo(0, 4); c.stroke();
        });
        const sz = p.size * 2;
        ctx.globalAlpha = a * 0.85;
        this._blit(sp, p.x - sz * 0.5, p.y - sz * 0.5, sz, sz);
      } else if (p.type === 'ghost') {
        this.drawRing(k, ox, oy, p.x, p.y, p.color, p.size, 2, a * 0.5);
      }
    }
    // 碎块按颜色分桶批量画，透明度取桶内均值近似（同颜色碎块寿命接近，视觉无差）
    for (const d of dmap.values()) {
      ctx.fillStyle = d.col; ctx.globalAlpha = d.a;
      const arr = d.arr;
      for (let j = 0; j < arr.length; j += 3) ctx.fillRect(arr[j], arr[j + 1], arr[j + 2], arr[j + 2]);
    }
    ctx.globalAlpha = 1;
    // 2. 叠加发光粒子：火花按「颜色 + 4 档透明度」分桶批量 fillRect（同桶合并为一次 drawRect），
    //    且全部在世界坐标绘制（单一变换），消除上百次 setTransform / fillStyle 切换。
    const buckets = this._sparkBuckets, bmap = new Map();
    for (let i = 0; i < buckets.length; i++) buckets[i].arr.length = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (p.type !== 'spark') continue;
      const a = clamp(p.life / p.max, 0, 1);
      const ab = Math.max(1, Math.min(4, Math.ceil(a * 4)));
      const key = p.color + '|' + ab;
      let b = bmap.get(key);
      if (!b) {
        b = buckets.find(x => x.key === key);
        if (!b) { b = { key, color: p.color, alpha: ab / 4, arr: [] }; buckets.push(b); }
        bmap.set(key, b);
      }
      const sz = p.size * a + 0.8;
      b.arr.push(p.x - sz * 0.5, p.y - sz * 0.5, sz);
    }
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.setTransform(k, 0, 0, k, ox, oy);
    for (let bi = 0; bi < buckets.length; bi++) {
      const b = buckets[bi], arr = b.arr;
      if (!arr.length) continue;
      ctx.fillStyle = b.color;
      ctx.globalAlpha = b.alpha;
      for (let j = 0; j < arr.length; j += 3) ctx.fillRect(arr[j], arr[j + 1], arr[j + 2], arr[j + 2]);
    }
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (p.type === 'flash') {
        const a = clamp(p.life / p.max, 0, 1);
        const sz = p.size * 2;
        ctx.globalAlpha = a * 0.85;
        this._blit(this.glow(p.color), p.x - sz / 2, p.y - sz / 2, sz, sz);
      }
    }
    ctx.restore();
    ctx.setTransform(k, 0, 0, k, ox, oy);
    ctx.globalAlpha = 1;
  }

  drawFloats(game) {
    const ctx = this.ctx;
    ctx.setTransform(this._k, 0, 0, this._k, this._ox, this._oy);
    ctx.textAlign = 'center';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    let lastFont = '';
    for (const f of game.floats) {
      const a = clamp(1 - f.t / f.dur, 0, 1);
      ctx.globalAlpha = Math.min(1, a * 1.5);
      const font = f._font || (f._font = `bold ${f.size}px "Segoe UI", "Microsoft YaHei", sans-serif`);
      if (font !== lastFont) { ctx.font = font; lastFont = font; }
      const y = f.y - f.t * 36;
      ctx.strokeText(f.text, f.x, y);
      ctx.fillStyle = f.color; ctx.fillText(f.text, f.x, y);
    }
    ctx.globalAlpha = 1; ctx.textAlign = 'left';
  }

  // 手动建筑（处决者）状态标识：充能中显示剩余冷却弧与秒数，就绪时显示白色呼吸光
  drawManualState(k, ox, oy, t, now) {
    const ctx = this.ctx;
    ctx.setTransform(k, 0, 0, k, ox + k * t.cx, oy + k * t.cy);
    ctx.globalAlpha = 1;
    if (t.cooldown > 0) {
      ctx.strokeStyle = COLORS.white; ctx.lineWidth = 2; ctx.lineCap = 'butt';
      ctx.beginPath(); ctx.arc(0, 0, 18, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(t.cooldown / (t.stats.cd || 1), 0, 1)); ctx.stroke();
      const s = String(Math.ceil(t.cooldown));
      ctx.font = 'bold 11px "Segoe UI", "Microsoft YaHei", sans-serif'; ctx.textAlign = 'center';
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.75)'; ctx.fillStyle = COLORS.text;
      ctx.strokeText(s, 0, -23); ctx.fillText(s, 0, -23);
      ctx.textAlign = 'left';
    } else {
      const p = 0.5 + 0.5 * Math.sin(now * 5);
      this.drawGlow(0, 0, 40 + p * 10, COLORS.white, 0.3 + p * 0.25);
    }
  }

  // 已选中的处决者：落点瞄准圈。就绪时为白色（超出射程变红）并连线到炮口；充能中只在鼠标旁显示剩余秒数
  drawManualReticle(game, sel, now) {
    const ctx = this.ctx, k = this._k, ox = this._ox, oy = this._oy, m = game.mouse;
    if (sel.cooldown > 0) {
      ctx.setTransform(k, 0, 0, k, ox + k * m.x, oy + k * m.y);
      ctx.globalAlpha = 1;
      const s = `充能 ${Math.ceil(sel.cooldown)}s`;
      ctx.font = 'bold 11px "Segoe UI", "Microsoft YaHei", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.8)'; ctx.fillStyle = COLORS.dim;
      ctx.strokeText(s, 0, -18); ctx.fillText(s, 0, -18);
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      return;
    }
    const inR = sel.inRangePt(m.x, m.y), col = inR ? COLORS.white : COLORS.red;
    if (inR) this.drawLine(k, ox, oy, sel.cx, sel.cy, m.x, m.y, 'rgba(255,255,255,0.3)', 1.2, 1, [6, 6]);
    this.drawRingUnit(k, ox, oy, m.x, m.y, col, 1.5, Math.max(sel.stats.blast, 6), inR ? 0.9 : 0.4);
    ctx.setTransform(k, 0, 0, k, ox + k * m.x, oy + k * m.y);
    ctx.globalAlpha = 1; ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(-16, 0); ctx.lineTo(-6, 0); ctx.moveTo(6, 0); ctx.lineTo(16, 0);
    ctx.moveTo(0, -16); ctx.lineTo(0, -6); ctx.moveTo(0, 6); ctx.lineTo(0, 16);
    ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, 3, 0, TAU); ctx.stroke();
    if (!inR) {
      ctx.font = 'bold 11px "Segoe UI", "Microsoft YaHei", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.strokeText('超出射程', 0, -20); ctx.fillText('超出射程', 0, -20);
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    }
  }

  drawReticle(game, now) {
    if (game.state !== 'playing' || !game.mouse.inside || game.buildType) return;
    // 处决者已选中：显示落点瞄准圈（英雄阵亡时同样可以指挥处决者）
    const sel = game.selected;
    if (sel && !sel.dead && sel.def.manual) {
      this.drawManualReticle(game, sel, now);
      this.ctx.setTransform(this._k, 0, 0, this._k, this._ox, this._oy); this.ctx.globalAlpha = 1;
      return;
    }
    if (!game.hero.alive) return;
    const m = game.mouse;
    let hot = false;
    for (const e of game.enemies) if (!e.dead && dist(e.x, e.y, m.x, m.y) < e.r + 6) { hot = true; break; }
    const col = hot ? COLORS.red : COLORS.cyan;
    const r0 = hot ? 12 : 9;
    const sp = this.shapeSprite('reticle' + col + r0, 40, 40, c => {
      c.strokeStyle = col; c.lineWidth = 1.5;
      c.beginPath(); c.arc(0, 0, r0, 0, TAU); c.stroke();
      for (let i = 0; i < 4; i++) {
        const a = (i * TAU) / 4;
        c.beginPath(); c.moveTo(Math.cos(a) * 12, Math.sin(a) * 12); c.lineTo(Math.cos(a) * 17, Math.sin(a) * 17); c.stroke();
      }
      c.fillStyle = col; c.beginPath(); c.arc(0, 0, 1.5, 0, TAU); c.fill();
    });
    this.drawShape(this._k, this._ox, this._oy, m.x, m.y, sp, now * 2);
    this.ctx.setTransform(this._k, 0, 0, this._k, this._ox, this._oy);
    this.ctx.globalAlpha = 1;
  }

  drawAnnounce(game) {
    const a = game.announce;
    if (!a) return;
    const ctx = this.ctx, t = a.t, d = a.dur;
    const cl = clamp(t < 0.3 ? t / 0.3 : t > d - 0.8 ? (d - t) / 0.8 : 1, 0, 1);
    ctx.save(); ctx.globalAlpha = cl; ctx.textAlign = 'center';
    const y = game.hasLiveBoss ? 156 : 110, hw = 280;
    ctx.fillStyle = 'rgba(3,6,18,0.55)'; ctx.fillRect(VIEW_W / 2 - hw, y - 40, hw * 2, 86);
    ctx.fillStyle = withAlpha(a.color, 0.7);
    ctx.fillRect(VIEW_W / 2 - hw, y - 40, hw * 2, 1);
    ctx.fillRect(VIEW_W / 2 - hw, y + 45, hw * 2, 1);
    ctx.globalAlpha = cl * 0.55;
    ctx.drawImage(this.glow(a.color), VIEW_W / 2 - 200, y - 44, 400, 70);
    ctx.globalAlpha = cl;
    ctx.font = 'bold 34px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.fillStyle = a.color;
    ctx.fillText(a.text, VIEW_W / 2, y);
    ctx.font = '14px "Segoe UI", "Microsoft YaHei", sans-serif'; ctx.fillStyle = COLORS.text;
    ctx.fillText(a.sub, VIEW_W / 2, y + 28);
    ctx.restore();
  }

  // ---------- UI 小图标 ----------
  // 建造栏静态图标转 dataURL 供 <img> 显示：避免约 20 个独立 GPU 画布图层各开一个合成 RenderPass
  iconDataURL(type) {
    this._iconUrls = this._iconUrls || {};
    if (!this._iconUrls[type]) {
      const cv = document.createElement('canvas');
      cv.width = 40; cv.height = 40;
      this.drawIcon(cv, type);
      this._iconUrls[type] = cv.toDataURL();
    }
    return this._iconUrls[type];
  }

  drawIcon(canvas, type) {
    const c = canvas.getContext('2d');
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.save(); c.translate(canvas.width / 2, canvas.height / 2 + (type === 'wall' ? 0 : 1)); c.scale(1.1, 1.1);
    drawTowerBody(c, type, { angle: -Math.PI / 4, anim: 1.3, lvl: 1, pool: 1, poolMax: 1 }, 0);
    c.restore();
  }

  drawHeroIcon(canvas) {
    const c = canvas.getContext('2d');
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.save(); c.translate(canvas.width / 2, canvas.height / 2); c.scale(1.1, 1.1); c.rotate(-Math.PI / 4);
    c.drawImage(this.glow(COLORS.cyan), -20, -20, 40, 40);
    c.fillStyle = '#0b2a3a'; c.strokeStyle = COLORS.cyan; c.lineWidth = 2;
    c.beginPath(); c.arc(0, 0, 11, 0, TAU); c.fill(); c.stroke();
    c.fillStyle = COLORS.cyan; c.beginPath(); c.moveTo(18, 0); c.lineTo(5, -6); c.lineTo(5, 6); c.closePath(); c.fill();
    c.fillStyle = COLORS.white; c.beginPath(); c.arc(0, 0, 4, 0, TAU); c.fill();
    c.restore();
  }

  drawBossIcon(canvas, now = 0) {
    const c = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    c.clearRect(0, 0, w, h);
    c.save(); c.translate(w / 2, h / 2);
    const col = '#ff2255';
    c.drawImage(this.glow(col), -w * 0.65, -h * 0.65, w * 1.3, h * 1.3);
    c.fillStyle = '#2a0714';
    polyPath(c, 6, w * 0.34, Math.PI / 6);
    c.fill();
    c.lineWidth = 2.2; c.strokeStyle = col; c.stroke();
    c.save();
    c.rotate(-now * 1.1);
    c.setLineDash([4, 4]); c.lineWidth = 1.4; c.strokeStyle = withAlpha(col, 0.85);
    c.beginPath(); c.arc(0, 0, w * 0.28, 0, TAU); c.stroke();
    c.setLineDash([]);
    c.restore();
    c.fillStyle = '#fff';
    c.beginPath(); c.arc(w * 0.08, 0, 3.2 + Math.sin(now * 7) * 0.5, 0, TAU); c.fill();
    c.restore();
  }
}
