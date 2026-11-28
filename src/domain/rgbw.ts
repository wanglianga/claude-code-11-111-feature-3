/**
 * RGBW 四路模拟配置与求值（纯本地、虚构三分量）。
 *
 * 同一逻辑色可由不同 RGBW 驱动合成：校准为非负 3×4 矩阵 M，R/G/B/W 各列表示
 * 单位驱动对三个虚构分量的贡献；驱动 d∈[0,1]^4，乘回 M·d 应与目标同色。
 * 本模块只做模拟数学，不声称真实色度学或功耗标定：总和只代表模拟消耗，
 * 1−最大驱动只代表最小调节余量，不写真实瓦数、不借偏色省指标。
 */

export type RGBWKey = 'r' | 'g' | 'b' | 'w';
export const RGBW_KEYS: readonly RGBWKey[] = ['r', 'g', 'b', 'w'] as const;
export const RGBW_LABEL: Record<RGBWKey, string> = { r: 'R', g: 'G', b: 'B', w: 'W' };

/** 虚构三分量逻辑色（不对应任何真实色度空间），分量约定 0–1 */
export type RGB = { r: number; g: number; b: number };
export type RgbVec = [number, number, number];
export type DriveVec = [number, number, number, number];

/** 控制目标：优先最小总驱动（模拟消耗），或最小最大单路（留调节余量） */
export type RgbwObjective = 'minTotal' | 'minMax';
export const OBJECTIVE_LABEL: Record<RgbwObjective, string> = {
  minTotal: '最小总驱动（模拟消耗）',
  minMax: '最小最大单路（留调节余量）',
};

/** 非负 3×4 校准矩阵：row 为虚构分量 r/g/b，col 为驱动路 R/G/B/W */
export type CalibrationMatrix = number[][];

/** 同色与容量都不让步时允许的乘回误差（每分量绝对误差上限） */
export const RGBW_TOLERANCE = 1e-6;
const EPS = 1e-9;

export function defaultCalibration(): CalibrationMatrix {
  // 单位 RGB 轴 + W=(1,1,1)
  return [
    [1, 0, 0, 1],
    [0, 1, 0, 1],
    [0, 0, 1, 1],
  ];
}

export function isFiniteNumber(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n);
}

export type MatrixIssue =
  | { kind: 'shape'; detail: string }
  | { kind: 'nonNumeric'; row: number; col: number }
  | { kind: 'negative'; row: number; col: number; value: number }
  | { kind: 'zeroColumn'; col: number };

export interface MatrixValidation {
  ok: boolean;
  issues: MatrixIssue[];
}

/** 校验矩阵：必须是 3×4、全部为有限非负数，且不存在全零贡献列 */
export function validateMatrix(m: unknown): MatrixValidation {
  const issues: MatrixIssue[] = [];
  if (!Array.isArray(m) || m.length !== 3 || m.some((row) => !Array.isArray(row) || row.length !== 4)) {
    return { ok: false, issues: [{ kind: 'shape', detail: '校准矩阵必须是 3 行 × 4 列' }] };
  }
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 4; j++) {
      const v = (m as number[][])[i][j];
      if (!isFiniteNumber(v)) {
        issues.push({ kind: 'nonNumeric', row: i, col: j });
      } else if (v < 0) {
        issues.push({ kind: 'negative', row: i, col: j, value: v });
      }
    }
  }
  if (issues.length === 0) {
    for (let j = 0; j < 4; j++) {
      const colSum = (m as number[][]).reduce((acc, row) => acc + row[j], 0);
      if (colSum <= 0) issues.push({ kind: 'zeroColumn', col: j });
    }
  }
  return { ok: issues.length === 0, issues };
}

export function describeMatrixIssue(iss: MatrixIssue): string {
  const label = (col: number): string => RGBW_LABEL[RGBW_KEYS[col]];
  switch (iss.kind) {
    case 'shape':
      return iss.detail;
    case 'nonNumeric':
      return `第 ${iss.row + 1} 行第 ${iss.col + 1} 列（${label(iss.col)} 路）不是合法数值`;
    case 'negative':
      return `第 ${iss.row + 1} 行第 ${iss.col + 1} 列（${label(iss.col)} 路）为负数 ${iss.value}，校准贡献不允许为负`;
    case 'zeroColumn':
      return `${label(iss.col)} 路整列贡献为 0（全零贡献列），该路永远无法参与合成，须先修正校准`;
  }
}

/** 目标分量必须为有限且非负（是否可达由容量检查另行回答，不在这里截断报成功） */
export function targetIssues(t: RGB): string[] {
  const out: string[] = [];
  (['r', 'g', 'b'] as const).forEach((k) => {
    const v = t[k];
    if (!isFiniteNumber(v)) out.push(`目标 ${k.toUpperCase()} 不是合法数值`);
    else if (v < 0) out.push(`目标 ${k.toUpperCase()} = ${v} 为负，逻辑分量不允许为负`);
  });
  return out;
}

// ---------------------------------------------------------------------------
// 高斯-若尔当消元（带部分主元）：秩、相容性与子系统唯一解
// ---------------------------------------------------------------------------

interface RREF {
  pivots: number[];
  rows: number[][];
}

function gaussJordan(aug: number[][]): RREF {
  const m = aug.map((row) => [...row]);
  const rows = m.length;
  const cols = m[0].length - 1; // 不含右端项
  const pivots: number[] = [];
  let r = 0;
  for (let c = 0; c < cols && r < rows; c++) {
    let p = r;
    for (let i = r + 1; i < rows; i++) {
      if (Math.abs(m[i][c]) > Math.abs(m[p][c])) p = i;
    }
    if (Math.abs(m[p][c]) < EPS) continue;
    [m[p], m[r]] = [m[r], m[p]];
    const div = m[r][c];
    for (let j = 0; j <= cols; j++) m[r][j] /= div;
    for (let i = 0; i < rows; i++) {
      if (i === r) continue;
      const f = m[i][c];
      if (f === 0) continue;
      for (let j = 0; j <= cols; j++) m[i][j] -= f * m[r][j];
    }
    pivots.push(c);
    r++;
  }
  return { pivots, rows: m };
}

/** 解 A(3×u)·x = rhs，要求唯一解（A 列满秩）；不相容或欠定返回 null */
function solveUnique(A: number[][], rhs: number[]): number[] | null {
  const u = A[0].length;
  const aug = A.map((row, i) => [...row, rhs[i]]);
  const { pivots, rows } = gaussJordan(aug);
  if (pivots.length !== u) return null; // 欠定（列相关）或不相容
  for (let i = u; i < rows.length; i++) {
    if (Math.abs(rows[i][u]) > EPS) return null; // 矛盾行
  }
  const x = new Array<number>(u).fill(0);
  for (let i = 0; i < u; i++) x[i] = rows[i][u];
  return x;
}

function combinations(n: number, k: number): number[][] {
  const out: number[][] = [];
  const combo: number[] = [];
  const walk = (start: number) => {
    if (combo.length === k) {
      out.push([...combo]);
      return;
    }
    for (let i = start; i < n; i++) {
      combo.push(i);
      walk(i + 1);
      combo.pop();
    }
  };
  walk(0);
  return out;
}

// ---------------------------------------------------------------------------
// 可行域 P = { d∈[0,1]^4 : M·d = y } 的精确顶点枚举
//
// P 是线性等式与超立方体的交（凸多面体）。秩 r 时每个顶点至少有 4−r 个坐标
// 贴在盒子边界（0 或 1）。枚举这些坐标的边界取值，余下 r 个未知量由等式唯一
// 确定（子方阵/子矩阵列满秩），再做容量与乘回校验。维度仅 4，组合数很小。
// ---------------------------------------------------------------------------

type Feasibility = 'inconsistent' | 'empty' | 'ok';

/**
 * 枚举 P(u) = { d∈[0,u]^4 : M·d = y } 的顶点。
 * 秩 r 时每个顶点至少有 4−r 个坐标贴在盒子边界（0 或 u）。枚举这些坐标的边界
 * 取值，余下 r 个未知量由等式唯一确定（子矩阵列满秩），再做容量与乘回校验。
 */
function enumerateVertices(
  M: number[][],
  y: number[],
  upper: number,
): { status: Feasibility; vertices: number[][] } {
  const { pivots, rows } = gaussJordan(M.map((row, i) => [...row, y[i]]));
  const rank = pivots.length;
  for (let i = rank; i < rows.length; i++) {
    if (Math.abs(rows[i][4]) > 1e-9) return { status: 'inconsistent', vertices: [] };
  }

  const fixedCount = 4 - rank;
  const seen = new Map<string, number[]>();
  const pushIfFeasible = (d: number[]) => {
    for (const v of d) {
      if (!Number.isFinite(v) || v < -EPS || v > upper + EPS) return;
    }
    for (let i = 0; i < 3; i++) {
      const s = M[i].reduce((acc, mij, j) => acc + mij * d[j], 0);
      if (Math.abs(s - y[i]) > RGBW_TOLERANCE) return;
    }
    const c = d.map((v) => {
      const clamped = Math.min(upper, Math.max(0, v));
      return Math.abs(clamped) < EPS ? 0 : clamped;
    });
    const key = c.map((v) => v.toFixed(9)).join('|');
    if (!seen.has(key)) seen.set(key, c);
  };

  if (fixedCount === 0) {
    // 秩 4 不可能（3 行），保险分支
    const x = solveUnique(M, y);
    if (x) pushIfFeasible(x);
  } else {
    for (const fixed of combinations(4, fixedCount)) {
      const unknown = [0, 1, 2, 3].filter((j) => !fixed.includes(j));
      const A = M.map((row) => unknown.map((j) => row[j]));
      const totalMasks = 1 << fixedCount;
      for (let mask = 0; mask < totalMasks; mask++) {
        const d = new Array<number>(4).fill(0);
        let rhs = [...y];
        for (let q = 0; q < fixedCount; q++) {
          const j = fixed[q];
          // 该固定坐标贴盒子下界 0 或上界 upper
          const bv = ((mask >> q) & 1) * upper;
          d[j] = bv;
          rhs = rhs.map((v, i) => v - M[i][j] * bv);
        }
        if (unknown.length === 0) {
          pushIfFeasible(d);
          continue;
        }
        const x = solveUnique(A, rhs);
        if (!x) continue; // 该固定方式下欠定/不相容，顶点会由别的子集给出
        unknown.forEach((j, idx) => {
          d[j] = x[idx];
        });
        pushIfFeasible(d);
      }
    }
  }

  const vertices = [...seen.values()].sort(compareLex);
  return { status: vertices.length === 0 ? 'empty' : 'ok', vertices };
}

/** R/G/B/W 字典序比较（次目标，保证确定性） */
function compareLex(a: number[], b: number[]): number {
  for (let k = 0; k < 4; k++) {
    const d = a[k] - b[k];
    if (Math.abs(d) > EPS) return d;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// 对外求值
// ---------------------------------------------------------------------------

export interface RgbwSolution {
  reachable: boolean;
  /** 不可达或矩阵非法时的明确原因（不截断、不报成功） */
  reason: string | null;
  /** 四路驱动 0–1；不可达时为 null */
  drive: DriveVec | null;
  /** 乘回矩阵得到的还原色；不可达时为 null */
  restored: RgbVec | null;
  /** 各路乘回误差 |M·d − y|；不可达时为 null */
  residual: RgbVec | null;
  /** 模拟总驱动 ∑d（只代表模拟消耗）；不可达时为 null */
  totalDrive: number | null;
  /** 最大单路驱动 max(d)；不可达时为 null */
  maxDrive: number | null;
  /** 最小调节余量 1−max(d)；不可达时为 null */
  headroom: number | null;
  objective: RgbwObjective;
}

function multiply(M: number[][], d: number[]): RgbVec {
  return [0, 1, 2].map((i) => M[i].reduce((acc, mij, j) => acc + mij * d[j], 0)) as RgbVec;
}

/**
 * 按所选控制目标求四路驱动。
 * 同色（M·d=y）与容量（0≤d≤1）均为硬约束不让步；
 * 主目标 minTotal/minMax，次目标按 R/G/B/W 字典序最小保证确定性。
 */
export function solveRgbw(M: CalibrationMatrix, target: RGB, objective: RgbwObjective): RgbwSolution {
  const validation = validateMatrix(M);
  if (!validation.ok) {
    return fail(objective, validation.issues.map(describeMatrixIssue).join('；'));
  }
  const tIssues = targetIssues(target);
  if (tIssues.length > 0) {
    return fail(objective, tIssues.join('；'));
  }

  const y: RgbVec = [target.r, target.g, target.b];
  // 先在完整容量盒 [0,1]^4 上确认相容且可达
  const base = enumerateVertices(M, y, 1);
  if (base.status === 'inconsistent') {
    return fail(objective, '方程无解：该目标不在校准矩阵的列空间内（任何驱动都无法精确合成）');
  }
  if (base.status === 'empty') {
    return fail(
      objective,
      '目标不可达：存在方程解，但所有解都超出 0–1 驱动容量（不会截断超限值后报成功）',
    );
  }

  let best: number[];
  if (objective === 'minTotal') {
    // ∑d 是线性目标，最优必在 P(1) 的某个顶点取得；顶点已按字典序排序，
    // 取总驱动最小者，持平时保留首个即字典序最小者。
    best = base.vertices[0];
    let bestSum = best.reduce((a, b) => a + b, 0);
    for (let i = 1; i < base.vertices.length; i++) {
      const s = base.vertices[i].reduce((a, b) => a + b, 0);
      if (s < bestSum - EPS) {
        best = base.vertices[i];
        bestSum = s;
      }
    }
  } else {
    // min max(d)：求最小可行盒子上界 t* = min{ t : P(t) 非空 }，再在 P(t*) 的
    // 顶点中取字典序最小。最优解可能在多面体边/面内部而非 P(1) 的顶点，故不能
    // 只在 P(1) 顶点里选。
    const tStar = minFeasibleUpper(M, y);
    if (tStar === null) {
      return fail(objective, '目标不可达：0–1 驱动容量内无可行解');
    }
    const pt = enumerateVertices(M, y, tStar);
    if (pt.status !== 'ok' || pt.vertices.length === 0) {
      return fail(objective, '最小最大单路求解失败：收缩到最小上界后未取得可行顶点');
    }
    best = pt.vertices[0]; // 已按 R/G/B/W 字典序排序
  }

  // 末端清理：二分/消元会在精确小数（如 0.3）上留下纳级浮点噪声。按 9 位小数
  // 归整（单分量改动 ≤5e-10，远小于 1e-6 的同色合同）；仅当归整后仍满足容量与
  // 残差合同时才采用，否则回退原始解，保证任何校准下都不破坏硬约束。
  const rounded = best.map((v) => {
    const r = Math.round(v * 1e9) / 1e9;
    const c = Math.min(1, Math.max(0, r));
    return Math.abs(c) < 1e-12 ? 0 : c;
  });
  const roundedRestored = multiply(M, rounded);
  const roundedResidual = [0, 1, 2].map((i) => Math.abs(roundedRestored[i] - y[i]));
  const roundedOk = roundedResidual.every((e) => e <= RGBW_TOLERANCE);
  const drive = (roundedOk ? rounded : best.slice()).map((v) => {
    const c = Math.min(1, Math.max(0, v));
    return Math.abs(c) < 1e-12 ? 0 : c;
  }) as DriveVec;
  const restored = multiply(M, drive);
  const residual: RgbVec = [0, 1, 2].map((i) => Math.abs(restored[i] - y[i])) as RgbVec;
  if (residual.some((e) => e > RGBW_TOLERANCE)) {
    // 数值上不该发生：显式报错而非带误差报成功
    return fail(objective, `乘回误差 ${Math.max(...residual).toExponential(2)} 超过百万分之一`);
  }
  const totalDrive = drive.reduce((a, b) => a + b, 0);
  const maxDrive = Math.max(...drive);
  return {
    reachable: true,
    reason: null,
    drive,
    restored,
    residual,
    totalDrive,
    maxDrive,
    headroom: 1 - maxDrive,
    objective,
  };
}

/** 二分求最小可行盒子上界 t*：P(t)={d∈[0,t]^4: M·d=y} 非空的最小 t */
function minFeasibleUpper(M: number[][], y: number[]): number | null {
  if (enumerateVertices(M, y, 1).status !== 'ok') return null;
  let lo = 0;
  let hi = 1;
  // 48 次二分后区间宽 2^-48 ≈ 3.5e-15，远严于 1e-6 的同色合同，同时控制逐帧求解开销
  for (let k = 0; k < 48; k++) {
    const mid = (lo + hi) / 2;
    if (enumerateVertices(M, y, mid).status === 'ok') hi = mid;
    else lo = mid;
  }
  return hi;
}

function fail(objective: RgbwObjective, reason: string): RgbwSolution {
  return {
    reachable: false,
    reason,
    drive: null,
    restored: null,
    residual: null,
    totalDrive: null,
    maxDrive: null,
    headroom: null,
    objective,
  };
}

/**
 * 渐变：先在逻辑目标空间线性插值，再逐帧按（冻结的）校准求驱动。
 * 不能只插任意两端驱动解：由线性性，两端精确解的连线虽仍满足中间帧同色等式、
 * 也在容量内，但它一般不是该帧在所选控制目标下的最优解（会浪费模拟驱动、
 * 牺牲调节余量），也不满足“按控制目标确定性求值”。因此每帧都对插值目标重新求解。
 */
export function interpolateTarget(a: RGB, b: RGB, p: number): RGB {
  const q = Math.min(1, Math.max(0, p));
  return {
    r: a.r + (b.r - a.r) * q,
    g: a.g + (b.g - a.g) * q,
    b: a.b + (b.b - a.b) * q,
  };
}

/** 便捷：对一段渐变在进度 p 处求驱动（矩阵由调用方在过渡开始时冻结传入） */
export function solveRgbwAt(
  M: CalibrationMatrix,
  from: RGB,
  to: RGB,
  p: number,
  objective: RgbwObjective,
): RgbwSolution {
  return solveRgbw(M, interpolateTarget(from, to, p), objective);
}

export function cloneMatrix(m: CalibrationMatrix): CalibrationMatrix {
  return m.map((row) => [...row]);
}

export function matricesEqual(a: CalibrationMatrix, b: CalibrationMatrix): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++)
    for (let j = 0; j < 4; j++) if (a[i][j] !== b[i][j]) return false;
  return true;
}

/** 数字格式化：驱动/分量展示用，避免长浮点噪声 */
export function fmt(n: number | null | undefined, digits = 3): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const r = Math.abs(n) < 1e-12 ? 0 : n;
  return r.toFixed(digits);
}
