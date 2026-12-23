type WebkitWindow = Window & {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
};

function resolveAudioContextConstructor(): typeof AudioContext | undefined {
  if (typeof window === 'undefined') return undefined;
  const win = window as WebkitWindow;
  return win.AudioContext || win.webkitAudioContext;
}

const SFX_STORAGE_KEY = 'cw_sfx_enabled';

function readPersistedSfxEnabled(): boolean {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) {
      return false;
    }
    const storage = globalThis.localStorage;
    return storage?.getItem(SFX_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function writePersistedSfxEnabled(enabled: boolean): void {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) {
      return;
    }
    const storage = globalThis.localStorage;
    if (!storage) return;
    if (!enabled && storage.getItem(SFX_STORAGE_KEY) === null) {
      return;
    }
    storage.setItem(SFX_STORAGE_KEY, String(enabled));
  } catch {
    // Ignore storage unavailability / quota errors
  }
}

export class SoundEngine {
  private enabled: boolean;
  private ctx: AudioContext | null = null;

  constructor() {
    this.enabled = readPersistedSfxEnabled();
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(next: boolean): boolean {
    this.enabled = Boolean(next);
    writePersistedSfxEnabled(this.enabled);
    return this.enabled;
  }

  public toggle(): boolean {
    return this.setEnabled(!this.enabled);
  }

  private ensureContext(): AudioContext | null {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AudioCtx = resolveAudioContextConstructor();
      if (!AudioCtx) return null;
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }

    if (this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
      try {
        void this.ctx.resume();
      } catch {
        // Ignore autoplay resume errors
      }
    }
    return this.ctx;
  }

  /**
   * Wooden piece snap: triangle thud (190Hz -> 55Hz) + bandpass noise click (1400Hz).
   */
  public playPieceSnap(): boolean {
    const ctx = this.ensureContext();
    if (!ctx) return false;

    try {
      const now = ctx.currentTime;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(55, now + 0.055);
      gain.gain.setValueAtTime(0.35, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.065);

      const sampleRate = ctx.sampleRate || 44100;
      const bufferSize = Math.max(1, Math.floor(sampleRate * 0.02));
      const buffer = ctx.createBuffer(1, bufferSize, sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.25));
      }

      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1400;
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.25, now);
      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(ctx.destination);
      noise.start(now);

      return true;
    } catch {
      return false;
    }
  }

  /**
   * Crisp digital clock tick: square oscillator at 1100Hz for 35ms.
   */
  public playClockTick(): boolean {
    const ctx = this.ensureContext();
    if (!ctx) return false;

    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(1100, now);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.035);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Urgent <10s low-time double beep (880Hz + 1320Hz square/sawtooth pulse).
   */
  public playLowTimeWarning(): boolean {
    const ctx = this.ensureContext();
    if (!ctx) return false;

    try {
      const now = ctx.currentTime;
      const pulses: Array<{ offset: number; freq: number; type: OscillatorType }> = [
        { offset: 0, freq: 880, type: 'square' },
        { offset: 0.11, freq: 1320, type: 'sawtooth' },
      ];

      for (const pulse of pulses) {
        const start = now + pulse.offset;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = pulse.type;
        osc.frequency.setValueAtTime(pulse.freq, start);
        gain.gain.setValueAtTime(0.12, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.08);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.085);
      }

      return true;
    } catch {
      return false;
    }
  }

  /**
   * Ascending brutalist arpeggio cadence (C5 -> E5 -> G5 -> C6) staggered over ~320ms for Archetype Reveal.
   */
  public playRevealCadence(): boolean {
    const ctx = this.ensureContext();
    if (!ctx) return false;

    try {
      const now = ctx.currentTime;
      const notes = [523.25, 659.25, 783.99, 1046.5]; // C5, E5, G5, C6
      const stepSec = 0.08;

      notes.forEach((freq, idx) => {
        const start = now + idx * stepSec;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = idx === notes.length - 1 ? 'triangle' : 'square';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(idx === notes.length - 1 ? 0.16 : 0.1, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.14);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.15);
      });

      return true;
    } catch {
      return false;
    }
  }

  /**
   * Bright two-note victory chime.
   */
  public playWinChime(): boolean {
    const ctx = this.ensureContext();
    if (!ctx) return false;

    try {
      const now = ctx.currentTime;
      const notes = [587.33, 880]; // D5 -> A5
      notes.forEach((freq, idx) => {
        const start = now + idx * 0.075;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.16, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.14);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.15);
      });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Low resonant defeat thud.
   */
  public playLossThud(): boolean {
    const ctx = this.ensureContext();
    if (!ctx) return false;

    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.18);
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.2);
      return true;
    } catch {
      return false;
    }
  }

  public dispose(): void {
    if (!this.ctx) return;
    try {
      if (typeof this.ctx.close === 'function') {
        void this.ctx.close();
      }
    } catch {
      // Ignore close errors
    } finally {
      this.ctx = null;
    }
  }
}

export const sfx = new SoundEngine();
