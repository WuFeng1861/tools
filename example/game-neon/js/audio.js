'use strict';

// ===================== WebAudio 合成音效 + 程序化背景音乐 =====================
const SFX = {
  ctx: null, master: null, sfxGain: null, musicGain: null, noiseBuf: null,
  soundOn: true, musicOn: true,
  _timer: null, _nextTime: 0, _step: 0, _last: {},

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.7;
      this.master.connect(this.ctx.destination);
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.connect(this.master);
      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = this.musicOn ? 0.3 : 0;
      this.musicGain.connect(this.master);
      const len = this.ctx.sampleRate;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.startMusic();
    } catch (e) {
      console.warn('音频初始化失败', e);
    }
  },

  // 单个音符：{f, f1, type, dur, vol, delay, attack}
  tone(o) {
    if (!this.ctx || !this.soundOn) return;
    const c = this.ctx;
    const t0 = c.currentTime + (o.delay || 0);
    const osc = c.createOscillator();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.f, t0);
    if (o.f1) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.f1), t0 + o.dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(o.vol == null ? 0.2 : o.vol, t0 + (o.attack == null ? 0.005 : o.attack));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(t0);
    osc.stop(t0 + o.dur + 0.05);
  },

  // 噪声：{dur, vol, delay, type, f, f1, q}
  noise(o) {
    if (!this.ctx || !this.soundOn) return;
    const c = this.ctx;
    const t0 = c.currentTime + (o.delay || 0);
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = c.createBiquadFilter();
    f.type = o.type || 'lowpass';
    f.frequency.setValueAtTime(o.f || 1000, t0);
    if (o.f1) f.frequency.exponentialRampToValueAtTime(o.f1, t0 + o.dur);
    f.Q.value = o.q || 0.8;
    const g = c.createGain();
    g.gain.setValueAtTime(o.vol == null ? 0.2 : o.vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
    src.connect(f); f.connect(g); g.connect(this.sfxGain);
    src.start(t0);
    src.stop(t0 + o.dur + 0.05);
  },

  _gap(name, ms) {
    const now = performance.now();
    if (this._last[name] && now - this._last[name] < ms) return false;
    this._last[name] = now;
    return true;
  },

  play(name) {
    if (!this.ctx || !this.soundOn) return;
    switch (name) {
      case 'shoot':
        if (!this._gap(name, 70)) return;
        this.tone({ f: rand(800, 1000), f1: 260, type: 'square', dur: 0.07, vol: 0.05 });
        break;
      case 'tshoot':
        if (!this._gap(name, 90)) return;
        this.tone({ f: 520, f1: 180, type: 'triangle', dur: 0.09, vol: 0.08 });
        break;
      case 'kill':
        if (!this._gap(name, 70)) return;
        this.tone({ f: 420, f1: 70, type: 'sawtooth', dur: 0.14, vol: 0.09 });
        this.noise({ type: 'highpass', f: 2500, dur: 0.08, vol: 0.07 });
        break;
      case 'explode':
        if (!this._gap(name, 60)) return;
        this.noise({ type: 'lowpass', f: 1200, f1: 90, dur: 0.45, vol: 0.35 });
        this.tone({ f: 130, f1: 28, type: 'sine', dur: 0.4, vol: 0.4 });
        break;
      case 'build':
        this.tone({ f: 300, f1: 900, type: 'triangle', dur: 0.15, vol: 0.18 });
        this.tone({ f: 1200, type: 'sine', dur: 0.12, vol: 0.12, delay: 0.12 });
        break;
      case 'upgrade':
        [600, 900, 1350].forEach((f, i) => this.tone({ f, type: 'triangle', dur: 0.14, vol: 0.16, delay: i * 0.08 }));
        break;
      case 'sell':
        this.tone({ f: 700, f1: 180, type: 'triangle', dur: 0.22, vol: 0.14 });
        break;
      case 'wave':
        this.tone({ f: 220, type: 'sawtooth', dur: 0.28, vol: 0.16 });
        this.tone({ f: 220, type: 'sawtooth', dur: 0.28, vol: 0.16, delay: 0.35 });
        this.tone({ f: 330, type: 'sawtooth', dur: 0.5, vol: 0.16, delay: 0.7 });
        break;
      case 'leak':
        this.tone({ f: 90, f1: 36, type: 'sine', dur: 0.5, vol: 0.5 });
        this.noise({ type: 'lowpass', f: 500, dur: 0.3, vol: 0.25 });
        break;
      case 'hurt':
        this.tone({ f: 200, f1: 80, type: 'square', dur: 0.15, vol: 0.16 });
        break;
      case 'dash':
        this.noise({ type: 'bandpass', f: 700, f1: 3200, dur: 0.22, vol: 0.2, q: 1.5 });
        break;
      case 'nova':
        this.tone({ f: 180, f1: 1400, type: 'sawtooth', dur: 0.45, vol: 0.2 });
        this.noise({ type: 'highpass', f: 800, dur: 0.35, vol: 0.15 });
        break;
      case 'tesla':
        if (!this._gap(name, 80)) return;
        this.noise({ type: 'highpass', f: 2500, dur: 0.12, vol: 0.16 });
        this.tone({ f: 1900, f1: 300, type: 'square', dur: 0.1, vol: 0.08 });
        break;
      case 'missile':
        if (!this._gap(name, 120)) return;
        this.noise({ type: 'lowpass', f: 2200, f1: 300, dur: 0.5, vol: 0.14 });
        break;
      case 'laser':
        if (!this._gap(name, 80)) return;
        this.tone({ f: 1400, f1: 900, type: 'sine', dur: 0.2, vol: 0.09 });
        break;
      case 'emp':
        this.tone({ f: 420, f1: 50, type: 'square', dur: 0.3, vol: 0.16 });
        this.noise({ type: 'bandpass', f: 3000, dur: 0.15, vol: 0.12 });
        break;
      case 'gravity':
        this.tone({ f: 50, f1: 260, type: 'sine', dur: 0.45, vol: 0.25 });
        break;
      case 'shield':
        if (!this._gap(name, 100)) return;
        this.tone({ f: 520, f1: 780, type: 'sine', dur: 0.12, vol: 0.1 });
        break;
      case 'error':
        this.tone({ f: 170, type: 'square', dur: 0.1, vol: 0.12 });
        this.tone({ f: 150, type: 'square', dur: 0.12, vol: 0.12, delay: 0.11 });
        break;
      case 'heroDown':
        this.tone({ f: 500, f1: 50, type: 'sawtooth', dur: 0.8, vol: 0.25 });
        this.noise({ type: 'lowpass', f: 1500, f1: 100, dur: 0.6, vol: 0.3 });
        break;
      case 'heroUp':
        [500, 750, 1000, 1500].forEach((f, i) => this.tone({ f, type: 'square', dur: 0.12, vol: 0.1, delay: i * 0.07 }));
        break;
      case 'click':
        this.tone({ f: 900, type: 'sine', dur: 0.05, vol: 0.08 });
        break;
      case 'rift':
        if (!this._gap(name, 90)) return;
        this.tone({ f: 1800, f1: 400, type: 'sawtooth', dur: 0.14, vol: 0.08 });
        break;
      case 'execute':
        if (!this._gap(name, 60)) return;
        this.noise({ type: 'highpass', f: 1800, dur: 0.18, vol: 0.22 });
        this.tone({ f: 240, f1: 40, type: 'square', dur: 0.3, vol: 0.22 });
        break;
      case 'nuke':
        this.noise({ type: 'lowpass', f: 2400, f1: 60, dur: 0.9, vol: 0.5 });
        this.tone({ f: 90, f1: 24, type: 'sine', dur: 0.8, vol: 0.5 });
        break;
      case 'mine':
        if (!this._gap(name, 80)) return;
        this.noise({ type: 'lowpass', f: 1600, f1: 120, dur: 0.4, vol: 0.32 });
        this.tone({ f: 160, f1: 40, type: 'triangle', dur: 0.3, vol: 0.3 });
        break;
      case 'arm':
        this.tone({ f: 880, f1: 1320, type: 'sine', dur: 0.1, vol: 0.08 });
        break;
      case 'elite':
        if (!this._gap(name, 400)) return;
        this.tone({ f: 150, type: 'sawtooth', dur: 0.4, vol: 0.12 });
        this.tone({ f: 225, type: 'sawtooth', dur: 0.4, vol: 0.12, delay: 0.2 });
        break;
      case 'victory':
        [523, 659, 784, 1046, 1318].forEach((f, i) => this.tone({ f, type: 'triangle', dur: 0.4, vol: 0.2, delay: i * 0.14 }));
        break;
      case 'defeat':
        [440, 349, 293, 220].forEach((f, i) => this.tone({ f, f1: f * 0.8, type: 'sawtooth', dur: 0.5, vol: 0.16, delay: i * 0.25 }));
        break;
      default:
        break;
    }
  },

  toggleSound() {
    this.soundOn = !this.soundOn;
    if (this.sfxGain) this.sfxGain.gain.value = this.soundOn ? 1 : 0;
    return this.soundOn;
  },
  // 一键开关全部声音
  setAll(on) {
    this.soundOn = on; this.musicOn = on;
    if (this.sfxGain) this.sfxGain.gain.value = on ? 1 : 0;
    if (this.musicGain) this.musicGain.gain.value = on ? 0.3 : 0;
  },

  toggleMusic() {
    this.musicOn = !this.musicOn;
    if (this.musicGain) this.musicGain.gain.value = this.musicOn ? 0.3 : 0;
    return this.musicOn;
  },

  // ---------- 背景音乐：合成器波浪循环 ----------
  _mtone(f, type, dur, vol, t0, cutoff) {
    const c = this.ctx;
    const osc = c.createOscillator();
    osc.type = type;
    osc.frequency.value = f;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    let node = osc;
    if (cutoff) {
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = cutoff;
      osc.connect(lp);
      node = lp;
    }
    node.connect(g);
    g.connect(this.musicGain);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  },
  _mnoise(f, dur, vol, t0) {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    const hp = c.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = f;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(hp); hp.connect(g); g.connect(this.musicGain);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  },
  _schedule(step, t) {
    const BPM = 112, STEP = 60 / BPM / 4;
    const bar = Math.floor(step / 16) % 4, s = step % 16;
    const roots = [110, 87.31, 130.81, 98]; // Am F C G
    const minor = bar === 0;
    const root = roots[bar];
    const tones = minor ? [0, 3, 7, 12, 15, 19] : [0, 4, 7, 12, 16, 19];
    // 低音
    if ([0, 3, 6, 8, 11, 14].includes(s)) {
      const f = s === 11 ? root * 1.5 : root;
      this._mtone(f, 'square', STEP * 0.9, 0.11, t, 420);
    }
    // 琶音
    const arp = [0, 1, 2, 3, 4, 5, 4, 3, 2, 1, 0, 1, 2, 3, 4, 2][s];
    const af = root * 2 * Math.pow(2, tones[arp] / 12);
    this._mtone(af, 'triangle', STEP * 0.8, 0.07, t);
    this._mtone(af, 'triangle', STEP * 0.8, 0.025, t + STEP * 1.5);
    // 铺底和弦
    if (s === 0) {
      const third = minor ? 3 : 4;
      [0, third, 7].forEach(semi => {
        const f = root * Math.pow(2, semi / 12);
        this._mtone(f, 'sawtooth', STEP * 16, 0.018, t, 520);
        this._mtone(f * 1.004, 'sawtooth', STEP * 16, 0.018, t, 520);
      });
    }
    // 鼓
    if (s % 4 === 0) this._mtone(150, 'sine', 0.18, 0.35, t);
    if (s % 4 === 2) this._mnoise(6000, 0.05, 0.04, t);
  },
  startMusic() {
    if (this._timer) return;
    const BPM = 112, STEP = 60 / BPM / 4;
    this._nextTime = this.ctx.currentTime + 0.1;
    this._timer = setInterval(() => {
      if (!this.ctx) return;
      if (this.ctx.state !== 'running') return;
      while (this._nextTime < this.ctx.currentTime + 0.3) {
        if (this.musicOn) this._schedule(this._step, this._nextTime);
        this._nextTime += STEP;
        this._step++;
      }
    }, 80);
  },
};
