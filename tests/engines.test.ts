import { describe, expect, it } from 'vitest';
import { ExpandedSheet, SparseSheet } from '../src/domain/engines';
import { defaultCues, defaultFixtures } from '../src/domain/project';

function setup() {
  const fixtures = defaultFixtures();
  const cues = defaultCues();
  const exp = new ExpandedSheet();
  exp.rebuild(cues, fixtures, '测试构建');
  const sparse = new SparseSheet();
  sparse.attach(cues, fixtures, '测试挂载');
  return { fixtures, cues, exp, sparse };
}

describe('两路存储结构：完整表 vs 稀疏＋来源索引', () => {
  it('代价记账：完整表 60 值，稀疏 22 值，来源索引另计', () => {
    const { exp, sparse } = setup();
    expect(exp.storedNumbers).toBe(60); // 5 提示 × 3 灯 × 4 属性
    expect(sparse.storedNumbers).toBe(22); // 初始 12 + 改动 10
    expect(sparse.indexEntries).toBe(0); // 尚未解析，索引为空
  });

  it('任意跳转：两路结果与逐条应用所得一致', () => {
    const { exp, sparse } = setup();
    for (let i = 0; i < 5; i++) {
      expect(sparse.recall(i)).toEqual(exp.recall(i));
    }
    expect(sparse.indexEntries).toBe(60); // 5 条 × 12 属性来源
  });

  it('稀疏路乱序跳转：先跳 C5 再跳 C2，结果不变', () => {
    const { exp, sparse } = setup();
    expect(sparse.recall(4)).toEqual(exp.recall(4));
    expect(sparse.recall(1)).toEqual(exp.recall(1));
  });

  it('改 C1：完整表全量重写 60 值，稀疏失效 60 条索引，结果仍一致', () => {
    const { fixtures, cues, exp, sparse } = setup();
    for (let i = 0; i < 5; i++) sparse.recall(i);
    const cues2 = cues.map((c, i) =>
      i === 0 ? { ...c, changes: { F1: { intensity: 80, r: 100 } } } : c,
    );
    exp.rebuildFrom(cues2, fixtures, 0, '编辑C1');
    expect(exp.lastMutationWrites).toBe(60);
    sparse.sync(cues2, fixtures, 0, '编辑C1');
    expect(sparse.lastInvalidatedEntries).toBe(60);
    expect(sparse.storedNumbers).toBe(22); // 存储量不变
    for (let i = 0; i < 5; i++) expect(sparse.recall(i)).toEqual(exp.recall(i));
    expect(sparse.recall(4).state.F1.r).toBe(100);
  });

  it('改 C3：完整表只重写 C3 起 36 值，稀疏只失效 36 条索引', () => {
    const { fixtures, cues, exp, sparse } = setup();
    for (let i = 0; i < 5; i++) sparse.recall(i);
    const cues2 = cues.map((c, i) =>
      i === 2 ? { ...c, changes: { ...c.changes, F2: { b: 90 } } } : c,
    );
    exp.rebuildFrom(cues2, fixtures, 2, '编辑C3');
    expect(exp.lastMutationWrites).toBe(36); // (5-2) × 12
    sparse.sync(cues2, fixtures, 2, '编辑C3');
    expect(sparse.lastInvalidatedEntries).toBe(36);
    for (let i = 0; i < 5; i++) expect(sparse.recall(i)).toEqual(exp.recall(i));
    expect(sparse.recall(4).state.F2.b).toBe(90);
  });

  it('删除来源提示 C2：后续提示的 F2.G 回落到初始 0，来源更新', () => {
    const { fixtures, cues, exp, sparse } = setup();
    const cues2 = cues.filter((c) => c.id !== 'C2');
    exp.rebuildFrom(cues2, fixtures, 1, '删除C2');
    sparse.sync(cues2, fixtures, 1, '删除C2');
    const last = sparse.recall(cues2.length - 1);
    expect(last.state.F2.g).toBe(0);
    expect(last.sources.F2.g.kind).toBe('initial');
    expect(last.state.F2.intensity).toBe(0);
    for (let i = 0; i < cues2.length; i++) expect(sparse.recall(i)).toEqual(exp.recall(i));
  });

  it('移动提示：交换 C2/C3 后两路仍一致', () => {
    const { fixtures, cues, exp, sparse } = setup();
    const cues2 = [...cues];
    [cues2[1], cues2[2]] = [cues2[2], cues2[1]];
    exp.rebuildFrom(cues2, fixtures, 1, '移动');
    sparse.sync(cues2, fixtures, 1, '移动');
    for (let i = 0; i < cues2.length; i++) expect(sparse.recall(i)).toEqual(exp.recall(i));
  });
});
