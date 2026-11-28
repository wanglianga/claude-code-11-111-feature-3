import { FixtureState } from './types';

/** 非负四舍五入（0.5 向上）；本系统所有插值与总控取整均用它 */
export function roundHalfUp(x: number): number {
  return Math.floor(x + 0.5);
}

/**
 * 一次调用的过渡：目标在调用时刻固定（之后的编辑不影响本次过渡）。
 * from 为调用那一刻的实际输出（可能是上一段过渡的中途值），
 * 绝不是上一条提示的目标值。
 */
export interface Transition {
  cueId: string;
  cueName: string;
  startMs: number;
  durationMs: number;
  from: Record<string, FixtureState>;
  to: Record<string, FixtureState>;
}

export function transitionProgress(t: Transition, nowMs: number): number {
  if (t.durationMs <= 0) return 1;
  return Math.min(1, Math.max(0, (nowMs - t.startMs) / t.durationMs));
}

/** 按毫秒渐变时长，从 from 逐属性线性插值到 to，非负四舍五入 */
export function sampleTransition(
  t: Transition,
  nowMs: number,
): { state: Record<string, FixtureState>; progress: number; done: boolean } {
  const p = transitionProgress(t, nowMs);
  const state: Record<string, FixtureState> = {};
  for (const fid of Object.keys(t.to)) {
    const a = t.from[fid] ?? { intensity: 0, r: 0, g: 0, b: 0 };
    const b = t.to[fid];
    state[fid] = {
      intensity: roundHalfUp(a.intensity + (b.intensity - a.intensity) * p),
      r: roundHalfUp(a.r + (b.r - a.r) * p),
      g: roundHalfUp(a.g + (b.g - a.g) * p),
      b: roundHalfUp(a.b + (b.b - a.b) * p),
    };
  }
  return { state, progress: p, done: p >= 1 };
}

/** 总控：只把最终亮度乘 0–1 再取整，不改颜色，也不改基础值 */
export function applyMaster(base: FixtureState, master: number): FixtureState {
  const m = Math.min(1, Math.max(0, master));
  return { ...base, intensity: roundHalfUp(Math.min(100, Math.max(0, base.intensity * m))) };
}
