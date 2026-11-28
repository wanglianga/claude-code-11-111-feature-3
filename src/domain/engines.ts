import {
  applyCue,
  countChanges,
  initialSourceMap,
  initialStateMap,
  resolveAll,
  snapshotOf,
} from './resolve';
import {
  ATTRS,
  AttrKey,
  AttrSource,
  Cue,
  EngineKind,
  Fixture,
  FixtureState,
  ResolvedCue,
} from './types';

export interface EngineStats {
  kind: EngineKind;
  label: string;
  /** 实际存储的数值单元个数 */
  storedNumbers: number;
  /** 来源索引条目数（稀疏路另计） */
  indexEntries: number;
  /** 上次变更的代价描述 */
  lastMutation: string;
  note: string;
}

export interface CueEngine {
  readonly kind: EngineKind;
  /** 任意调用：返回该提示的完整目标与逐属性来源 */
  recall(cueIndex: number): ResolvedCue;
  stats(): EngineStats;
}

/**
 * 路线一：完整表。预先展开每条提示 × 每灯 × 4 属性的全部目标值，
 * 跳转直读 O(1)；但前序提示被改动后，必须向后传播重建。
 */
export class ExpandedSheet implements CueEngine {
  readonly kind = 'expanded' as const;
  private table: ResolvedCue[] = [];
  private fixtureCount = 0;
  private cueCount = 0;
  storedNumbers = 0;
  lastMutationWrites = 0;
  lastMutationLabel = '尚未构建';

  rebuild(cues: Cue[], fixtures: Fixture[], label = '全量重建'): void {
    this.table = resolveAll(cues, fixtures);
    this.fixtureCount = fixtures.length;
    this.cueCount = cues.length;
    this.storedNumbers = cues.length * fixtures.length * ATTRS.length;
    this.lastMutationWrites = this.storedNumbers;
    this.lastMutationLabel = label;
  }

  /** 前序改动后的传播重建：保留 fromIndex 之前的快照，只重写其后的行 */
  rebuildFrom(cues: Cue[], fixtures: Fixture[], fromIndex: number, label: string): void {
    if (fromIndex <= 0 || fromIndex > this.table.length || fixtures.length !== this.fixtureCount) {
      this.rebuild(cues, fixtures, `${label}（结构变化，退化为全量重建）`);
      return;
    }
    const prev = this.table[fromIndex - 1];
    const state = structuredClone(prev.state);
    const sources = structuredClone(prev.sources);
    this.table.length = fromIndex;
    for (let i = fromIndex; i < cues.length; i++) {
      applyCue(state, sources, cues[i], i);
      this.table.push(snapshotOf(cues[i], i, state, sources));
    }
    this.cueCount = cues.length;
    this.storedNumbers = cues.length * fixtures.length * ATTRS.length;
    this.lastMutationWrites = (cues.length - fromIndex) * fixtures.length * ATTRS.length;
    this.lastMutationLabel = label;
  }

  recall(cueIndex: number): ResolvedCue {
    const r = this.table[cueIndex];
    if (!r) throw new Error(`完整表中没有提示 #${cueIndex + 1}`);
    return r;
  }

  stats(): EngineStats {
    return {
      kind: 'expanded',
      label: '完整表（预先展开）',
      storedNumbers: this.storedNumbers,
      indexEntries: 0,
      lastMutation: `${this.lastMutationLabel}：重写 ${this.lastMutationWrites} 个数值`,
      note: `存 ${this.cueCount} 条提示 × ${this.fixtureCount} 灯 × 4 属性 = ${this.storedNumbers} 个数值；跳转直读，但前序改动要向后传播重建。`,
    };
  }
}

/**
 * 路线二：稀疏改动 + 来源索引。只存初始 12 值与各提示的改动值，
 * 调用时沿提示链解析来源；解析结果缓存为来源索引，前序改动只需失效受影响条目。
 */
export class SparseSheet implements CueEngine {
  readonly kind = 'sparse' as const;
  private cues: Cue[] = [];
  private fixtures: Fixture[] = [];
  /** 来源索引缓存：cueIndex -> 该提示的完整解析（含逐属性来源） */
  private cache = new Map<number, ResolvedCue>();
  storedNumbers = 0;
  lastInvalidatedEntries = 0;
  lastMutationLabel = '尚未挂载';
  resolvedTotal = 0;

  attach(cues: Cue[], fixtures: Fixture[], label: string): void {
    this.cues = cues;
    this.fixtures = fixtures;
    this.cache.clear();
    this.storedNumbers = fixtures.length * ATTRS.length + countChanges(cues);
    this.lastInvalidatedEntries = 0;
    this.lastMutationLabel = label;
  }

  /** 前序改动后的失效管理：丢弃 fromIndex 及之后的来源索引条目 */
  sync(cues: Cue[], fixtures: Fixture[], fromIndex: number, label: string): void {
    this.cues = cues;
    this.fixtures = fixtures;
    let dropped = 0;
    for (const k of Array.from(this.cache.keys())) {
      if (k >= fromIndex) {
        this.cache.delete(k);
        dropped++;
      }
    }
    this.lastInvalidatedEntries = dropped * fixtures.length * ATTRS.length;
    this.storedNumbers = fixtures.length * ATTRS.length + countChanges(cues);
    this.lastMutationLabel = label;
  }

  recall(cueIndex: number): ResolvedCue {
    const hit = this.cache.get(cueIndex);
    if (hit) return hit;
    // 从最近的缓存条目继续解析；没有则从初始状态逐条应用
    let j = cueIndex - 1;
    while (j >= 0 && !this.cache.has(j)) j--;
    let state: Record<string, FixtureState>;
    let sources: Record<string, Record<AttrKey, AttrSource>>;
    let start: number;
    if (j >= 0) {
      const p = this.cache.get(j)!;
      state = structuredClone(p.state);
      sources = structuredClone(p.sources);
      start = j + 1;
    } else {
      state = initialStateMap(this.fixtures);
      sources = initialSourceMap(this.fixtures);
      start = 0;
    }
    for (let k = start; k <= cueIndex; k++) {
      applyCue(state, sources, this.cues[k], k);
      this.cache.set(k, snapshotOf(this.cues[k], k, state, sources));
      this.resolvedTotal++;
    }
    return this.cache.get(cueIndex)!;
  }

  get indexEntries(): number {
    return this.cache.size * this.fixtures.length * ATTRS.length;
  }

  stats(): EngineStats {
    const changes = countChanges(this.cues);
    return {
      kind: 'sparse',
      label: '稀疏改动 + 来源索引',
      storedNumbers: this.storedNumbers,
      indexEntries: this.indexEntries,
      lastMutation: `${this.lastMutationLabel}：失效来源索引 ${this.lastInvalidatedEntries} 条`,
      note: `存初始 ${this.fixtures.length * ATTRS.length} + 改动 ${changes} = ${this.storedNumbers} 个数值，另计来源索引（当前缓存 ${this.indexEntries} 条，累计解析 ${this.resolvedTotal} 条提示）；调用时解析来源，前序改动只需失效缓存。`,
    };
  }
}
