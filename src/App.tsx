import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { BottomPanels } from './components/BottomPanels';
import { CueEditor } from './components/CueEditor';
import { CuePanel } from './components/CuePanel';
import { FixturePanel } from './components/FixturePanel';
import { StageCanvas } from './components/StageCanvas';
import { Transport } from './components/Transport';
import { idbGet, idbPut, openAppDb } from './db/idb';
import { defaultProject, deserializeProject } from './domain/project';
import { Project } from './domain/types';
import { Workbench } from './domain/workbench';
import { download } from './util/download';

export default function App() {
  const ref = useRef<Workbench | null>(null);
  if (!ref.current) ref.current = new Workbench(defaultProject());
  const wb = ref.current;
  useSyncExternalStore(wb.subscribe, wb.getVersion);

  const [selectedCueId, setSelectedCueId] = useState<string | null>(wb.cues[0]?.id ?? null);
  const [saveState, setSaveState] = useState('尚未保存');

  // 启动：从 IndexedDB 重开工程；之后所有变更自动保存
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const db = await openAppDb();
        const rec = await idbGet<Project>(db, 'default');
        if (cancelled) return;
        if (rec) wb.loadProject(deserializeProject(rec), '重开工程（IndexedDB）');
        wb.onPersist = (p) => {
          setSaveState('保存中…');
          void openAppDb()
            .then((d) => idbPut(d, p))
            .then(() => setSaveState(`已自动保存 ${new Date().toLocaleTimeString()}`))
            .catch(() => setSaveState('保存失败'));
        };
        wb.persistNow();
        setSaveState('已连接 IndexedDB，自动保存');
      } catch {
        setSaveState('IndexedDB 不可用，仅内存运行');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [wb]);

  // 真实帧循环只负责推进模拟时钟；暂停时不产生任何渲染
  useEffect(() => {
    let raf = 0;
    const loop = (t: number) => {
      wb.advanceReal(t);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [wb]);

  const reopen = async () => {
    try {
      const db = await openAppDb();
      const rec = await idbGet<Project>(db, 'default');
      if (rec) wb.loadProject(deserializeProject(rec), '重开工程（手动）');
      else window.alert('IndexedDB 中还没有已保存的工程');
    } catch {
      window.alert('读取 IndexedDB 失败');
    }
  };

  const onImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    file
      .text()
      .then((txt) => {
        try {
          wb.importProject(JSON.parse(txt));
        } catch (err) {
          window.alert(`导入失败：${err instanceof Error ? err.message : String(err)}`);
        }
      })
      .catch(() => window.alert('读取文件失败'));
    e.target.value = '';
  };

  return (
    <div className="app">
      <header>
        <div>
          <h1>排练灯光工作台</h1>
          <div className="dim">
            虚拟灯具 × 模拟时钟 × 纯浏览器（React + TypeScript + Canvas +
            IndexedDB），不连接真实设备
          </div>
        </div>
        <div className="engine-switch">
          <span className="dim">存储结构：</span>
          <button
            className={wb.engineKind === 'expanded' ? 'on' : ''}
            onClick={() => wb.setEngine('expanded')}
          >
            完整表
          </button>
          <button
            className={wb.engineKind === 'sparse' ? 'on' : ''}
            onClick={() => wb.setEngine('sparse')}
          >
            稀疏＋来源索引
          </button>
        </div>
        <div className="actions">
          <button onClick={() => void reopen()}>重开工程</button>
          <button onClick={() => download(`project-${Date.now()}.json`, wb.exportProject())}>
            导出工程JSON
          </button>
          <label className="btn">
            导入工程JSON
            <input type="file" accept=".json,application/json" hidden onChange={onImport} />
          </label>
          <button onClick={() => download(`frames-${Date.now()}.json`, wb.exportFrames())}>
            导出帧记录
          </button>
          <button onClick={() => wb.replayRecallLog()} title="按调用日志的模拟时刻重放，核对同一时刻解释一致">
            复演调用日志
          </button>
          <span className="dim">{saveState}</span>
        </div>
      </header>

      <main>
        <section className="col">
          <FixturePanel wb={wb} />
        </section>
        <section className="col">
          <StageCanvas wb={wb} />
          <Transport wb={wb} />
        </section>
        <section className="col">
          <CuePanel wb={wb} selectedCueId={selectedCueId} onSelect={setSelectedCueId} />
          <CueEditor wb={wb} cueId={selectedCueId} />
        </section>
      </main>

      <BottomPanels wb={wb} />
    </div>
  );
}
