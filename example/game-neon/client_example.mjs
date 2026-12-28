// 霓虹堡垒 Node.js 控制脚本示例（Node 18+ 自带 fetch）
// 用法：先运行 node game-bridge.mjs，并打开游戏网页，再运行 node client_example.mjs
const BASE = 'http://127.0.0.1:35600';

export async function cmd(action, params = {}) {
  const res = await fetch(`${BASE}/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...params }),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || (data.result && data.result.reason) || 'command failed');
  return data.result;
}

export async function state(opts = {}) {
  const q = new URLSearchParams(opts).toString();
  const res = await fetch(`${BASE}/state${q ? '?' + q : ''}`);
  return (await res.json()).state;
}

export async function waitReady(timeoutMs = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const h = await (await fetch(`${BASE}/health`)).json();
      if (h.online) return true;
    } catch {}
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error('等待游戏页面连接超时');
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('client_example.mjs')) {
  await waitReady();
  await cmd('startLevel', { level: 0 });
  console.log(await cmd('build', { type: 'pulse', gx: 12, gy: 12 }));
  console.log(await cmd('moveTo', { gx: 14, gy: 12 }));
  await cmd('nextWave');
  for (let i = 0; i < 10; i++) {
    const s = await state({ detail: 0 });
    console.log(`t=${s.time}s wave=${s.wave.idx} energy=${s.energy} core=${s.core.hp}/${s.core.maxHp} enemies=${s.counts.enemies}`);
    await new Promise(r => setTimeout(r, 1000));
  }
}
