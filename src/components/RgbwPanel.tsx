import { useMemo, useState } from 'react';
import { formatMs } from '../domain/clock';
import {
  CalibrationMatrix,
  defaultCalibration,
  describeMatrixIssue,
  fmt,
  interpolateTarget,
  isFiniteNumber,
  OBJECTIVE_LABEL,
  RGB,
  RGBW_KEYS,
  RGBW_LABEL,
  RgbwObjective,
  validateMatrix,
} from '../domain/rgbw';
import { Workbench } from '../domain/workbench';

type CellMap = string[][]; // 3 行 × 4 列文本

function matrixToCells(m: CalibrationMatrix): CellMap {
  return m.map((row) => row.map((v) => String(v)));
}

function parseCells(cells: CellMap): { ok: boolean; matrix: number[][]; bad: string[] } {
  const bad: string[] = [];
  const matrix = cells.map((row, i) =>
    row.map((txt, j) => {
      const n = Number(txt);
      if (!isFiniteNumber(n)) {
        bad.push(`第 ${i + 1} 行第 ${j + 1} 列（${RGBW_LABEL[RGBW_KEYS[j]]} 路）不是合法数值`);
        return Number.NaN;
      }
      return n;
    }),
  );
  return { ok: bad.length === 0, matrix, bad };
}

function rgbCss(c: [number, number, number] | null): string {
  if (!c) return '#222';
  const v = c.map((x) => Math.min(255, Math.max(0, Math.round(x * 255))));
  return `rgb(${v[0]},${v[1]},${v[2]})`;
}

/** RGBW 四路模拟面板：目标/校准编辑、可达性、四推子、还原色与渐变（全部本地虚构） */
export function RgbwPanel({ wb }: { wb: Workbench }) {
  const cfg = wb.rgbw;
  const rt = wb.rgbwTransition;
  const solution = wb.currentRgbwSolution();
  const currentTarget = wb.currentRgbwTarget();

  // 目标编辑（本地文本，应用时才写回）
  const [targetCells, setTargetCells] = useState<Record<keyof RGB, string>>(() => ({
    r: String(cfg.target.r),
    g: String(cfg.target.g),
    b: String(cfg.target.b),
  }));
  // 校准编辑（本地文本，暂存为待验证时才写回）
  const [matrixCells, setMatrixCells] = useState<CellMap>(() =>
    matrixToCells(cfg.pendingCalibration ?? cfg.calibration),
  );
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const parsed = useMemo(() => parseCells(matrixCells), [matrixCells]);
  const liveValidation = parsed.ok ? validateMatrix(parsed.matrix) : null;
  const hasPending = cfg.pendingCalibration !== null;

  const applyTarget = () => {
    const t: RGB = {
      r: Number(targetCells.r),
      g: Number(targetCells.g),
      b: Number(targetCells.b),
    };
    const err = wb.setRgbwTarget(t);
    if (err) setNotice({ kind: 'err', text: err });
    else setNotice({ kind: 'ok', text: '逻辑目标已更新（调用后开始渐变到该目标）' });
  };

  const stagePending = () => {
    if (!parsed.ok) {
      setNotice({ kind: 'err', text: parsed.bad.join('；') });
      return;
    }
    wb.setPendingCalibration(parsed.matrix);
    setNotice({
      kind: 'ok',
      text: '已暂存为待验证新矩阵；当前播放仍用旧校准，点「调用并采用」验证通过后才生效。',
    });
  };

  const recall = () => {
    const err = wb.recallRgbw();
    if (err) setNotice({ kind: 'err', text: err });
    else {
      setNotice({ kind: 'ok', text: '调用成功：新校准（若有待验证且合法）已采用，渐变按冻结矩阵逐帧求值。' });
      setMatrixCells(matrixToCells(wb.rgbw.calibration));
    }
  };

  const discard = () => {
    wb.discardPendingCalibration();
    setMatrixCells(matrixToCells(wb.rgbw.calibration));
    setNotice({ kind: 'ok', text: '已放弃待验证矩阵，编辑框恢复为当前生效校准。' });
  };

  const stopAndFreeze = () => {
    wb.stopRgbwTransition();
    setTargetCells({
      r: String(wb.rgbw.target.r),
      g: String(wb.rgbw.target.g),
      b: String(wb.rgbw.target.b),
    });
  };

  const progress = rt
    ? Math.min(1, Math.max(0, (wb.clock.nowMs - rt.startMs) / rt.durationMs))
    : 1;
  const previewMid = rt ? interpolateTarget(rt.from, rt.to, 0.5) : null;

  return (
    <div className="rgbw">
      <div className="info">
        同一逻辑色可由不同 RGBW 驱动合成。校准为<b>非负 3×4 矩阵</b>（R/G/B/W 各列＝单位驱动对三个
        <b>虚构分量</b>的贡献），驱动均 0–1，每帧乘回矩阵与目标各分量误差不超过百万分之一（1e-6）。
        总和只代表<b>模拟消耗</b>，1−最大驱动只代表<b>最小调节余量</b>——不写真实瓦数、不借偏色省指标、不声称真实色度。
      </div>

      {notice && <p className={notice.kind === 'err' ? 'error' : 'ok'}>{notice.text}</p>}
      {hasPending && (
        <p className="rgbw-pending">
          ⚠ 存在「待验证」新矩阵：当前播放仍固定使用旧校准，点「调用并采用」且验证通过后才会采用；
          <button className="linkish" onClick={discard}>
            放弃待验证
          </button>
        </p>
      )}
      {rt && (
        <p className="tag on rgbw-fade-tag">
          RGBW 渐变中 {Math.round(progress * 100)}%（矩阵/目标已在调用时冻结，t=
          {formatMs(wb.clock.nowMs)}）
        </p>
      )}

      <div className="rgbw-grid">
        {/* 左：目标与控制目标 */}
        <div className="rgbw-col">
          <h4>逻辑目标（虚构三分量，0–1）</h4>
          <div className="row">
            {(['r', 'g', 'b'] as const).map((k) => (
              <label key={k} className="fld">
                {k.toUpperCase()}
                <input
                  style={{ width: 72 }}
                  value={targetCells[k]}
                  onChange={(e) => setTargetCells({ ...targetCells, [k]: e.target.value })}
                />
              </label>
            ))}
            <button onClick={applyTarget}>应用目标</button>
          </div>
          {targetIssuesHint(targetCells)}

          <h4 style={{ marginTop: 12 }}>控制目标</h4>
          <div className="row">
            {(['minTotal', 'minMax'] as RgbwObjective[]).map((o) => (
              <button
                key={o}
                className={cfg.objective === o ? 'on' : ''}
                onClick={() => wb.setRgbwObjective(o)}
                title={OBJECTIVE_LABEL[o]}
              >
                {o === 'minTotal' ? '最小总驱动' : '最小最大单路'}
              </button>
            ))}
          </div>
          <p className="dim">
            {cfg.objective === 'minTotal'
              ? '优先最小化 ∑驱动（模拟消耗）；次目标按 R/G/B/W 字典序最小保证确定性。'
              : '优先最小化 max(单路) 以留调节余量；次目标同样按 R/G/B/W 字典序最小。'}
          </p>

          <h4 style={{ marginTop: 12 }}>渐变与调用</h4>
          <div className="row">
            <label className="fld">
              渐变(ms)
              <input
                style={{ width: 80 }}
                value={String(cfg.fadeMs)}
                onChange={(e) => wb.setRgbwFade(Number(e.target.value))}
              />
            </label>
            <button className="primary" onClick={recall}>
              调用并采用
            </button>
            <button disabled={!rt} onClick={stopAndFreeze}>
              停止并固化当前
            </button>
          </div>
          <p className="dim">
            渐变先在逻辑目标空间插值，再<b>每帧重新求驱动</b>（不直接插两端驱动解）；矩阵在调用时冻结。
          </p>
          {previewMid && (
            <p className="dim">
              本段中点插值目标：({fmt(previewMid.r)}, {fmt(previewMid.g)}, {fmt(previewMid.b)})
            </p>
          )}
        </div>

        {/* 右：校准矩阵编辑 */}
        <div className="rgbw-col">
          <h4>校准矩阵（非负 3×4，行＝虚构分量，列＝R/G/B/W 路）</h4>
          <table className="matrix">
            <thead>
              <tr>
                <th></th>
                {RGBW_KEYS.map((k) => (
                  <th key={k}>{RGBW_LABEL[k]} 路</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {matrixCells.map((row, i) => (
                <tr key={i}>
                  <th>{['r', 'g', 'b'][i]}</th>
                  {row.map((txt, j) => (
                    <td key={j}>
                      <input
                        value={txt}
                        onChange={(e) => {
                          const next = matrixCells.map((r) => [...r]);
                          next[i][j] = e.target.value;
                          setMatrixCells(next);
                        }}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row">
            <button onClick={stagePending}>暂存为待验证</button>
            <button
              onClick={() => setMatrixCells(matrixToCells(defaultCalibration()))}
              title="单位 RGB 轴 + W=(1,1,1)"
            >
              重置为默认矩阵
            </button>
            <button onClick={() => setMatrixCells(matrixToCells(wb.rgbw.calibration))}>
              载入当前生效矩阵
            </button>
          </div>
          <MatrixValidationHint parsed={parsed} validation={liveValidation} />
        </div>
      </div>

      {/* 下：当前帧求解结果 */}
      <div className="rgbw-result">
        <h4>
          当前帧求值
          <span className="dim">
            {' '}
            目标 ({fmt(currentTarget.r)}, {fmt(currentTarget.g)}, {fmt(currentTarget.b)}) ·{' '}
            {OBJECTIVE_LABEL[cfg.objective]}
            {rt ? ' · 使用冻结矩阵' : ' · 使用当前矩阵'}
          </span>
        </h4>
        {solution.reachable ? (
          <>
            <div className="faders">
              {RGBW_KEYS.map((k, i) => (
                <div key={k} className="fader">
                  <div className="fader-head">
                    <b>{RGBW_LABEL[k]}</b>
                    <span className="mono">{fmt(solution.drive![i])}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.001}
                    value={solution.drive![i]}
                    readOnly
                  />
                </div>
              ))}
            </div>
            <div className="row rgbw-metrics">
              <span>
                模拟总驱动 ∑d：<b>{fmt(solution.totalDrive)}</b>
              </span>
              <span>
                最大单路 max(d)：<b>{fmt(solution.maxDrive)}</b>
              </span>
              <span>
                最小调节余量 1−max：<b>{fmt(solution.headroom)}</b>
              </span>
              <span>
                乘回最大误差：<b>{fmt(Math.max(...solution.residual!), 6)}</b>（≤1e-6）
              </span>
              <span className="row" style={{ gap: 6 }}>
                还原色
                <span className="sw rgbw-sw" style={{ background: rgbCss(solution.restored) }} />
                <span className="mono dim">
                  ({fmt(solution.restored![0])}, {fmt(solution.restored![1])},{' '}
                  {fmt(solution.restored![2])})
                </span>
              </span>
            </div>
          </>
        ) : (
          <p className="error">不可达 / 非法：{solution.reason}（不会截断超限值后报成功）</p>
        )}
      </div>
    </div>
  );
}

function targetIssuesHint(cells: Record<keyof RGB, string>) {
  const bad: string[] = [];
  (['r', 'g', 'b'] as const).forEach((k) => {
    const n = Number(cells[k]);
    if (!isFiniteNumber(n)) bad.push(`${k.toUpperCase()} 不是合法数值`);
    else if (n < 0) bad.push(`${k.toUpperCase()} 为负`);
  });
  if (bad.length === 0)
    return <p className="dim">数值合法；是否在容量内可达由下方求值实时判定。</p>;
  return <p className="error">{bad.join('；')}（应用将被拒绝）</p>;
}

function MatrixValidationHint({
  parsed,
  validation,
}: {
  parsed: { ok: boolean; bad: string[] };
  validation: ReturnType<typeof validateMatrix> | null;
}) {
  if (!parsed.ok) return <p className="error">{parsed.bad.join('；')}</p>;
  if (!validation) return null;
  if (validation.ok)
    return <p className="ok">✓ 形状 3×4、全部非负且无全零贡献列；可暂存为待验证矩阵。</p>;
  return (
    <p className="error">
      校验未通过：
      {validation.issues.map(describeMatrixIssue).join('；')}（调用时将被拒绝，不会采用）
    </p>
  );
}
