/**
 * 模拟时钟：屏幕舞台只受它控制，与真实时间解耦。
 * 播放时按真实帧间隔 × 速度推进；也可步进、定位、归零。
 */
export class SimClock {
  nowMs = 0;
  playing = false;
  speed = 1;
  private lastReal: number | null = null;

  play(): void {
    if (this.playing) return;
    this.playing = true;
    this.lastReal = null;
  }

  pause(): void {
    this.playing = false;
    this.lastReal = null;
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  /** 用真实帧时间推进模拟时钟；返回本次是否推进了 */
  advance(realNow: number): boolean {
    if (!this.playing) return false;
    if (this.lastReal === null) {
      this.lastReal = realNow;
      return false;
    }
    const dt = (realNow - this.lastReal) * this.speed;
    this.lastReal = realNow;
    if (dt <= 0) return false;
    this.nowMs += dt;
    return true;
  }

  step(ms: number): void {
    this.nowMs += Math.max(0, ms);
  }

  seek(ms: number): void {
    this.nowMs = Math.max(0, ms);
  }
}

export function formatMs(ms: number): string {
  const t = Math.max(0, Math.round(ms));
  const m = Math.floor(t / 60000);
  const s = Math.floor((t % 60000) / 1000);
  const x = t % 1000;
  const pad = (n: number, l: number) => String(n).padStart(l, '0');
  return `${pad(m, 2)}:${pad(s, 2)}.${pad(x, 3)}`;
}
