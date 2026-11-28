import { describe, expect, it } from 'vitest';
import { defaultCues, defaultFixtures } from '../src/domain/project';
import { countChanges, resolveAll } from '../src/domain/resolve';

describe('稀疏提示解析（继承语义）', () => {
  const fixtures = defaultFixtures();
  const cues = defaultCues();
  const all = resolveAll(cues, fixtures);

  it('默认工程：5 条提示各改 2 项，共 10 项改动', () => {
    expect(fixtures).toHaveLength(3);
    expect(cues).toHaveLength(5);
    expect(countChanges(cues)).toBe(10);
  });

  it('初始全 0，未写属性来源为初始', () => {
    const c1 = all[0];
    expect(c1.state.F2.intensity).toBe(0);
    expect(c1.state.F3.b).toBe(0);
    expect(c1.sources.F2.intensity.kind).toBe('initial');
  });

  it('跳到 C5：未改属性继承最近明确值——这就是“还是上一场的颜色”', () => {
    const c5 = all[4];
    // F2 的 G 在 C2 设为 255，C3–C5 都没再写它
    expect(c5.state.F2.g).toBe(255);
    const src = c5.sources.F2.g;
    expect(src.kind).toBe('cue');
    if (src.kind === 'cue') expect(src.cueId).toBe('C2');
    // F2.R 来自 C4，F1.G 来自 C3
    expect(c5.state.F2.r).toBe(128);
    expect(c5.state.F1.g).toBe(200);
    const srcG = c5.sources.F1.g;
    if (srcG.kind === 'cue') expect(srcG.cueId).toBe('C3');
  });

  it('显式 0 是关闭而非继承：C5 的 F1.亮度 = 0 且来源是 C5 自己', () => {
    const c5 = all[4];
    expect(c5.state.F1.intensity).toBe(0);
    const src = c5.sources.F1.intensity;
    expect(src.kind).toBe('cue');
    if (src.kind === 'cue') expect(src.cueId).toBe('C5');
    // 对比：F1.B 从未被写过，值同为 0 但来源是初始
    expect(c5.state.F1.b).toBe(0);
    expect(c5.sources.F1.b.kind).toBe('initial');
  });

  it('只改颜色的提示不影响亮度继承', () => {
    const c3 = all[2];
    expect(c3.state.F1.g).toBe(200); // 本提示显式
    expect(c3.state.F1.intensity).toBe(80); // 继承 C1
    const src = c3.sources.F1.intensity;
    if (src.kind === 'cue') expect(src.cueId).toBe('C1');
  });
});
