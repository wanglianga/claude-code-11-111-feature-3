import {
  ATTR_MAX,
  ATTRS,
  AttrKey,
  AttrSource,
  Cue,
  Fixture,
  FixtureState,
  ResolvedCue,
  zeroState,
} from './types';

export function clampAttr(attr: AttrKey, v: number): number {
  const n = Number.isFinite(v) ? Math.round(v) : 0;
  return Math.min(ATTR_MAX[attr], Math.max(0, n));
}

export function initialStateMap(fixtures: Fixture[]): Record<string, FixtureState> {
  const m: Record<string, FixtureState> = {};
  for (const f of fixtures) m[f.id] = zeroState();
  return m;
}

export function initialSourceMap(fixtures: Fixture[]): Record<string, Record<AttrKey, AttrSource>> {
  const m: Record<string, Record<AttrKey, AttrSource>> = {};
  for (const f of fixtures) {
    m[f.id] = {
      intensity: { kind: 'initial' },
      r: { kind: 'initial' },
      g: { kind: 'initial' },
      b: { kind: 'initial' },
    };
  }
  return m;
}

/** 稀疏改动实际存储的数值个数（显式 0 也计 1 个） */
export function countChanges(cues: Cue[]): number {
  let n = 0;
  for (const c of cues) {
    for (const fid of Object.keys(c.changes)) {
      const attrs = c.changes[fid];
      for (const a of ATTRS) if (attrs[a] !== undefined) n++;
    }
  }
  return n;
}

/** 把一条提示的稀疏改动应用到运行状态上（原地修改，供逐条推进使用） */
export function applyCue(
  state: Record<string, FixtureState>,
  sources: Record<string, Record<AttrKey, AttrSource>>,
  cue: Cue,
  cueIndex: number,
): void {
  for (const [fid, attrs] of Object.entries(cue.changes)) {
    if (!state[fid]) continue;
    for (const attr of ATTRS) {
      const v = attrs[attr];
      if (v === undefined) continue;
      state[fid][attr] = clampAttr(attr, v);
      sources[fid][attr] = { kind: 'cue', cueId: cue.id, cueIndex, cueName: cue.name };
    }
  }
}

export function snapshotOf(
  cue: Cue,
  cueIndex: number,
  state: Record<string, FixtureState>,
  sources: Record<string, Record<AttrKey, AttrSource>>,
): ResolvedCue {
  return {
    cueIndex,
    cueId: cue.id,
    cueName: cue.name,
    state: structuredClone(state),
    sources: structuredClone(sources),
  };
}

/** 基准解析器：从初始状态逐条应用全部提示，得到每条提示的完整目标与来源 */
export function resolveAll(cues: Cue[], fixtures: Fixture[]): ResolvedCue[] {
  const state = initialStateMap(fixtures);
  const sources = initialSourceMap(fixtures);
  return cues.map((cue, i) => {
    applyCue(state, sources, cue, i);
    return snapshotOf(cue, i, state, sources);
  });
}
