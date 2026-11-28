import { describe, expect, it } from 'vitest';
import { defaultProject } from '../src/domain/project';
import { Workbench } from '../src/domain/workbench';

describe('编辑影响分析与“下次采用”语义', () => {
  it('改 C1 的 R：影响 C1–C5 的 F1.R，并给出来源变化', () => {
    const wb = new Workbench(defaultProject());
    wb.updateCue('C1', { changes: { F1: { intensity: 80, r: 100 } } });
    const items = wb.impact!.items.filter((i) => i.fixtureId === 'F1' && i.attr === 'r');
    expect(items).toHaveLength(5);
    expect(items[0].oldValue).toBe(255);
    expect(items[0].newValue).toBe(100);
  });

  it('删除来源提示 C2：F2 的 G/亮度在后续提示回落初始 0；C4 显式的 R 不受影响', () => {
    const wb = new Workbench(defaultProject());
    wb.deleteCue('C2');
    const items = wb.impact!.items;
    const g = items.filter((i) => i.fixtureId === 'F2' && i.attr === 'g');
    expect(g).toHaveLength(3); // C3 C4 C5
    for (const it of g) {
      expect(it.newValue).toBe(0);
      expect(it.newSource.kind).toBe('initial');
    }
    const inten = items.filter((i) => i.fixtureId === 'F2' && i.attr === 'intensity');
    expect(inten).toHaveLength(3);
    expect(items.filter((i) => i.fixtureId === 'F2' && i.attr === 'r')).toHaveLength(0);
  });

  it('播放编辑只待下次采用：进行中的过渡保持调用时目标', () => {
    const wb = new Workbench(defaultProject());
    wb.recall('C1'); // 目标 F1.I=80,R=255，fade 2000
    wb.updateCue('C1', { changes: { F1: { intensity: 40, r: 10 } } });
    expect(wb.dirtyCueIds.has('C1')).toBe(true);
    wb.step(1000);
    // 过渡仍朝旧目标 80：0→80 一半 = 40（若错用新目标会是 20）
    expect(wb.currentOutput().F1.intensity).toBe(40);
    wb.recall('C1'); // 再次调用 → 采用新值
    expect(wb.transition!.to.F1.intensity).toBe(40);
    expect(wb.transition!.to.F1.r).toBe(10);
    expect(wb.dirtyCueIds.has('C1')).toBe(false);
  });

  it('工程导出/导入后任意调用结果与来源一致（重开工程）', () => {
    const wb = new Workbench(defaultProject());
    wb.setEngine('expanded');
    wb.recall('C5');
    const before = wb.lastRecall!;
    const json = JSON.parse(JSON.stringify(wb.exportProject()));
    const wb2 = new Workbench(defaultProject());
    wb2.importProject(json);
    wb2.recall('C5');
    expect(wb2.lastRecall!.to).toEqual(before.to);
    expect(wb2.lastRecall!.sources).toEqual(before.sources);
    expect(wb2.consistencyCheck()).toBe(true);
  });

  it('复演调用日志：同一模拟时刻重建相同输出', () => {
    const wb = new Workbench(defaultProject());
    wb.recall('C1'); // t=0
    wb.step(1000);
    wb.recall('C3'); // t=1000
    wb.step(500);
    wb.recall('C5'); // t=1500
    wb.step(600); // t=2100，C5 落点
    const outBefore = structuredClone(wb.currentOutput());
    const frameCount = wb.frames.length;
    expect(frameCount).toBeGreaterThan(0);
    wb.replayRecallLog();
    expect(wb.clock.nowMs).toBe(2100);
    expect(wb.currentOutput()).toEqual(outBefore);
    // 复演后帧记录重新生成，末帧与复演前同一时刻输出一致
    const last = wb.frames[wb.frames.length - 1];
    expect(last.fixtures.find((f) => f.id === 'F1')!.base).toEqual(outBefore.F1);
  });
});
