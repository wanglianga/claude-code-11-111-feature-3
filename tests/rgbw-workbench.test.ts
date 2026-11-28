import { describe, expect, it } from 'vitest';
import { defaultProject } from '../src/domain/project';
import { RGBW_TOLERANCE } from '../src/domain/rgbw';
import { Workbench } from '../src/domain/workbench';

function freshWb(): Workbench {
  const wb = new Workbench(defaultProject());
  wb.clearFrames();
  return wb;
}

function lastRgbw(wb: Workbench) {
  const f = wb.frames[wb.frames.length - 1];
  if (!f || !f.rgbw) throw new Error('缺少 RGBW 帧快照');
  return f.rgbw;
}

describe('RGBW 工作台：目标/控制目标/求解与帧快照', () => {
  it('默认工程目标 (0.6,0.5,0.4)、最小总驱动 → (0.2,0.1,0,0.4)，帧快照含目标/校准/驱动/还原', () => {
    const wb = freshWb();
    wb.recordFrame('核对');
    const snap = lastRgbw(wb);
    expect(snap.reachable).toBe(true);
    expect(snap.drive!.map((v) => Number(v.toFixed(6)))).toEqual([0.2, 0.1, 0, 0.4]);
    expect(snap.target).toEqual({ r: 0.6, g: 0.5, b: 0.4 });
    expect(snap.calibration).toHaveLength(3);
    expect(Math.max(...snap.residual!)).toBeLessThanOrEqual(RGBW_TOLERANCE);
    expect(snap.restored![0]).toBeCloseTo(0.6, 6);
    expect(snap.totalDrive!).toBeCloseTo(0.7, 6);
    expect(snap.headroom!).toBeCloseTo(0.6, 6);
  });

  it('切换到最小最大单路后解变为 (0.3,0.2,0.1,0.3)', () => {
    const wb = freshWb();
    wb.setRgbwObjective('minMax');
    const snap = lastRgbw(wb);
    expect(snap.drive!.map((v) => Number(v.toFixed(6)))).toEqual([0.3, 0.2, 0.1, 0.3]);
    expect(snap.maxDrive!).toBeCloseTo(0.3, 6);
  });

  it('编辑非法目标（负/NaN）被拒绝并说明，不截断报成功', () => {
    const wb = freshWb();
    const err = wb.setRgbwTarget({ r: -0.2, g: 0.5, b: 0.4 });
    expect(err).not.toBeNull();
    expect(wb.rgbw.target.r).toBe(0.6); // 未被改动
    const err2 = wb.setRgbwTarget({ r: Number.NaN, g: 0.5, b: 0.4 });
    expect(err2).not.toBeNull();
  });

  it('超容量目标不可达：快照 reachable=false 且给出原因，驱动为 null', () => {
    const wb = freshWb();
    expect(wb.setRgbwTarget({ r: 2, g: 0, b: 0 })).toBeNull(); // 数值合法但超容量
    wb.recordFrame('不可达');
    const snap = lastRgbw(wb);
    expect(snap.reachable).toBe(false);
    expect(snap.drive).toBeNull();
    expect(snap.restored).toBeNull();
    expect(snap.reason).not.toBeNull();
    expect(snap.reason!.length).toBeGreaterThan(0);
  });
});

describe('RGBW 渐变：先插值逻辑目标，再逐帧求驱动', () => {
  it('2 秒渐变，中点帧的目标与驱动都是对插值目标重新求解的结果', () => {
    const wb = freshWb();
    wb.setRgbwFade(2000);
    // 起点 (0,0,0) → 终点 (0.6,0.5,0.4)
    wb.setRgbwTarget({ r: 0, g: 0, b: 0 });
    wb.recallRgbw();
    wb.setRgbwTarget({ r: 0.6, g: 0.5, b: 0.4 });
    wb.recallRgbw();
    expect(wb.rgbwTransition).not.toBeNull();
    wb.step(1000); // 中点：目标 (0.3,0.25,0.2)
    const mid = lastRgbw(wb);
    expect(mid.target).toEqual({ r: 0.3, g: 0.25, b: 0.2 });
    expect(mid.reachable).toBe(true);
    expect(Math.max(...mid.residual!)).toBeLessThanOrEqual(RGBW_TOLERANCE);
    // 每帧都满足容量
    expect(Math.max(...mid.drive!)).toBeLessThanOrEqual(1 + 1e-12);
    wb.step(1000); // 落定
    expect(wb.rgbwTransition).toBeNull();
    const end = lastRgbw(wb);
    expect(end.target).toEqual({ r: 0.6, g: 0.5, b: 0.4 });
  });

  it('fade=0 瞬时采用，无渐变', () => {
    const wb = freshWb();
    wb.setRgbwFade(0);
    wb.setRgbwTarget({ r: 0.4, g: 0.3, b: 0.2 });
    expect(wb.recallRgbw()).toBeNull();
    expect(wb.rgbwTransition).toBeNull();
    expect(lastRgbw(wb).target).toEqual({ r: 0.4, g: 0.3, b: 0.2 });
  });
});

describe('RGBW 校准：待验证、播放冻结、下次调用才采用', () => {
  it('非法新矩阵（全零 W 列）调用时被拒，当前校准不变', () => {
    const wb = freshWb();
    const bad = [
      [1, 0, 0, 0],
      [0, 1, 0, 0],
      [0, 0, 1, 0],
    ];
    wb.setPendingCalibration(bad);
    const err = wb.recallRgbw();
    expect(err).not.toBeNull();
    expect(err!).toContain('W');
    // 旧校准仍在，目标仍可达
    expect(wb.rgbw.calibration[0][3]).toBe(1);
    expect(wb.rgbw.pendingCalibration).not.toBeNull();
  });

  it('合法新矩阵待验证期间播放仍用旧矩阵；下次调用采用后才生效', () => {
    const wb = freshWb();
    // 新矩阵：W 路减半 (0.5,0.5,0.5)
    const next = [
      [1, 0, 0, 0.5],
      [0, 1, 0, 0.5],
      [0, 0, 1, 0.5],
    ];
    wb.setPendingCalibration(next);
    // 待验证、尚未调用：当前校准仍是旧矩阵（W=1）
    expect(wb.activeCalibration()[0][3]).toBe(1);
    expect(wb.recallRgbw()).toBeNull(); // 验证通过并采用
    expect(wb.rgbw.pendingCalibration).toBeNull();
    expect(wb.activeCalibration()[0][3]).toBe(0.5);
  });

  it('渐变进行中再改校准不影响本段：冻结矩阵保持到落定，下次调用才换', () => {
    const wb = freshWb();
    wb.setRgbwFade(2000);
    wb.setRgbwTarget({ r: 0, g: 0, b: 0 });
    wb.recallRgbw();
    wb.setRgbwTarget({ r: 0.6, g: 0.5, b: 0.4 });
    wb.recallRgbw(); // 本段冻结旧矩阵（W=1）
    const frozen = wb.rgbwTransition!.calibration;
    expect(frozen[0][3]).toBe(1);
    // 播放中放入新矩阵但不调用
    const next = [
      [1, 0, 0, 0.5],
      [0, 1, 0, 0.5],
      [0, 0, 1, 0.5],
    ];
    wb.setPendingCalibration(next);
    wb.step(500);
    // 本段快照仍用冻结的旧矩阵
    expect(lastRgbw(wb).calibration[0][3]).toBe(1);
    expect(wb.rgbwTransition!.calibration[0][3]).toBe(1);
    // 下次调用才采用新矩阵
    wb.recallRgbw();
    expect(wb.activeCalibration()[0][3]).toBe(0.5);
  });
});

describe('RGBW 工程恢复与导出', () => {
  it('导出再导入：校准/待验证/目标/控制目标完整恢复', () => {
    const wb = new Workbench(defaultProject());
    wb.setRgbwObjective('minMax');
    wb.setRgbwTarget({ r: 0.33, g: 0.66, b: 0.99 });
    wb.setPendingCalibration([
      [1, 0, 0, 0.5],
      [0, 1, 0, 0.5],
      [0, 0, 1, 0.5],
    ]);
    const json = JSON.parse(JSON.stringify(wb.exportProject()));
    const wb2 = new Workbench(defaultProject());
    wb2.importProject(json);
    expect(wb2.rgbw.objective).toBe('minMax');
    expect(wb2.rgbw.target).toEqual({ r: 0.33, g: 0.66, b: 0.99 });
    expect(wb2.rgbw.calibration).toEqual(wb.rgbw.calibration);
    expect(wb2.rgbw.pendingCalibration).toEqual([
      [1, 0, 0, 0.5],
      [0, 1, 0, 0.5],
      [0, 0, 1, 0.5],
    ]);
    // 恢复后仍可正常求解
    const snap = wb2.currentRgbwSnapshot();
    expect(snap.reachable).toBe(true);
  });

  it('导入含非法待验证矩阵的工程时丢弃待验证，回落到合法当前校准', () => {
    const wb = new Workbench(defaultProject());
    const json = JSON.parse(JSON.stringify(wb.exportProject()));
    json.project.rgbw.pendingCalibration = [
      [1, 0, 0, 0],
      [0, 1, 0, 0],
      [0, 0, 1, 0],
    ]; // 全零 W 列
    const wb2 = new Workbench(defaultProject());
    wb2.importProject(json);
    expect(wb2.rgbw.pendingCalibration).toBeNull();
    expect(wb2.rgbw.calibration[0][3]).toBe(1);
  });

  it('每帧记录都可独立复核：还原色与当帧目标一致且不超容量', () => {
    const wb = freshWb();
    wb.setRgbwFade(1000);
    wb.setRgbwTarget({ r: 0, g: 0, b: 0 });
    wb.recallRgbw();
    wb.setRgbwTarget({ r: 0.9, g: 0.7, b: 0.5 });
    wb.recallRgbw();
    for (let k = 0; k < 5; k++) wb.step(200);
    const rgbwFrames = wb.frames.filter((f) => f.rgbw);
    expect(rgbwFrames.length).toBeGreaterThan(3);
    const keys = ['r', 'g', 'b'] as const;
    for (const f of rgbwFrames) {
      const s = f.rgbw!;
      if (!s.reachable) continue;
      keys.forEach((k, i) => {
        expect(Math.abs(s.restored![i] - s.target[k])).toBeLessThanOrEqual(RGBW_TOLERANCE);
      });
      for (const d of s.drive!) {
        expect(d).toBeGreaterThanOrEqual(0);
        expect(d).toBeLessThanOrEqual(1 + 1e-12);
      }
    }
  });
});
