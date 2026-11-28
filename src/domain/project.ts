import { Cue, Fixture, Project, RgbwConfig } from './types';
import {
  CalibrationMatrix,
  defaultCalibration,
  isFiniteNumber,
  RGB,
  RgbwObjective,
  targetIssues,
  validateMatrix,
} from './rgbw';

let cueCounter = 0;
export function newCueId(): string {
  cueCounter += 1;
  return `C${Date.now().toString(36)}-${cueCounter}`;
}

/** 三盏虚构灯具（不连接真实设备） */
export function defaultFixtures(): Fixture[] {
  return [
    { id: 'F1', name: '面光', model: '幻彩 PAR-64（虚拟）', x: 0.2 },
    { id: 'F2', name: '侧光', model: '流光 LED 条（虚拟）', x: 0.5 },
    { id: 'F3', name: '背光', model: '暮色 摇头灯（虚拟）', x: 0.8 },
  ];
}

/**
 * 默认提示表：3 灯 12 属性、5 条提示各改 2 项（共 10 项改动）。
 * 完整表代价 = 5×12 = 60 值；稀疏代价 = 初始 12 + 改动 10 = 22 值，另计来源索引。
 */
export function defaultCues(): Cue[] {
  return [
    { id: 'C1', name: '开场·红面光', fadeMs: 2000, changes: { F1: { intensity: 80, r: 255 } } },
    { id: 'C2', name: '侧光·绿', fadeMs: 2000, changes: { F2: { intensity: 60, g: 255 } } },
    { id: 'C3', name: '暮色·蓝背光', fadeMs: 1000, changes: { F3: { b: 255 }, F1: { g: 200 } } },
    { id: 'C4', name: '对比', fadeMs: 1000, changes: { F3: { intensity: 40 }, F2: { r: 128 } } },
    { id: 'C5', name: '收光·面光熄', fadeMs: 500, changes: { F1: { intensity: 0 }, F3: { g: 180 } } },
  ];
}

export function defaultProject(): Project {
  return {
    id: 'default',
    name: '排练工程·三灯五提示',
    fixtures: defaultFixtures(),
    cues: defaultCues(),
    engineKind: 'sparse',
    master: 1,
    simTimeMs: 0,
    rgbw: defaultRgbwConfig(),
  };
}

/** RGBW 子系统默认配置：单位 RGB 轴 + W=(1,1,1)，目标取题目给定 (0.6,0.5,0.4) */
export function defaultRgbwConfig(): RgbwConfig {
  return {
    calibration: defaultCalibration(),
    pendingCalibration: null,
    target: { r: 0.6, g: 0.5, b: 0.4 },
    fromTarget: { r: 0, g: 0, b: 0 },
    objective: 'minTotal',
    fadeMs: 2000,
  };
}

function sanitizeMatrix(raw: unknown, fallback: CalibrationMatrix): CalibrationMatrix {
  if (validateMatrix(raw).ok) return (raw as CalibrationMatrix).map((row) => row.map((v) => v));
  return fallback.map((row) => [...row]);
}

function sanitizeTarget(raw: unknown, fallback: RGB): RGB {
  if (raw && typeof raw === 'object') {
    const o = raw as Partial<RGB>;
    const t: RGB = {
      r: isFiniteNumber(o.r) ? o.r : fallback.r,
      g: isFiniteNumber(o.g) ? o.g : fallback.g,
      b: isFiniteNumber(o.b) ? o.b : fallback.b,
    };
    if (targetIssues(t).length === 0) return t;
  }
  return { ...fallback };
}

/** 宽容反序列化：字段缺失/非法时回落到默认值，保证重开工程不崩 */
export function deserializeProject(raw: unknown): Project {
  const d = defaultProject();
  const o = raw as Partial<Project> | null;
  if (!o || typeof o !== 'object') return d;
  const dr = defaultRgbwConfig();
  const savedRgbw = o.rgbw as Partial<RgbwConfig> | undefined;
  const calibration = savedRgbw
    ? sanitizeMatrix(savedRgbw.calibration, dr.calibration)
    : dr.calibration;
  const rgbw: RgbwConfig = {
    calibration,
    // 待验证矩阵只有仍合法时才保留，否则丢弃，避免把非法矩阵带进重开后的工程
    pendingCalibration:
      savedRgbw && savedRgbw.pendingCalibration && validateMatrix(savedRgbw.pendingCalibration).ok
        ? (savedRgbw.pendingCalibration as CalibrationMatrix).map((row) => [...row])
        : null,
    target: savedRgbw ? sanitizeTarget(savedRgbw.target, dr.target) : dr.target,
    fromTarget: savedRgbw ? sanitizeTarget(savedRgbw.fromTarget, dr.fromTarget) : dr.fromTarget,
    objective:
      savedRgbw && (savedRgbw.objective === 'minTotal' || savedRgbw.objective === 'minMax')
        ? (savedRgbw.objective as RgbwObjective)
        : dr.objective,
    fadeMs:
      savedRgbw && isFiniteNumber(savedRgbw.fadeMs)
        ? Math.max(0, Math.round(savedRgbw.fadeMs))
        : dr.fadeMs,
  };
  return {
    id: typeof o.id === 'string' ? o.id : d.id,
    name: typeof o.name === 'string' ? o.name : d.name,
    fixtures:
      Array.isArray(o.fixtures) && o.fixtures.length > 0 ? (o.fixtures as Fixture[]) : d.fixtures,
    cues: Array.isArray(o.cues) ? (o.cues as Cue[]) : d.cues,
    engineKind: o.engineKind === 'expanded' || o.engineKind === 'sparse' ? o.engineKind : d.engineKind,
    master: typeof o.master === 'number' ? Math.min(1, Math.max(0, o.master)) : d.master,
    simTimeMs: typeof o.simTimeMs === 'number' ? Math.max(0, o.simTimeMs) : 0,
    rgbw,
  };
}
