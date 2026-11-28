import { describe, expect, it } from 'vitest';
import {
  CalibrationMatrix,
  defaultCalibration,
  interpolateTarget,
  matricesEqual,
  RGB,
  RgbwObjective,
  RGBW_TOLERANCE,
  solveRgbw,
  solveRgbwAt,
  validateMatrix,
} from '../src/domain/rgbw';

const M0 = defaultCalibration();
const T: RGB = { r: 0.6, g: 0.5, b: 0.4 };

function expectVec4(actual: number[] | null, expected: number[], digits = 9): void {
  expect(actual).not.toBeNull();
  for (let i = 0; i < 4; i++) expect(actual![i]).toBeCloseTo(expected[i], digits);
}

describe('RGBW 校准校验：非负 3×4、无全零贡献列、非法数值明说', () => {
  it('默认矩阵（单位 RGB 轴 + W=(1,1,1)）合法', () => {
    expect(validateMatrix(M0).ok).toBe(true);
  });

  it('负数贡献被拒，指明行列', () => {
    const m: CalibrationMatrix = M0.map((r) => [...r]);
    m[1][3] = -0.2;
    const v = validateMatrix(m);
    expect(v.ok).toBe(false);
    expect(v.issues.some((i) => i.kind === 'negative')).toBe(true);
  });

  it('非数值（NaN/字符串）被拒', () => {
    const m = M0.map((r) => [...r]) as unknown[][];
    m[0][0] = Number.NaN;
    expect(validateMatrix(m).ok).toBe(false);
    const m2 = [
      [1, 0, 0, 'x'],
      [0, 1, 0, 1],
      [0, 0, 1, 1],
    ];
    expect(validateMatrix(m2).ok).toBe(false);
  });

  it('全零贡献列被拒并指出是哪一路', () => {
    const m = [
      [1, 0, 0, 0],
      [0, 1, 0, 0],
      [0, 0, 1, 0],
    ];
    const v = validateMatrix(m);
    expect(v.ok).toBe(false);
    expect(v.issues).toEqual([{ kind: 'zeroColumn', col: 3 }]);
  });

  it('形状不是 3×4 被拒', () => {
    expect(validateMatrix([[1, 0], [0, 1]]).ok).toBe(false);
    expect(validateMatrix('nope').ok).toBe(false);
  });
});

describe('题目给定数字：同一目标的两种控制目标与确定性', () => {
  it('最小总驱动 → (0.2,0.1,0,0.4)，总驱动 0.7、最大 0.4', () => {
    const s = solveRgbw(M0, T, 'minTotal');
    expect(s.reachable).toBe(true);
    expectVec4(s.drive, [0.2, 0.1, 0, 0.4]);
    expect(s.totalDrive).toBeCloseTo(0.7, 9);
    expect(s.maxDrive).toBeCloseTo(0.4, 9);
    expect(s.headroom).toBeCloseTo(0.6, 9);
  });

  it('最小最大单路 → (0.3,0.2,0.1,0.3)，总驱动 0.9、最大 0.3', () => {
    const s = solveRgbw(M0, T, 'minMax');
    expect(s.reachable).toBe(true);
    // minMax 最优点可在多面体内部，受消元主元阈值限制存在纳级偏差，按合同 1e-6 精度核对
    expectVec4(s.drive, [0.3, 0.2, 0.1, 0.3], 6);
    expect(s.totalDrive).toBeCloseTo(0.9, 6);
    expect(s.maxDrive).toBeCloseTo(0.3, 6);
    expect(s.headroom).toBeCloseTo(0.7, 6);
  });

  it('两组解乘回矩阵都是同一目标色，每分量误差 ≤ 1e-6', () => {
    for (const obj of ['minTotal', 'minMax'] as RgbwObjective[]) {
      const s = solveRgbw(M0, T, obj);
      expect(s.restored![0]).toBeCloseTo(0.6, 6);
      expect(s.restored![1]).toBeCloseTo(0.5, 6);
      expect(s.restored![2]).toBeCloseTo(0.4, 6);
      expect(Math.max(...s.residual!)).toBeLessThanOrEqual(RGBW_TOLERANCE);
      for (const d of s.drive!) {
        expect(d).toBeGreaterThanOrEqual(0);
        expect(d).toBeLessThanOrEqual(1);
      }
    }
  });

  it('次目标 R/G/B/W 字典序最小：R 与 W 列相同时取 R 更小的解', () => {
    // R 列与 W 列都是 (1,0,0)：目标 (0.5,0,0) 的解满足 r+w=0.5，总驱动恒定
    const m = [
      [1, 0, 0, 1],
      [0, 1, 0, 0],
      [0, 0, 1, 0],
    ];
    const s = solveRgbw(m, { r: 0.5, g: 0, b: 0 }, 'minTotal');
    expectVec4(s.drive, [0, 0, 0, 0.5]); // 字典序最小：R 让路给 W
  });
});

describe('纯白、单色、零目标与容量边界', () => {
  it('纯白 (1,1,1)：minTotal 只用 W，minMax 四路均衡留余量', () => {
    const st = solveRgbw(M0, { r: 1, g: 1, b: 1 }, 'minTotal');
    expectVec4(st.drive, [0, 0, 0, 1]);
    const sm = solveRgbw(M0, { r: 1, g: 1, b: 1 }, 'minMax');
    expectVec4(sm.drive, [0.5, 0.5, 0.5, 0.5], 6);
    expect(sm.maxDrive).toBeCloseTo(0.5, 6);
  });

  it('纯红 (0.7,0,0)：默认矩阵 W 路会污染 G/B 而被排除，唯一解只走 R 路', () => {
    // w>0 会让 g、b 分量变正而偏离零目标，故 w=0，r=0.7
    const s = solveRgbw(M0, { r: 0.7, g: 0, b: 0 }, 'minTotal');
    expectVec4(s.drive, [0.7, 0, 0, 0]);
  });

  it('次目标 R/G/B/W 字典序最小：R 与 W 贡献完全相同时取 R 更小的解', () => {
    // R 列与 W 列都是 (1,0,0)：目标 (0.5,0,0) 的解满足 r+w=0.5，总驱动恒定
    const m = [
      [1, 0, 0, 1],
      [0, 1, 0, 0],
      [0, 0, 1, 0],
    ];
    const s = solveRgbw(m, { r: 0.5, g: 0, b: 0 }, 'minTotal');
    expectVec4(s.drive, [0, 0, 0, 0.5]); // 字典序最小：R 让路给 W
  });

  it('零目标 → 全零驱动', () => {
    const s = solveRgbw(M0, { r: 0, g: 0, b: 0 }, 'minMax');
    expectVec4(s.drive, [0, 0, 0, 0]);
    expect(s.totalDrive).toBe(0);
    expect(s.headroom).toBe(1);
  });

  it('容量边界 (1,0,0) 可达且贴边；(2,0,0) 不可达，明确报错不截断', () => {
    const edge = solveRgbw(M0, { r: 1, g: 0, b: 0 }, 'minTotal');
    expect(edge.reachable).toBe(true);
    expect(edge.maxDrive).toBeCloseTo(1, 9);
    const over = solveRgbw(M0, { r: 2, g: 0, b: 0 }, 'minTotal');
    expect(over.reachable).toBe(false);
    expect(over.drive).toBeNull();
    expect(over.reason).not.toBeNull();
    expect(over.reason!.length).toBeGreaterThan(0);
  });

  it('目标含负数/NaN 属于非法数值，报错而非报成功', () => {
    expect(solveRgbw(M0, { r: -0.1, g: 0, b: 0 }, 'minTotal').reachable).toBe(false);
    expect(solveRgbw(M0, { r: Number.NaN, g: 0, b: 0 }, 'minTotal').reachable).toBe(false);
  });
});

describe('乘回精度：一批可达目标全部满足同色误差 ≤ 1e-6', () => {
  const targets: RGB[] = [];
  for (const r of [0, 0.13, 0.37, 0.62, 0.9, 1])
    for (const g of [0, 0.21, 0.55, 0.83])
      for (const b of [0, 0.09, 0.44, 0.77, 1]) targets.push({ r, g, b });

  it.each(['minTotal', 'minMax'] as RgbwObjective[])('目标 %s 全部精确还原', (obj) => {
    for (const t of targets) {
      const s = solveRgbw(M0, t, obj);
      expect(s.reachable, s.reason ?? '').toBe(true);
      expect(Math.max(...s.residual!)).toBeLessThanOrEqual(RGBW_TOLERANCE);
      expect(s.totalDrive!).toBeGreaterThanOrEqual(0);
      expect(s.maxDrive!).toBeLessThanOrEqual(1 + 1e-12);
    }
  });
});

describe('渐变：先插值逻辑目标，再每帧求驱动（不能只插两端驱动解）', () => {
  it('插值在逻辑目标空间进行', () => {
    const mid = interpolateTarget({ r: 0, g: 0, b: 0 }, { r: 0.8, g: 0.6, b: 0.4 }, 0.5);
    expect(mid).toEqual({ r: 0.4, g: 0.3, b: 0.2 });
  });

  it('两端驱动解直接插值虽仍同色，但不是该帧控制目标下的最优解；逐帧重解才达标', () => {
    // 起点纯红 (0.5,0,0) → 终点 (0,0.5,0.5)
    const from: RGB = { r: 0.5, g: 0, b: 0 };
    const to: RGB = { r: 0, g: 0.5, b: 0.5 };
    const dFrom = solveRgbw(M0, from, 'minTotal').drive!; // (0.5,0,0,0)
    const dTo = solveRgbw(M0, to, 'minTotal').drive!; // (0,0.5,0.5,0)
    // 错误做法：线性插两端驱动
    const naive = dFrom.map((v, i) => (v + dTo[i]) / 2); // (0.25,0.25,0.25,0)
    const naiveRestored = [0, 1, 2].map((i) =>
      M0[i].reduce((acc, mij, j) => acc + mij * naive[j], 0),
    );
    const midTarget = interpolateTarget(from, to, 0.5); // (0.25,0.25,0.25)
    // 线性性保证它仍同色、仍在容量内——但它不是该帧“最小总驱动”的解
    expect(naiveRestored[0]).toBeCloseTo(midTarget.r, 9);
    const naiveTotal = naive.reduce((a, b) => a + b, 0); // 0.75

    // 正确做法：每帧对插值目标重新求解 → 中点走白路 (0,0,0,0.25)，总驱动仅 0.25
    const s = solveRgbwAt(M0, from, to, 0.5, 'minTotal');
    expectVec4(s.drive, [0, 0, 0, 0.25]);
    expect(s.totalDrive!).toBeCloseTo(0.25, 9);
    expect(s.totalDrive!).toBeLessThan(naiveTotal); // 逐帧重解显著更省模拟驱动
    expect(s.restored![0]).toBeCloseTo(midTarget.r, 9);
    expect(s.restored![1]).toBeCloseTo(midTarget.g, 9);
    expect(s.restored![2]).toBeCloseTo(midTarget.b, 9);
  });

  it('可达两端之间的每个中间帧都可达且满足容量', () => {
    const from: RGB = { r: 0.9, g: 0.2, b: 0.1 };
    const to: RGB = { r: 0.1, g: 0.9, b: 0.8 };
    for (let k = 0; k <= 10; k++) {
      const s = solveRgbwAt(M0, from, to, k / 10, 'minMax');
      expect(s.reachable, s.reason ?? '').toBe(true);
      expect(Math.max(...s.residual!)).toBeLessThanOrEqual(RGBW_TOLERANCE);
      expect(Math.max(...s.drive!)).toBeLessThanOrEqual(1 + 1e-12);
    }
  });
});

describe('矩阵工具', () => {
  it('matricesEqual 按元素比较', () => {
    expect(matricesEqual(defaultCalibration(), defaultCalibration())).toBe(true);
    const m = defaultCalibration();
    m[2][3] = 0.9;
    expect(matricesEqual(m, defaultCalibration())).toBe(false);
  });
});
