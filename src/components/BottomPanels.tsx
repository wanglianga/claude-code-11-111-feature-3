import { useState } from 'react';
import { formatMs } from '../domain/clock';
import { describeSource } from '../domain/impact';
import { fmt } from '../domain/rgbw';
import { ATTR_LABEL, ATTRS, AttrSource, ResolvedCue } from '../domain/types';
import { Workbench } from '../domain/workbench';
import { download } from '../util/download';
import { RgbwPanel } from './RgbwPanel';

type TabKey = 'provenance' | 'recalls' | 'frames' | 'cost' | 'impact' | 'rgbw';

export function BottomPanels({ wb }: { wb: Workbench }) {
  const [tab, setTab] = useState<TabKey>('provenance');
  const tabs: Array<[TabKey, string]> = [
    ['provenance', '来源解释'],
    ['recalls', '调用日志'],
    ['frames', '帧记录'],
    ['rgbw', 'RGBW四路模拟'],
    ['cost', '存储代价'],
    ['impact', '影响报告'],
  ];
  return (
    <section className="panel bottom">
      <div className="tabs">
        {tabs.map(([k, label]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
            {label}
            {k === 'impact' && wb.impact && wb.impact.items.length > 0
              ? ` (${wb.impact.items.length})`
              : ''}
          </button>
        ))}
      </div>
      {tab === 'provenance' && <ProvenancePanel wb={wb} />}
      {tab === 'recalls' && <RecallLogPanel wb={wb} />}
      {tab === 'frames' && <FramesPanel wb={wb} />}
      {tab === 'rgbw' && <RgbwPanel key={wb.loadEpoch} wb={wb} />}
      {tab === 'cost' && <CostPanel wb={wb} />}
      {tab === 'impact' && <ImpactPanel wb={wb} />}
    </section>
  );
}

function SourceTag({ s, value }: { s: AttrSource; value: number }) {
  if (s.kind === 'initial') return <span className="src initial">初始</span>;
  return (
    <span className="src cue">
      {s.cueName}
      {value === 0 ? '·显式0' : ''}
    </span>
  );
}

function ResolvedTable({ wb, resolved }: { wb: Workbench; resolved: ResolvedCue }) {
  return (
    <table className="prov">
      <thead>
        <tr>
          <th>灯</th>
          {ATTRS.map((a) => (
            <th key={a}>{ATTR_LABEL[a]}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {wb.fixtures.map((f) => (
          <tr key={f.id}>
            <td>{f.name}</td>
            {ATTRS.map((a) => {
              const v = resolved.state[f.id]?.[a];
              const s = resolved.sources[f.id]?.[a];
              if (v === undefined || !s) return <td key={a}>—</td>;
              return (
                <td key={a}>
                  <div className="v">{v}</div>
                  <SourceTag s={s} value={v} />
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** 来源解释：回答“跳到后面的提示，灯为什么还是上一场的颜色” */
function ProvenancePanel({ wb }: { wb: Workbench }) {
  const [mode, setMode] = useState<string>('last');
  let title = '';
  let note = '';
  let resolved: ResolvedCue | null = null;
  if (mode === 'last') {
    if (wb.lastRecall) {
      const e = wb.lastRecall;
      resolved = {
        cueIndex: -1,
        cueId: e.cueId,
        cueName: e.cueName,
        state: e.to,
        sources: e.sources as ResolvedCue['sources'],
      };
      title = `最近调用：t=${formatMs(e.tMs)}「${e.cueName}」 渐变 ${e.fadeMs}ms（${e.engine === 'sparse' ? '稀疏' : '完整表'}路解析）`;
    } else {
      note = '尚未调用任何提示。在右上提示表点「调用」，或切换上方下拉框查看任意提示的解析。';
    }
  } else {
    resolved = wb.inspectResolved(mode);
    if (resolved) {
      title = `解析提示 #${resolved.cueIndex + 1}「${resolved.cueName}」（仅查看目标与来源，不触发调用）`;
    }
  }
  return (
    <div>
      <div className="info">
        为什么跳到后面的提示，灯还是上一场的颜色？—— 每条提示<b>只记录改动</b>
        ；没写的属性不会复位，而是沿用「最近一条明确设置过它的提示」的值（都没有则为初始
        0）。所以跳到后面的提示时，这盏灯的颜色仍来自之前那条提示。下表逐属性标注继承来源。
      </div>
      <div className="row">
        <label>
          查看对象{' '}
          <select value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="last">最近调用的目标</option>
            {wb.cues.map((c, i) => (
              <option key={c.id} value={c.id}>
                #{i + 1} {c.name}
              </option>
            ))}
          </select>
        </label>
        {wb.transition && (
          <span className="tag on">过渡中 →「{wb.transition.cueName}」（目标已在调用时固定）</span>
        )}
      </div>
      {title && <p className="dim">{title}</p>}
      {note && <p className="dim">{note}</p>}
      {resolved && <ResolvedTable wb={wb} resolved={resolved} />}
    </div>
  );
}

function RecallLogPanel({ wb }: { wb: Workbench }) {
  const entries = [...wb.recallLog].reverse();
  return (
    <div>
      <div className="row between">
        <p className="dim">
          每次调用记录：模拟时刻、目标、渐变时长、解析引擎与来源快照（随工程 JSON 导出）。
        </p>
        <button onClick={() => wb.clearRecallLog()}>清空日志</button>
      </div>
      {entries.length === 0 && <p className="dim">暂无调用。</p>}
      {entries.map((e) => {
        let changed = 0;
        for (const fid of Object.keys(e.to)) {
          for (const a of ATTRS) if (e.from[fid]?.[a] !== e.to[fid][a]) changed++;
        }
        return (
          <div key={e.seq} className="log-row">
            <span className="mono">
              #{e.seq} t={formatMs(e.tMs)}
            </span>
            <span>调用「{e.cueName}」</span>
            <span className="dim">
              渐变 {e.fadeMs}ms · {e.engine === 'sparse' ? '稀疏' : '完整表'} · 变化 {changed} 属性
            </span>
          </div>
        );
      })}
    </div>
  );
}

function FramesPanel({ wb }: { wb: Workbench }) {
  const last = wb.frames.slice(-12).reverse();
  return (
    <div>
      <div className="row">
        <button onClick={() => wb.toggleRecording()}>
          {wb.recording ? '⏸ 暂停记录' : '▶ 继续记录'}
        </button>
        <button onClick={() => wb.clearFrames()}>清空</button>
        <button onClick={() => download(`frames-${Date.now()}.json`, wb.exportFrames())}>
          导出帧记录 JSON
        </button>
        <span className="dim">
          {wb.frames.length} / {wb.frameLimit} 帧
          {wb.frames.length >= wb.frameLimit ? '（已达上限，停止记录）' : ''}
        </span>
      </div>
      <p className="dim">
        每帧记录模拟时刻、原因、总控与每灯「基础→显示」值，以及 RGBW
        的当帧目标/校准/驱动/还原；与屏幕同一时刻的读数一致，可对照复核。
      </p>
      <table className="frames">
        <thead>
          <tr>
            <th>#</th>
            <th>t</th>
            <th>原因</th>
            {wb.fixtures.map((f) => (
              <th key={f.id}>{f.name}</th>
            ))}
            <th>RGBW 当帧（目标 → R/G/B/W 驱动）</th>
          </tr>
        </thead>
        <tbody>
          {last.map((fr) => (
            <tr key={fr.seq}>
              <td>{fr.seq}</td>
              <td className="mono">{formatMs(fr.tMs)}</td>
              <td>{fr.reason}</td>
              {fr.fixtures.map((f) => (
                <td key={f.id}>
                  I {f.base.intensity}→<b>{f.display.intensity}</b>
                  <span
                    className="sw"
                    style={{ background: `rgb(${f.display.r},${f.display.g},${f.display.b})` }}
                  />
                </td>
              ))}
              <td className="rgbw-cell">{renderRgbwCell(fr.rgbw)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function renderRgbwCell(s: Workbench['frames'][number]['rgbw']) {
  if (!s) return <span className="dim">—</span>;
  if (!s.reachable)
    return (
      <span className="error" title={s.reason ?? ''}>
        不可达
      </span>
    );
  const t = `(${fmt(s.target.r, 2)},${fmt(s.target.g, 2)},${fmt(s.target.b, 2)})`;
  const d = s.drive!.map((v) => fmt(v, 2)).join(',');
  return (
    <span className="mono" title={`校准已随帧保存；乘回误差 ${fmt(Math.max(...s.residual!), 6)}`}>
      {t} → [{d}]
      <br />
      <span className="dim">
        ∑{fmt(s.totalDrive, 2)} · 余量{fmt(s.headroom, 2)}
      </span>
    </span>
  );
}

/** 存储代价：用实际选定结构记账，两路对照 */
function CostPanel({ wb }: { wb: Workbench }) {
  const e = wb.expanded.stats();
  const s = wb.sparse.stats();
  const ok = wb.consistencyCheck();
  return (
    <div>
      <p className={ok ? 'ok' : 'error'}>
        {ok ? '✓ 两路结构对全部提示的解析结果一致' : '✗ 两路解析不一致！'}
      </p>
      <div className="cost-grid">
        {[e, s].map((st) => (
          <div key={st.kind} className={`cost-card ${wb.engineKind === st.kind ? 'active' : ''}`}>
            <h4>
              {st.label}
              {wb.engineKind === st.kind && <span className="tag on">当前选用</span>}
            </h4>
            <div className="big">
              {st.storedNumbers}
              <span className="dim"> 个数值</span>
            </div>
            {st.kind === 'sparse' && <div>来源索引：{st.indexEntries} 条（另计）</div>}
            <div className="dim">{st.lastMutation}</div>
            <p className="dim">{st.note}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

/** 影响报告：改早期提示后，逐属性列出受影响项 */
function ImpactPanel({ wb }: { wb: Workbench }) {
  const im = wb.impact;
  if (!im) {
    return (
      <p className="dim">
        暂无编辑操作。修改、移动或删除提示后，这里按解析前后对比列出受影响属性。
      </p>
    );
  }
  return (
    <div>
      <p>
        <b>{im.title}</b>{' '}
        <span className="dim">
          t={formatMs(im.atMs)} · 受影响 {im.items.length}{' '}
          项；进行中的过渡不受影响，下次调用采用新值。
        </span>
      </p>
      {im.items.length === 0 && <p className="dim">对后续提示的解析结果没有影响。</p>}
      {im.items.length > 0 && (
        <table className="impact">
          <thead>
            <tr>
              <th>提示</th>
              <th>灯</th>
              <th>属性</th>
              <th>旧值</th>
              <th>新值</th>
              <th>来源变化</th>
            </tr>
          </thead>
          <tbody>
            {im.items.slice(0, 60).map((it, i) => (
              <tr key={i}>
                <td>
                  #{it.cueIndex + 1} {it.cueName}
                </td>
                <td>{it.fixtureName}</td>
                <td>{ATTR_LABEL[it.attr]}</td>
                <td>{it.oldValue}</td>
                <td>
                  <b>{it.newValue}</b>
                </td>
                <td className="dim">
                  {describeSource(it.oldSource)} → {describeSource(it.newSource)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {im.items.length > 60 && <p className="dim">仅显示前 60 条。</p>}
    </div>
  );
}
