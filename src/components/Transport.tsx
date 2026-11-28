import { useState } from 'react';
import { formatMs } from '../domain/clock';
import { Workbench } from '../domain/workbench';

/** 走带控制：模拟时钟 + 总控 */
export function Transport({ wb }: { wb: Workbench }) {
  const [seekText, setSeekText] = useState('0');
  const c = wb.clock;
  return (
    <div className="panel transport">
      <div className="row">
        <span className="clock mono">{formatMs(c.nowMs)}</span>
        <span className="dim">模拟时钟（暂停时调用不会自动推进，用播放/步进推动渐变）</span>
      </div>
      <div className="row">
        <button className="primary" onClick={() => wb.togglePlay()}>
          {c.playing ? '⏸ 暂停' : '▶ 播放'}
        </button>
        <button onClick={() => wb.step(100)}>+0.1s</button>
        <button onClick={() => wb.step(500)}>+0.5s</button>
        <button onClick={() => wb.step(1000)}>+1s</button>
        <label>
          速度{' '}
          <select value={String(c.speed)} onChange={(e) => wb.setSpeed(Number(e.target.value))}>
            {[0.5, 1, 2, 4].map((s) => (
              <option key={s} value={String(s)}>
                ×{s}
              </option>
            ))}
          </select>
        </label>
        <input
          style={{ width: 80 }}
          value={seekText}
          onChange={(e) => setSeekText(e.target.value)}
          placeholder="毫秒"
        />
        <button onClick={() => wb.seek(Number(seekText) || 0)}>定位(ms)</button>
        <button onClick={() => wb.resetClock()}>归零</button>
      </div>
      <div className="row master">
        <span>
          总控 <b>{(wb.master * 100).toFixed(0)}%</b>
        </span>
        <input
          type="range"
          min={0}
          max={100}
          value={Math.round(wb.master * 100)}
          onChange={(e) => wb.setMaster(Number(e.target.value) / 100)}
        />
        <button onClick={() => wb.setMaster(0)}>归 0</button>
        <button onClick={() => wb.setMaster(1)}>恢复</button>
        <span className="dim">只把最终亮度 ×0–1 取整，不改颜色和基础值</span>
      </div>
    </div>
  );
}
