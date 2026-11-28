import { SimClock } from './clock';
import { CueEngine, ExpandedSheet, SparseSheet } from './engines';
import { applyMaster, sampleTransition, Transition, transitionProgress } from './fade';
import { diffResolved, ImpactItem } from './impact';
import { deserializeProject, newCueId } from './project';
import { initialStateMap, resolveAll } from './resolve';
import {
  CalibrationMatrix,
  cloneMatrix,
  describeMatrixIssue,
  interpolateTarget,
  MatrixValidation,
  RGB,
  RgbwObjective,
  RgbwSolution,
  solveRgbw,
  validateMatrix,
} from './rgbw';
import {
  AttrSource,
  Cue,
  EngineKind,
  Fixture,
  FixtureState,
  Project,
  ResolvedCue,
} from './types';

/** 一次调用的完整记录：时刻、目标、来源快照，随工程 JSON 导出 */
export interface RecallEntry {
  seq: number;
  tMs: number;
  cueId: string;
  cueName: string;
  fadeMs: number;
  engine: EngineKind;
  from: Record<string, FixtureState>;
  to: Record<string, FixtureState>;
  sources: Record<string, Record<string, AttrSource>>;
}

export interface FrameFixture {
  id: string;
  name: string;
  base: FixtureState;
  display: FixtureState;
}

/**
 * 一帧的 RGBW 复核快照：当帧逻辑目标、实际采用的校准（过渡开始时冻结）、
 * 四路驱动与乘回还原色，供工程恢复后逐帧复核。
 */
export interface RgbwFrameSnapshot {
  /** 当帧插值后的逻辑目标（虚构三分量） */
  target: RGB;
  /** 当帧实际采用的 3×4 校准矩阵 */
  calibration: CalibrationMatrix;
  objective: RgbwObjective;
  /** 求解是否成功（不可达/非法矩阵时为 false，并给出原因） */
  reachable: boolean;
  reason: string | null;
  /** 四路驱动 0–1；不可达时为 null */
  drive: [number, number, number, number] | null;
  /** 乘回还原色；不可达时为 null */
  restored: [number, number, number] | null;
  /** 各路乘回误差；不可达时为 null */
  residual: [number, number, number] | null;
  totalDrive: number | null;
  maxDrive: number | null;
  headroom: number | null;
}

/**
 * RGBW 渐变：矩阵、起止逻辑目标与控制目标在开始时刻全部冻结。
 * 与灯光提示一致——播放期间改校准/目标不影响本段，下次调用才采用。
 */
export interface RgbwTransition {
  startMs: number;
  durationMs: number;
  from: RGB;
  to: RGB;
  calibration: CalibrationMatrix;
  objective: RgbwObjective;
}

/** 带模拟时间的帧记录：与屏幕同一时刻的读数一致，可对照核对 */
export interface FrameRecord {
  seq: number;
  tMs: number;
  reason: string;
  master: number;
  activeCueId: string | null;
  transition: {
    cueId: string;
    cueName: string;
    startMs: number;
    durationMs: number;
    progress: number;
  } | null;
  fixtures: FrameFixture[];
  rgbw: RgbwFrameSnapshot | null;
}

export interface ImpactReport {
  title: string;
  atMs: number;
  items: ImpactItem[];
}

export interface DisplayFixture extends Fixture {
  base: FixtureState;
  display: FixtureState;
}

/**
 * 工作台控制器（框架无关，可单测）：
 * 提示表（稀疏改动）→ 两路引擎解析 → 渐变插值 → 总控 → 屏幕/帧记录。
 */
export class Workbench {
  project: Project;
  readonly clock = new SimClock();
  readonly expanded = new ExpandedSheet();
  readonly sparse = new SparseSheet();

  /** 当前过渡：目标在调用时刻固定 */
  transition: Transition | null = null;
  /** 无过渡时的基础输出（上一段过渡的落点或初始值） */
  baseOutput: Record<string, FixtureState> = {};
  activeCueId: string | null = null;
  lastRecall: RecallEntry | null = null;
  recallLog: RecallEntry[] = [];
  frames: FrameRecord[] = [];
  recording = true;
  readonly frameLimit = 5000;
  impact: ImpactReport | null = null;
  /** 编辑后尚未再次调用的提示（播放编辑只待下次采用） */
  readonly dirtyCueIds = new Set<string>();
  /** RGBW 渐变：矩阵/目标/控制目标在开始时刻冻结，播放中改动不影响本段 */
  rgbwTransition: RgbwTransition | null = null;
  onPersist: ((p: Project) => void) | null = null;

  private frameSeq = 0;
  private recallSeq = 0;
  private version = 0;
  /** 工程装载纪元：每次 loadProject 递增，供 UI 重挂载重置本地编辑态 */
  loadEpoch = 0;
  private readonly listeners = new Set<() => void>();
  private persistTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(project: Project) {
    this.project = project;
    this.rebuildEngines('初始装载');
    this.baseOutput = initialStateMap(project.fixtures);
    this.clock.seek(project.simTimeMs || 0);
    this.recordFrame('装载工程');
  }

  get cues(): Cue[] {
    return this.project.cues;
  }
  get fixtures(): Fixture[] {
    return this.project.fixtures;
  }
  get engineKind(): EngineKind {
    return this.project.engineKind;
  }
  get master(): number {
    return this.project.master;
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getVersion = (): number => this.version;

  private emit(): void {
    this.version++;
    for (const fn of this.listeners) fn();
    this.schedulePersist();
  }

  private schedulePersist(): void {
    if (!this.onPersist) return;
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => this.persistNow(), 400);
  }

  persistNow(): void {
    if (!this.onPersist) return;
    this.project.simTimeMs = Math.round(this.clock.nowMs);
    this.onPersist(structuredClone(this.project));
  }

  private rebuildEngines(label: string): void {
    this.expanded.rebuild(this.cues, this.fixtures, `完整表·${label}`);
    this.sparse.attach(this.cues, this.fixtures, `稀疏·${label}`);
  }

  loadProject(p: Project, label = '重开工程'): void {
    this.loadEpoch++;
    this.project = p;
    this.rebuildEngines(label);
    this.baseOutput = initialStateMap(p.fixtures);
    this.transition = null;
    this.rgbwTransition = null;
    this.activeCueId = null;
    this.lastRecall = null;
    this.impact = null;
    this.dirtyCueIds.clear();
    this.clock.pause();
    this.clock.seek(p.simTimeMs || 0);
    this.recordFrame(label);
    this.emit();
  }

  engine(): CueEngine {
    return this.engineKind === 'expanded' ? this.expanded : this.sparse;
  }

  setEngine(kind: EngineKind): void {
    if (this.project.engineKind === kind) return;
    this.project.engineKind = kind;
    this.recordFrame('切换存储结构');
    this.emit();
  }

  // ---- 模拟时钟 ----
  togglePlay(): void {
    this.clock.toggle();
    this.emit();
  }
  setSpeed(s: number): void {
    this.clock.speed = s;
    this.emit();
  }
  step(ms: number): void {
    this.clock.step(ms);
    this.afterAdvance(`步进+${ms}ms`);
  }
  seek(ms: number): void {
    this.clock.seek(ms);
    this.afterAdvance('定位');
  }
  resetClock(): void {
    this.clock.seek(0);
    this.afterAdvance('时钟归零');
  }
  advanceReal(realNow: number): void {
    if (this.clock.advance(realNow)) this.afterAdvance('播放');
  }
  private afterAdvance(reason: string): void {
    this.finalize();
    this.recordFrame(reason);
    this.emit();
  }
  private finalize(): void {
    const t = this.transition;
    if (t && this.clock.nowMs >= t.startMs + t.durationMs) {
      this.baseOutput = structuredClone(t.to);
      this.transition = null;
    }
    const rt = this.rgbwTransition;
    if (rt && this.clock.nowMs >= rt.startMs + rt.durationMs) {
      // 渐变落定：当前逻辑目标即配置目标，清空过渡（输出保持目标解）
      this.rgbwTransition = null;
    }
  }

  // ---- 输出 ----
  currentOutput(): Record<string, FixtureState> {
    if (!this.transition) return this.baseOutput;
    return sampleTransition(this.transition, this.clock.nowMs).state;
  }

  displayFixtures(): DisplayFixture[] {
    const out = this.currentOutput();
    return this.fixtures.map((f) => ({
      ...f,
      base: out[f.id],
      display: applyMaster(out[f.id], this.master),
    }));
  }

  // ---- 调用（任意跳转）----
  recall(cueId: string, fadeOverride?: number, reason = '调用'): boolean {
    const idx = this.cues.findIndex((c) => c.id === cueId);
    if (idx < 0) return false;
    const cue = this.cues[idx];
    const resolved = this.engine().recall(idx);
    // 起点 = 调用那一刻的实际输出（可能是上一段过渡的中途值），不是上条目标
    const from = this.currentOutput();
    const fadeMs = Math.max(0, Math.round(fadeOverride ?? cue.fadeMs));
    const to = structuredClone(resolved.state);
    const entry: RecallEntry = {
      seq: ++this.recallSeq,
      tMs: Math.round(this.clock.nowMs),
      cueId: cue.id,
      cueName: cue.name,
      fadeMs,
      engine: this.engineKind,
      from: structuredClone(from),
      to: structuredClone(to),
      sources: structuredClone(resolved.sources),
    };
    if (fadeMs <= 0) {
      this.baseOutput = to;
      this.transition = null;
    } else {
      this.transition = {
        cueId: cue.id,
        cueName: cue.name,
        startMs: this.clock.nowMs,
        durationMs: fadeMs,
        from: structuredClone(from),
        to,
      };
    }
    this.activeCueId = cue.id;
    this.lastRecall = entry;
    this.recallLog.push(entry);
    this.dirtyCueIds.delete(cue.id);
    this.recordFrame(reason);
    this.emit();
    return true;
  }

  /** 任意查看某条提示的解析目标与来源（不触发调用） */
  inspectResolved(cueId: string): ResolvedCue | null {
    const idx = this.cues.findIndex((c) => c.id === cueId);
    return idx < 0 ? null : this.engine().recall(idx);
  }

  /** 总控：只缩放最终亮度，不改颜色和基础值 */
  setMaster(m: number): void {
    this.project.master = Math.min(1, Math.max(0, m));
    this.recordFrame('总控调整');
    this.emit();
  }

  // ---- RGBW 四路模拟（目标 / 校准 / 控制目标 / 渐变 / 待验证）----
  get rgbw() {
    return this.project.rgbw;
  }

  /** 当前实际采用的校准：渐变中用开始时刻冻结的矩阵，否则用工程当前 calibration */
  activeCalibration(): CalibrationMatrix {
    return this.rgbwTransition ? this.rgbwTransition.calibration : this.project.rgbw.calibration;
  }

  /** 当前控制目标：渐变中同样以开始时刻冻结的为准 */
  activeObjective(): RgbwObjective {
    return this.rgbwTransition ? this.rgbwTransition.objective : this.project.rgbw.objective;
  }

  private rgbwProgress(): number {
    const rt = this.rgbwTransition;
    if (!rt) return 1;
    if (rt.durationMs <= 0) return 1;
    return Math.min(1, Math.max(0, (this.clock.nowMs - rt.startMs) / rt.durationMs));
  }

  /** 当前逻辑目标：渐变中先在逻辑目标空间按模拟时钟插值，再交由求解器逐帧求值 */
  currentRgbwTarget(): RGB {
    const rt = this.rgbwTransition;
    if (!rt) return { ...this.project.rgbw.target };
    return interpolateTarget(rt.from, rt.to, this.rgbwProgress());
  }

  /** 当前帧的完整 RGBW 求解（用冻结/当前校准 + 当前目标 + 当前控制目标） */
  currentRgbwSolution(): RgbwSolution {
    return solveRgbw(this.activeCalibration(), this.currentRgbwTarget(), this.activeObjective());
  }

  /** 供帧记录与导出复核的当帧快照：目标 + 校准 + 驱动 + 还原 + 误差 */
  currentRgbwSnapshot(): RgbwFrameSnapshot {
    const M = this.activeCalibration();
    const target = this.currentRgbwTarget();
    const s = solveRgbw(M, target, this.activeObjective());
    return {
      target,
      calibration: cloneMatrix(M),
      objective: this.activeObjective(),
      reachable: s.reachable,
      reason: s.reason,
      drive: s.drive ? ([...s.drive] as [number, number, number, number]) : null,
      restored: s.restored ? ([...s.restored] as [number, number, number]) : null,
      residual: s.residual ? ([...s.residual] as [number, number, number]) : null,
      totalDrive: s.totalDrive,
      maxDrive: s.maxDrive,
      headroom: s.headroom,
    };
  }

  /** 编辑逻辑目标：非法数值（非有限/负）拒绝并说明，不截断报成功 */
  setRgbwTarget(t: RGB): string | null {
    const issues: string[] = [];
    (['r', 'g', 'b'] as const).forEach((k) => {
      const v = t[k];
      if (!Number.isFinite(v)) issues.push(`目标 ${k.toUpperCase()} 不是合法数值`);
      else if (v < 0) issues.push(`目标 ${k.toUpperCase()} = ${v} 为负`);
    });
    if (issues.length > 0) return issues.join('；');
    this.project.rgbw.target = { r: t.r, g: t.g, b: t.b };
    this.recordFrame('RGBW编辑目标');
    this.emit();
    return null;
  }

  setRgbwObjective(o: RgbwObjective): void {
    if (this.project.rgbw.objective === o) return;
    this.project.rgbw.objective = o;
    this.recordFrame('RGBW切换控制目标');
    this.emit();
  }

  setRgbwFade(ms: number): void {
    this.project.rgbw.fadeMs = Math.max(0, Math.round(Number.isFinite(ms) ? ms : 0));
    this.emit();
  }

  /** 暂存编辑后的新矩阵为“待验证”，不影响当前播放；合法性由 validateMatrix 给出 */
  setPendingCalibration(m: number[][]): void {
    this.project.rgbw.pendingCalibration = m.map((row) => row.map((v) => v));
    this.recordFrame('RGBW编辑校准（待验证）');
    this.emit();
  }

  validatePending(): MatrixValidation {
    return validateMatrix(this.project.rgbw.pendingCalibration);
  }

  discardPendingCalibration(): void {
    if (!this.project.rgbw.pendingCalibration) return;
    this.project.rgbw.pendingCalibration = null;
    this.emit();
  }

  /**
   * 应用/调用 RGBW：待验证矩阵先验证——合法才采用为当前校准，非法则明说且不采用；
   * 随后从“当前那一刻的逻辑目标”起，按渐变时长插值到配置目标，矩阵/目标/控制目标
   * 在开始时刻冻结。播放中的旧渐变不受影响，新校准下次调用才生效。
   */
  recallRgbw(): string | null {
    const cfg = this.project.rgbw;
    if (cfg.pendingCalibration) {
      const v = validateMatrix(cfg.pendingCalibration);
      if (!v.ok) {
        return `新校准未通过验证，本次不采用：${v.issues.map(describeMatrixIssue).join('；')}`;
      }
      cfg.calibration = cloneMatrix(cfg.pendingCalibration);
      cfg.pendingCalibration = null;
    }
    const from = this.currentRgbwTarget();
    cfg.fromTarget = { ...from };
    const to = { ...cfg.target };
    const fadeMs = Math.max(0, Math.round(cfg.fadeMs));
    if (fadeMs <= 0) {
      this.rgbwTransition = null;
    } else {
      this.rgbwTransition = {
        startMs: this.clock.nowMs,
        durationMs: fadeMs,
        from,
        to,
        calibration: cloneMatrix(cfg.calibration),
        objective: cfg.objective,
      };
    }
    this.recordFrame('RGBW调用');
    this.emit();
    return null;
  }

  /** 立即停止 RGBW 渐变，把当前插值目标固化为配置目标 */
  stopRgbwTransition(): void {
    if (!this.rgbwTransition) return;
    this.project.rgbw.target = this.currentRgbwTarget();
    this.rgbwTransition = null;
    this.recordFrame('RGBW停止渐变');
    this.emit();
  }

  // ---- 提示编辑（创建/排序/删除只写改动；进行中的过渡不受影响） ----
  private mutate(label: string, fn: () => number): void {
    const before = resolveAll(this.cues, this.fixtures);
    const fromIndex = fn();
    const after = resolveAll(this.cues, this.fixtures);
    this.impact = {
      title: label,
      atMs: Math.round(this.clock.nowMs),
      items: diffResolved(before, after, this.fixtures),
    };
    this.expanded.rebuildFrom(this.cues, this.fixtures, fromIndex, `完整表·${label}`);
    this.sparse.sync(this.cues, this.fixtures, fromIndex, `稀疏·${label}`);
    this.recordFrame('编辑提示');
    this.emit();
  }

  addCue(): string {
    const id = newCueId();
    this.mutate(`新增提示 #${this.cues.length + 1}`, () => {
      this.project.cues = [
        ...this.cues,
        { id, name: `提示 ${this.cues.length + 1}`, fadeMs: 1000, changes: {} },
      ];
      return this.cues.length - 1;
    });
    return id;
  }

  updateCue(id: string, patch: Partial<Pick<Cue, 'name' | 'fadeMs' | 'changes'>>): void {
    const idx = this.cues.findIndex((c) => c.id === id);
    if (idx < 0) return;
    this.dirtyCueIds.add(id);
    this.mutate(`编辑「${this.cues[idx].name}」`, () => {
      const cs = [...this.cues];
      cs[idx] = { ...cs[idx], ...patch };
      this.project.cues = cs;
      return idx;
    });
  }

  moveCue(id: string, dir: -1 | 1): void {
    const idx = this.cues.findIndex((c) => c.id === id);
    const j = idx + dir;
    if (idx < 0 || j < 0 || j >= this.cues.length) return;
    this.dirtyCueIds.add(id);
    this.dirtyCueIds.add(this.cues[j].id);
    this.mutate(`移动「${this.cues[idx].name}」`, () => {
      const cs = [...this.cues];
      [cs[idx], cs[j]] = [cs[j], cs[idx]];
      this.project.cues = cs;
      return Math.min(idx, j);
    });
  }

  deleteCue(id: string): void {
    const idx = this.cues.findIndex((c) => c.id === id);
    if (idx < 0) return;
    const name = this.cues[idx].name;
    this.dirtyCueIds.add(id);
    this.mutate(`删除「${name}」`, () => {
      this.project.cues = this.cues.filter((c) => c.id !== id);
      return idx;
    });
  }

  renameFixture(id: string, name: string): void {
    this.project.fixtures = this.fixtures.map((f) => (f.id === id ? { ...f, name } : f));
    this.emit();
  }

  // ---- 帧记录 ----
  recordFrame(reason: string): void {
    if (!this.recording || this.frames.length >= this.frameLimit) return;
    const out = this.currentOutput();
    const t = this.transition;
    this.frames.push({
      seq: ++this.frameSeq,
      tMs: Math.round(this.clock.nowMs),
      reason,
      master: this.master,
      activeCueId: this.activeCueId,
      transition: t
        ? {
            cueId: t.cueId,
            cueName: t.cueName,
            startMs: t.startMs,
            durationMs: t.durationMs,
            progress: transitionProgress(t, this.clock.nowMs),
          }
        : null,
      fixtures: this.fixtures.map((f) => ({
        id: f.id,
        name: f.name,
        base: { ...out[f.id] },
        display: applyMaster(out[f.id], this.master),
      })),
      rgbw: this.currentRgbwSnapshot(),
    });
  }

  clearFrames(): void {
    this.frames = [];
    this.frameSeq = 0;
    this.emit();
  }
  toggleRecording(): void {
    this.recording = !this.recording;
    this.emit();
  }
  clearRecallLog(): void {
    this.recallLog = [];
    this.lastRecall = null;
    this.emit();
  }

  /** 复演：按调用日志的模拟时刻重放，用于核对重开工程后同一时刻的解释一致 */
  replayRecallLog(): void {
    const entries = [...this.recallLog];
    const endMs = this.clock.nowMs;
    this.clock.pause();
    this.transition = null;
    this.rgbwTransition = null;
    this.activeCueId = null;
    this.baseOutput = initialStateMap(this.fixtures);
    this.frames = [];
    this.frameSeq = 0;
    this.recallLog = [];
    this.clock.seek(0);
    for (const e of entries) {
      if (!this.cues.some((c) => c.id === e.cueId)) continue;
      this.clock.seek(e.tMs);
      this.recall(e.cueId, e.fadeMs, '复演');
    }
    // 回到复演前的当前时刻，让进行中的过渡按同一时钟落定
    this.clock.seek(endMs);
    this.finalize();
    this.recordFrame('复演结束');
    this.emit();
  }

  /** 两路结构对全部提示的解析结果一致性自检 */
  consistencyCheck(): boolean {
    for (let i = 0; i < this.cues.length; i++) {
      if (JSON.stringify(this.expanded.recall(i)) !== JSON.stringify(this.sparse.recall(i))) {
        return false;
      }
    }
    return true;
  }

  // ---- 导出 / 导入 ----
  exportProject(): Record<string, unknown> {
    const project = structuredClone(this.project);
    project.simTimeMs = Math.round(this.clock.nowMs);
    return {
      app: 'rehearsal-light-workbench',
      kind: 'project',
      version: 1,
      exportedAtReal: new Date().toISOString(),
      simTimeMs: project.simTimeMs,
      project,
      resolvedCues: resolveAll(this.cues, this.fixtures),
      transition: this.transition,
      baseOutput: this.baseOutput,
      currentOutput: this.currentOutput(),
      rgbwTransition: this.rgbwTransition,
      rgbwCurrent: this.currentRgbwSnapshot(),
      recallLog: this.recallLog,
      storageCost: { expanded: this.expanded.stats(), sparse: this.sparse.stats() },
      enginesConsistent: this.consistencyCheck(),
    };
  }

  exportFrames(): Record<string, unknown> {
    return {
      app: 'rehearsal-light-workbench',
      kind: 'frames',
      version: 1,
      exportedAtReal: new Date().toISOString(),
      frameCount: this.frames.length,
      frames: this.frames,
    };
  }

  importProject(obj: unknown): void {
    const o = obj as { app?: string; project?: unknown; recallLog?: RecallEntry[] };
    if (!o || o.app !== 'rehearsal-light-workbench' || !o.project) {
      throw new Error('不是本工作台导出的工程 JSON');
    }
    this.recallLog = Array.isArray(o.recallLog) ? o.recallLog : [];
    this.recallSeq = this.recallLog.length;
    this.loadProject(deserializeProject(o.project), '导入工程');
  }
}
