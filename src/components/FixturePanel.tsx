import { Workbench } from '../domain/workbench';

/** 虚构灯具列表面板：基础值（引擎输出）与显示值（经总控）对照 */
export function FixturePanel({ wb }: { wb: Workbench }) {
  const rows = wb.displayFixtures();
  return (
    <div className="panel fixtures">
      <h3>虚拟灯具</h3>
      <p className="dim">虚构设备，不连接任何真实灯具。</p>
      {rows.map((f) => (
        <div key={f.id} className="fixture-card">
          <input
            className="fname"
            value={f.name}
            onChange={(e) => wb.renameFixture(f.id, e.target.value)}
          />
          <div className="dim">{f.model}</div>
          <table>
            <thead>
              <tr>
                <th></th>
                <th>亮度</th>
                <th>R</th>
                <th>G</th>
                <th>B</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>基础</td>
                <td>{f.base.intensity}</td>
                <td>{f.base.r}</td>
                <td>{f.base.g}</td>
                <td>{f.base.b}</td>
              </tr>
              <tr>
                <td>显示</td>
                <td>
                  <b>{f.display.intensity}</b>
                </td>
                <td>{f.display.r}</td>
                <td>{f.display.g}</td>
                <td>{f.display.b}</td>
              </tr>
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
