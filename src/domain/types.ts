/** 每灯 4 个独立整数属性：亮度 0–100，RGB 各 0–255，初始均为 0 */
import type { CalibrationMatrix, RGB, RgbwObjective } from './rgbw';

export type AttrKey = 'intensity' | 'r' | 'g' | 'b';
export const ATTRS: readonly AttrKey[] = ['intensity', 'r', 'g', 'b'] as const;
export const ATTR_LABEL: Record<AttrKey, string> = { intensity: '亮度', r: 'R', g: 'G', b: 'B' };
export const ATTR_MAX: Record<AttrKey, number> = { intensity: 100, r: 255, g: 255, b: 255 };

export interface FixtureState {
  intensity: number;
  r: number;
  g: number;
  b: number;
}

export function zeroState(): FixtureState {
  return { intensity: 0, r: 0, g: 0, b: 0 };
}

/** 虚构灯具（不连接真实设备）；x 为舞台横向位置 0–1 */
export interface Fixture {
  id: string;
  name: string;
  model: string;
  x: number;
}

/** 提示只写改动：fixtureId -> 部分属性；缺省 = 继承最近明确值；显式 0 = 关闭/清除 */
export type CueChanges = Record<string, Partial<Record<AttrKey, number>>>;

export interface Cue {
  id: string;
  name: string;
  /** 调用时的渐变时长（毫秒），0 = 瞬时跳转 */
  fadeMs: number;
  changes: CueChanges;
}

/** 每个属性值的继承来源：初始 0，或某条提示的显式设置 */
export type AttrSource =
  | { kind: 'initial' }
  | { kind: 'cue'; cueId: string; cueIndex: number; cueName: string };

/** 一条提示的完整解析结果（任意跳转的目标必须等于从初始逐条应用所得） */
export interface ResolvedCue {
  cueIndex: number;
  cueId: string;
  cueName: string;
  state: Record<string, FixtureState>;
  sources: Record<string, Record<AttrKey, AttrSource>>;
}

export type EngineKind = 'expanded' | 'sparse';

export interface Project {
  id: string;
  name: string;
  fixtures: Fixture[];
  cues: Cue[];
  engineKind: EngineKind;
  /** 总控 0–1，只缩放最终亮度 */
  master: number;
  simTimeMs: number;
  /** RGBW 四路模拟子系统配置（纯本地、虚构三分量，不声称真实色度/功耗标定） */
  rgbw: RgbwConfig;
}

/** RGBW 子系统：当前生效校准、待验证校准、逻辑目标与控制目标都随工程持久化 */
export interface RgbwConfig {
  /** 当前播放/求值实际采用的非负 3×4 校准矩阵（旧版） */
  calibration: CalibrationMatrix;
  /** 编辑后待验证的新矩阵；通过验证并在下次调用时才采用，未采用前播放仍用 calibration */
  pendingCalibration: CalibrationMatrix | null;
  /** 当前逻辑目标（虚构三分量，约定 0–1） */
  target: RGB;
  /** 渐变起点逻辑目标（与 target 构成一段 RGBW 渐变） */
  fromTarget: RGB;
  /** 控制目标：最小总驱动 或 最小最大单路 */
  objective: RgbwObjective;
  /** RGBW 渐变时长（毫秒），0 = 瞬时 */
  fadeMs: number;
}
