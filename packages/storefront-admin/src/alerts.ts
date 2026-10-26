// Order alerts: a two-tone beep via WebAudio, and a loop that repeats until someone acknowledges.
// WebAudio is not a restricted API here; it needs a user gesture to start ("Enable alerts"), which the callers provide.

export function beep(ctx: AudioContext | null): void {
  if (!ctx) return;
  const t = ctx.currentTime;
  [880, 660].forEach((f, n) => {
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
    g.gain.setValueAtTime(0.0001, t + n * 0.25); g.gain.exponentialRampToValueAtTime(0.4, t + n * 0.25 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + n * 0.25 + 0.22);
    o.start(t + n * 0.25); o.stop(t + n * 0.25 + 0.24);
  });
}

/** Repeats `fire` every `everyMs` until stop(). start() while running is a no-op, so many new orders still make one loop. */
export class AlertLoop {
  private timer: ReturnType<typeof setInterval> | null = null;
  constructor(private fire: () => void, private everyMs = 4000) {}
  start(): void { if (this.timer) return; this.fire(); this.timer = setInterval(this.fire, this.everyMs); }
  stop(): void { if (this.timer) { clearInterval(this.timer); this.timer = null; } }
  get running(): boolean { return this.timer !== null; }
}
