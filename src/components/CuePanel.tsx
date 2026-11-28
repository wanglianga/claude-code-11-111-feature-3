import { ATTRS, Cue } from '../domain/types';
import { Workbench } from '../domain/workbench';

function changeCount(c: Cue): number {
  let n = 0;
  for (const fid of Object.keys(c.changes)) {
    for (const a of ATTRS) if (c.changes[fid][a] !== undefined) n++;
  }
  return n;
}

interface Props {
  wb: Workbench;
  selectedCueId: string | null;
  onSelect: (id: string) => void;
}

/** 提示表：创建/排序/删除只写改动；调用 = 任意跳转 */
export function CuePanel({ wb, selectedCueId, onSelect }: Props) {
  return (
    <div className="panel cue-list">
      <div className="row between">
        <h3>提示表（只写改动）</h3>
        <button
          onClick={() => {
            const id = wb.addCue();
            onSelect(id);
          }}
        >
          ＋新增
        </button>
      </div>
      {wb.cues.map((c, i) => (
        <div
          key={c.id}
          className={`cue-row ${selectedCueId === c.id ? 'sel' : ''}`}
          onClick={() => onSelect(c.id)}
        >
          <span className="idx">{i + 1}</span>
          <div className="cue-main">
            <div>
              {c.name}
              {wb.activeCueId === c.id && <span className="tag on">当前</span>}
              {wb.dirtyCueIds.has(c.id) && <span className="tag dirty">已改未采用</span>}
            </div>
            <div className="dim">
              {c.fadeMs}ms · 改 {changeCount(c)} 项
            </div>
          </div>
          <div className="cue-btns" onClick={(e) => e.stopPropagation()}>
            <button title="从此刻输出渐变到该提示目标" onClick={() => wb.recall(c.id)}>
              调用
            </button>
            <button disabled={i === 0} onClick={() => wb.moveCue(c.id, -1)}>
              ↑
            </button>
            <button disabled={i === wb.cues.length - 1} onClick={() => wb.moveCue(c.id, 1)}>
              ↓
            </button>
            <button
              onClick={() => {
                if (
                  window.confirm(
                    `删除「${c.name}」？\n后续提示中由它提供的属性会重新解析到更早来源（或初始 0）。`,
                  )
                ) {
                  wb.deleteCue(c.id);
                }
              }}
            >
              删
            </button>
          </div>
        </div>
      ))}
      {wb.cues.length === 0 && <p className="dim">没有提示，点「＋新增」创建。</p>}
    </div>
  );
}
