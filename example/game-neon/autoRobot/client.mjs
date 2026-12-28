/**
 * 霓虹堡垒桥接 HTTP 客户端（Node 18+ 原生 fetch，带超时 / 重试 / 自动发现）
 */
export class BridgeClient {
  constructor({ baseUrl = 'http://127.0.0.1:35600', timeoutMs = 45000 } = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.timeoutMs = timeoutMs;
    this.reqCount = 0;
    this.failCount = 0;
  }

  static async autoDiscover({ preferred = null, extraUrls = [] } = {}) {
    const candidates = [];
    if (preferred) candidates.push(preferred);
    if (process.env.GAME_BRIDGE_URL) candidates.push(process.env.GAME_BRIDGE_URL);
    candidates.push('http://127.0.0.1:35600', 'http://127.0.0.1:35556', ...extraUrls);

    for (const url of candidates) {
      try {
        const c = new BridgeClient({ baseUrl: url });
        const h = await c.health();
        if (h && h.ok) return c;
      } catch { /* try next */ }
    }
    throw new Error('未找到可用的桥接服务（已尝试 35600 / 35556）。请确认霓虹堡垒已打开且桥接状态为「运行中」，或手动运行 node game-bridge.mjs');
  }

  async _fetch(path, opts = {}, timeoutMs = this.timeoutMs) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(this.baseUrl + path, { ...opts, signal: ctrl.signal });
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch { throw new Error(`桥接返回非 JSON (HTTP ${res.status}): ${text.slice(0, 120)}`); }
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  async health() {
    return this._fetch('/health', {}, 5000);
  }

  async waitOnline(timeoutMs = 60000) {
    const t0 = Date.now();
    let lastInfo = '';
    while (Date.now() - t0 < timeoutMs) {
      try {
        const h = await this.health();
        if (h.online) return h;
        lastInfo = `activeClients=${h.activeClients}, pollingConnections=${h.pollingConnections}`;
      } catch (e) {
        lastInfo = e.message;
      }
      await new Promise(r => setTimeout(r, 1000));
    }
    throw new Error(`等待游戏页面连接桥接超时（${lastInfo}）。请打开霓虹堡垒网页并确认右下角桥接为绿色运行中`);
  }

  async state(opts = {}) {
    const q = new URLSearchParams(opts).toString();
    const data = await this._fetch(`/state${q ? '?' + q : ''}`, {}, 15000);
    if (!data.state) throw new Error('桥接尚未收到页面状态上报，请稍候重试');
    return data.state;
  }

  /** 执行单条指令；业务失败（result.ok === false）默认不抛异常，由调用方判断 */
  async cmd(action, params = {}, opts = {}) {
    this.reqCount++;
    const payload = { action, ...(params || {}), timeoutMs: opts.timeoutMs || this.timeoutMs };
    let lastErr = null;
    for (let attempt = 0; attempt < (opts.retries ?? 2) + 1; attempt++) {
      try {
        const data = await this._fetch('/command', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }, (opts.timeoutMs || this.timeoutMs) + 5000);
        if (!data.ok) throw new Error(data.error || 'command failed');
        return data.result;
      } catch (e) {
        lastErr = e;
        this.failCount++;
        await new Promise(r => setTimeout(r, 300 * (attempt + 1)));
      }
    }
    throw new Error(`指令 ${action} 失败: ${lastErr && lastErr.message}`);
  }

  /** 批量顺序执行（单次 HTTP + 页面内串行执行，避免多次往返延迟） */
  async batch(actions, { stopOnError = false, timeoutMs } = {}) {
    if (!actions || !actions.length) return { count: 0, results: [] };
    return this.cmd('batch', { actions, stopOnError }, { timeoutMs: timeoutMs || this.timeoutMs });
  }

  /** 执行页面内 JS 表达式（作用域含 game, api, TOWERS, ENEMIES, LEVELS） */
  exec(code, opts = {}) {
    return this.cmd('exec', { code }, opts);
  }
}
