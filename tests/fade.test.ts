import { describe, expect, it } from 'vitest';
import { applyMaster, roundHalfUp, sampleTransition, Transition } from '../src/domain/fade';
import { defaultProject } from '../src/domain/project';
import { Workbench } from '../src/domain/workbench';

function mkTransition(from: number, to: number, start: number, dur: number): Transition {
  return {
    cueId: 'X',
    cueName: 'X',
    startMs: start,
    durationMs: dur,
    from: { F1: { intensity: from, r: 0, g: 0, b: 0 } },
    to: { F1: { intensity: to, r: 0, g: 0, b: 0 } },
  };
}

describe('渐变与总控（题目示例逐步核对）', () => {
  it('亮 20 两秒到 80，一秒为 50；此时一秒转 10，半秒为 30；总控 0.5 显示 15', () => {
    // 亮 20 →(2s)→ 80：t=1000 时为 50
    expect(sampleTransition(mkTransition(20, 80, 0, 2000), 1000).state.F1.intensity).toBe(50);
    // 此刻再调用 →(1s)→ 10：从那一刻的 50 重起，t=1500 时为 30
    expect(sampleTransition(mkTransition(50, 10, 1000, 1000), 1500).state.F1.intensity).toBe(30);
    // 总控 0.5：30 × 0.5 = 15
    expect(applyMaster({ intensity: 30, r: 0, g: 0, b: 0 }, 0.5).intensity).toBe(15);
  });

  it('非负四舍五入：0.5 向上', () => {
    expect(roundHalfUp(12.5)).toBe(13);
    expect(roundHalfUp(12.4)).toBe(12);
    expect(roundHalfUp(0)).toBe(0);
    expect(roundHalfUp(99.5)).toBe(100);
  });

  it('总控不改颜色、不改基础值', () => {
    const base = { intensity: 25, r: 10, g: 20, b: 30 };
    const d = applyMaster(base, 0.5);
    expect(d.intensity).toBe(13); // 12.5 → 13
    expect(d.r).toBe(10);
    expect(d.g).toBe(20);
    expect(d.b).toBe(30);
    expect(base.intensity).toBe(25); // 基础值未被修改
  });
});

describe('工作台：中途再调用从那一刻重起', () => {
  it('不能拿上条目标作起点；帧记录与屏幕同一时刻一致；总控归 0 可恢复', () => {
    const p = defaultProject();
    p.cues = [
      { id: 'A', name: 'A', fadeMs: 2000, changes: { F1: { intensity: 80 } } },
      { id: 'B', name: 'B', fadeMs: 1000, changes: { F1: { intensity: 10 } } },
    ];
    const wb = new Workbench(p);
    wb.recall('A'); // t=0：0 →(2s)→ 80
    wb.step(1000); // t=1000：40
    expect(wb.currentOutput().F1.intensity).toBe(40);
    wb.recall('B'); // t=1000：从 40 重起 →(1s)→ 10（若错用上条目标 80，半途将是 45）
    wb.step(500); // t=1500：25
    expect(wb.currentOutput().F1.intensity).toBe(25);

    wb.setMaster(0.5);
    const disp = wb.displayFixtures().find((f) => f.id === 'F1')!;
    expect(disp.base.intensity).toBe(25);
    expect(disp.display.intensity).toBe(13); // 12.5 → 13

    // 帧记录对同一时刻的解释与屏幕一致
    const last = wb.frames[wb.frames.length - 1];
    expect(last.tMs).toBe(1500);
    const fr = last.fixtures.find((f) => f.id === 'F1')!;
    expect(fr.base.intensity).toBe(25);
    expect(fr.display.intensity).toBe(13);

    // 总控归 0 → 全暗；恢复 → 基础值原样回来
    wb.setMaster(0);
    expect(wb.displayFixtures().find((f) => f.id === 'F1')!.display.intensity).toBe(0);
    expect(wb.currentOutput().F1.intensity).toBe(25);
    wb.setMaster(1);
    expect(wb.displayFixtures().find((f) => f.id === 'F1')!.display.intensity).toBe(25);
  });

  it('fade 0 = 瞬时跳转，无过渡', () => {
    const p = defaultProject();
    p.cues = [{ id: 'A', name: 'A', fadeMs: 0, changes: { F1: { intensity: 66 } } }];
    const wb = new Workbench(p);
    wb.recall('A');
    expect(wb.transition).toBeNull();
    expect(wb.currentOutput().F1.intensity).toBe(66);
  });
});
