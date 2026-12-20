/**
 * Zero-dependency Web Audio API sound synthesizer for Quai Central.
 * Generates warm station chimes, boarding tones, ticket punches, and whistles.
 */
export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.unlocked = false;
  }

  unlock() {
    if (this.unlocked && this.ctx && this.ctx.state === 'running') return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!this.ctx) {
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
      this.unlocked = true;
    } catch {
      // Audio unavailable
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
  }

  toggleMute() {
    this.muted = !this.muted;
    if (!this.muted) {
      this.unlock();
      this.playTap();
    }
    return this.muted;
  }

  _tone(freq, startOffset, duration, { type = 'sine', gain = 0.12, endFreq = null } = {}) {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime + startOffset;
    const osc = this.ctx.createOscillator();
    const amp = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }

    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(gain, now + 0.012);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(amp);
    amp.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  _noise(startOffset, duration, { filterFreq = 1200, gain = 0.06 } = {}) {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime + startOffset;
    const sampleCount = Math.floor(this.ctx.sampleRate * duration);
    const buffer = this.ctx.createBuffer(1, sampleCount, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(filterFreq, now);
    filter.Q.setValueAtTime(1.5, now);

    const amp = this.ctx.createGain();
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(gain, now + 0.03);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter);
    filter.connect(amp);
    amp.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + duration + 0.02);
  }

  /** Classic European station 4-note chime */
  playStationChime() {
    this.unlock();
    const notes = [523.25, 659.25, 587.33, 783.99]; // C5 E5 D5 G5
    notes.forEach((n, idx) => {
      this._tone(n, idx * 0.14, 0.36, { type: 'triangle', gain: 0.11 });
      this._tone(n * 2, idx * 0.14, 0.22, { type: 'sine', gain: 0.03 });
    });
  }

  /** Ticket punch / validate */
  playTicketPunch() {
    this.unlock();
    this._tone(920, 0, 0.06, { type: 'square', gain: 0.05, endFreq: 480 });
    this._tone(1174.66, 0.04, 0.14, { type: 'triangle', gain: 0.1 });
  }

  /** Ascending musical blip as passengers fill a train */
  playBoard(filledRatio = 0.5, isVip = false) {
    this.unlock();
    const scale = [392.0, 440.0, 493.88, 523.25, 587.33, 659.25, 783.99, 880.0];
    const idx = Math.min(scale.length - 1, Math.floor(filledRatio * scale.length));
    const base = scale[idx];
    this._tone(base, 0, 0.16, { type: 'triangle', gain: 0.1 });
    if (isVip) {
      this._tone(base * 1.5, 0.06, 0.22, { type: 'sine', gain: 0.09 });
    }
  }

  /** Train full celebration triad */
  playTrainFull() {
    this.unlock();
    this._tone(523.25, 0, 0.18, { type: 'triangle', gain: 0.1 });
    this._tone(659.25, 0.07, 0.18, { type: 'triangle', gain: 0.1 });
    this._tone(783.99, 0.14, 0.32, { type: 'triangle', gain: 0.12 });
    this._tone(1046.5, 0.2, 0.36, { type: 'sine', gain: 0.08 });
  }

  /** Departure whistle + gentle air brake release */
  playDepart(wasFull = false) {
    this.unlock();
    this._noise(0, 0.24, { filterFreq: 1800, gain: 0.05 });
    const f1 = wasFull ? 659.25 : 587.33;
    const f2 = wasFull ? 830.61 : 739.99;
    this._tone(f1, 0.03, 0.3, { type: 'sine', gain: 0.09 });
    this._tone(f2, 0.03, 0.3, { type: 'triangle', gain: 0.06 });
  }

  /** Train braking arrival hiss */
  playArrive() {
    this.unlock();
    this._noise(0, 0.2, { filterFreq: 950, gain: 0.035 });
    this._tone(240, 0.05, 0.14, { type: 'sine', gain: 0.045, endFreq: 180 });
  }

  /** Subtle UI tap */
  playTap() {
    this.unlock();
    this._tone(640, 0, 0.06, { type: 'sine', gain: 0.06, endFreq: 760 });
  }

  /** Wrong line / blocked action */
  playError() {
    this.unlock();
    this._tone(190, 0, 0.14, { type: 'sawtooth', gain: 0.06, endFreq: 135 });
  }

  /** Incident repair tap / complete */
  playRepair(done = false) {
    this.unlock();
    if (done) {
      this._tone(587.33, 0, 0.12, { type: 'triangle', gain: 0.1 });
      this._tone(880, 0.08, 0.2, { type: 'triangle', gain: 0.11 });
    } else {
      this._tone(420, 0, 0.08, { type: 'square', gain: 0.05, endFreq: 560 });
    }
  }

  /** Angry passenger leaves */
  playLifeLost() {
    this.unlock();
    this._tone(310, 0, 0.22, { type: 'sawtooth', gain: 0.08, endFreq: 210 });
    this._tone(210, 0.16, 0.3, { type: 'sawtooth', gain: 0.07, endFreq: 140 });
  }

  /** Upgrade purchased */
  playUpgrade() {
    this.unlock();
    [440, 554.37, 659.25, 880].forEach((f, i) => {
      this._tone(f, i * 0.055, 0.2, { type: 'triangle', gain: 0.1 });
    });
  }
}
