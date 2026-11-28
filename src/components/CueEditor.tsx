import { useState } from 'react';
import { describeSource } from '../domain/impact';
import { clampAttr } from '../domain/resolve';
import { ATTR_LABEL, ATTR_MAX, ATTRS, AttrKey, Cue, CueChanges } from '../domain/types';
import { Workbench } from '../domain/workbench';

type CellMap = Record<string, Record<AttrKey, string>>;

function initCells(cue: Cue, fixtureIds: string[]): CellMap {
  const m: CellMap = {};
  for (const fid of fixtureIds) {
    m[fid] = { intensity: '', r: '', g: '', b: '' };
    for (const a of ATTRS) {
      const v = cue.changes[fid]?.[a];
      if (v !== undefined) m[fid][a] = String(v);
    }
  }
  return m;
}

/** 提示编辑器：留空 = 继承最近明确值；填 0 = 显式关闭/清除 */
export function CueEditor({ wb, cueId }: { wb: Workbench; cueId: string | null }) {
  const cue = wb.cues.find((c) => c.id === cueId) ?? null;
  if (!cue) {
    return (
      <div className="panel cue-editor">
        <h3>提示编辑</h3>
        <p className="dim">在上方列表选择一条提示。</p>
      </div>
    );
  }
  return <CueEditorInner key={cue.id} wb={wb} cue={cue} />;
}

function CueEditorInner({ wb, cue }: { wb: Workbench; cue: Cue }) {
  const idx = wb.cues.findIndex((c) => c.id === cue.id);
  const resolved = idx >= 0 ? wb.engine().recall(idx) : null;
  const [name, setName] = useState(cue.name);
  const [fade, setFade] = useState(String(cue.fadeMs));
  const [cells, setCells] = useState<CellMap>(() =>
    initCells(
      cue,
      wb.fixtures.map((f) => f.id),
    ),
  );
  const [error, setError] = useState('');

  const save = () => {
    const changes: CueChanges = {};
    for (const f of wb.fixtures) {
      const row = cells[f.id];
      for (const a of ATTRS) {
        const s = row[a].trim();
        if (s === '') continue;
        const n = Number(s);
        if (!Number.isInteger(n) || n < 0 || n > ATTR_MAX[a]) {
          setError(`「${f.name}」${ATTR_LABEL[a]} 需为 0–${ATTR_MAX[a]} 的整数，或留空表示继承`);
          return;
        }
        (changes[f.id] ??= {})[a] = clampAttr(a, n);
      }
    }
    const fadeMs = Math.max(0, Math.round(Number(fade) || 0));
    setError('');
    wb.updateCue(cue.id, { name: name.trim() || cue.name, fadeMs, changes });
  };

  return (
    <div className="panel cue-editor">
      <h3>
        提示编辑 <span className="dim">#{idx + 1}</span>
      </h3>
      <div className="row">
        <label className="fld">
          名称 <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="fld">
          渐变(ms){' '}
          <input style={{ width: 80 }} value={fade} onChange={(e) => setFade(e.target.value)} />
        </label>
      </div>
      <table className="cells">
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
                const eff = resolved?.state[f.id]?.[a];
                const src = resolved?.sources[f.id]?.[a];
                const explicit = cue.changes[f.id]?.[a] !== undefined;
                return (
                  <td key={a} className={explicit ? 'explicit' : ''}>
                    <input
                      value={cells[f.id][a]}
                      placeholder={eff !== undefined ? `继承 ${eff}` : ''}
                      title={src ? `当前生效 ${eff}，来源：${describeSource(src)}` : ''}
                      onChange={(e) =>
                        setCells({ ...cells, [f.id]: { ...cells[f.id], [a]: e.target.value } })
                      }
                    />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="dim">
        留空 = 继承最近明确值（占位符显示当前生效值）；填 0 = 显式关闭/清除。悬停单元格查看来源。
      </p>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="primary" onClick={save}>
          保存修改
        </button>
        <span className="dim">保存后见「影响报告」；播放中的过渡不受影响，下次调用才采用。</span>
      </div>
    </div>
  );
}
