import { ATTRS, AttrKey, AttrSource, Fixture, ResolvedCue } from './types';

/** 编辑/移动/删除提示后，逐属性对比前后解析结果，指出受影响属性 */
export interface ImpactItem {
  cueIndex: number;
  cueId: string;
  cueName: string;
  fixtureId: string;
  fixtureName: string;
  attr: AttrKey;
  oldValue: number;
  newValue: number;
  oldSource: AttrSource;
  newSource: AttrSource;
}

/** 按 cueId 对齐（删除/移动后索引会变化），只比较两边都存在的提示 */
export function diffResolved(
  before: ResolvedCue[],
  after: ResolvedCue[],
  fixtures: Fixture[],
): ImpactItem[] {
  const beforeById = new Map(before.map((r) => [r.cueId, r]));
  const items: ImpactItem[] = [];
  for (const a of after) {
    const b = beforeById.get(a.cueId);
    if (!b) continue;
    for (const f of fixtures) {
      for (const attr of ATTRS) {
        const bv = b.state[f.id]?.[attr];
        const av = a.state[f.id]?.[attr];
        if (bv === undefined || av === undefined || bv === av) continue;
        items.push({
          cueIndex: a.cueIndex,
          cueId: a.cueId,
          cueName: a.cueName,
          fixtureId: f.id,
          fixtureName: f.name,
          attr,
          oldValue: bv,
          newValue: av,
          oldSource: b.sources[f.id][attr],
          newSource: a.sources[f.id][attr],
        });
      }
    }
  }
  return items;
}

export function describeSource(s: AttrSource): string {
  return s.kind === 'initial' ? '初始(0)' : s.cueName;
}
