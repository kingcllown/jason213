class DiscoveryAlarmEngine {
  private ctx: AudioContext | null = null;
  private isPlaying = false;
  private lastPlayedBySignature = new Map<string, number>();
  private lastGlobalPlayAt = 0;
  private readonly SIGNATURE_COOLDOWN_MS = 45_000;
  private readonly GLOBAL_COOLDOWN_MS = 4_000;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    return this.ctx;
  }

  public async unlock(): Promise<boolean> {
    try {
      const ctx = this.ensureContext();
      if (!ctx) return false;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      return ctx.state === 'running';
    } catch {
      return false;
    }
  }

  public canTriggerForSignature(signature: string): boolean {
    const now = Date.now();
    if (now - this.lastGlobalPlayAt < this.GLOBAL_COOLDOWN_MS) {
      return false;
    }
    const prev = this.lastPlayedBySignature.get(signature);
    if (prev && now - prev < this.SIGNATURE_COOLDOWN_MS) {
      return false;
    }
    return true;
  }

  public async triggerFiveBeepDiscoveryAlarm(options: {
    enabled: boolean;
    volume: number;
    signature: string;
    force?: boolean;
  }): Promise<{ played: boolean; reason?: string }> {
    if (!options.enabled) {
      return { played: false, reason: 'Alarm muted in settings' };
    }
    if (!options.force && !this.canTriggerForSignature(options.signature)) {
      return { played: false, reason: 'Duplicate cooldown active' };
    }
    if (this.isPlaying) {
      return { played: false, reason: 'Alarm already sounding' };
    }

    try {
      const ctx = this.ensureContext();
      if (!ctx) {
        return { played: false, reason: 'Web Audio API unavailable' };
      }
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => undefined);
      }
      if (ctx.state !== 'running') {
        return { played: false, reason: 'Audio blocked by OS/browser policy' };
      }

      const clampedVol = Math.max(0.02, Math.min(1, options.volume));
      const now = ctx.currentTime;
      const beepDuration = 0.085;
      const gapDuration = 0.075;
      const step = beepDuration + gapDuration;
      const totalBeeps = 5;

      this.isPlaying = true;
      this.lastGlobalPlayAt = Date.now();
      this.lastPlayedBySignature.set(options.signature, this.lastGlobalPlayAt);

      // Prune stale signatures
      if (this.lastPlayedBySignature.size > 100) {
        const cutoff = this.lastGlobalPlayAt - this.SIGNATURE_COOLDOWN_MS;
        for (const [k, ts] of this.lastPlayedBySignature.entries()) {
          if (ts < cutoff) this.lastPlayedBySignature.delete(k);
        }
      }

      for (let i = 0; i < totalBeeps; i++) {
        const start = now + i * step;
        const end = start + beepDuration;

        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        // Crisp two-tone harmonic step on 5th beep for unmistakable field alert
        osc.frequency.setValueAtTime(i === 4 ? 1980 : 1620, start);

        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(clampedVol * 0.45, start + 0.012);
        gain.gain.setValueAtTime(clampedVol * 0.45, end - 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, end);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(end + 0.01);
      }

      setTimeout(() => {
        this.isPlaying = false;
      }, Math.ceil(totalBeeps * step * 1000) + 120);

      return { played: true };
    } catch {
      this.isPlaying = false;
      return { played: false, reason: 'OS audio policy prevented playback' };
    }
  }
}

export const discoveryAlarm = new DiscoveryAlarmEngine();
