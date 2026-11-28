import { useEffect, useRef } from 'react';
import { transitionProgress } from '../domain/fade';
import { Workbench } from '../domain/workbench';

/** Canvas 舞台：按模拟时钟当前输出绘制虚构灯具的光束、光池与读数 */
export function StageCanvas({ wb }: { wb: Workbench }) {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const W = canvas.width;
    const H = canvas.height;
    const fixtures = wb.displayFixtures();

    // 背景与地面
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#0d1120');
    bg.addColorStop(1, '#05060c');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    const floorY = Math.round(H * 0.72);
    ctx.fillStyle = '#0a0d16';
    ctx.fillRect(0, floorY, W, H - floorY);
    ctx.strokeStyle = '#2a3350';
    ctx.beginPath();
    ctx.moveTo(0, floorY);
    ctx.lineTo(W, floorY);
    ctx.stroke();

    // 吊杆
    ctx.strokeStyle = '#3a4568';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(0, 36);
    ctx.lineTo(W, 36);
    ctx.stroke();
    ctx.lineWidth = 1;

    for (const f of fixtures) {
      const x = f.x * W;
      const d = f.display;
      const alpha = d.intensity / 100;
      const lampY = 44;

      if (alpha > 0.001) {
        // 光束
        const spread = 70 + 110 * alpha;
        const grad = ctx.createLinearGradient(0, lampY, 0, floorY);
        grad.addColorStop(0, `rgba(${d.r},${d.g},${d.b},${0.5 * alpha})`);
        grad.addColorStop(1, `rgba(${d.r},${d.g},${d.b},${0.05 * alpha})`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(x - 7, lampY);
        ctx.lineTo(x + 7, lampY);
        ctx.lineTo(x + spread / 2, floorY);
        ctx.lineTo(x - spread / 2, floorY);
        ctx.closePath();
        ctx.fill();
        // 光池
        ctx.fillStyle = `rgba(${d.r},${d.g},${d.b},${0.35 * alpha})`;
        ctx.beginPath();
        ctx.ellipse(x, floorY, spread / 2, 12, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // 灯体
      ctx.fillStyle = '#1c2338';
      ctx.fillRect(x - 12, lampY - 12, 24, 14);
      ctx.strokeStyle = '#4a5578';
      ctx.strokeRect(x - 12, lampY - 12, 24, 14);
      if (alpha > 0.001) {
        ctx.fillStyle = `rgba(${d.r},${d.g},${d.b},${Math.max(0.25, alpha)})`;
        ctx.fillRect(x - 9, lampY - 1, 18, 4);
      }

      // 标签读数（显示值 = 基础值经总控缩放后的最终亮度）
      ctx.fillStyle = '#e8ecf8';
      ctx.font = '12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${f.name}  I=${d.intensity}`, x, floorY + 24);
      ctx.fillStyle = '#8b94b8';
      ctx.font = '11px system-ui, sans-serif';
      ctx.fillText(`rgb(${d.r},${d.g},${d.b})`, x, floorY + 40);
      if (f.base.intensity !== d.intensity) {
        ctx.fillText(`基础 ${f.base.intensity}`, x, floorY + 56);
      }
    }

    // 过渡进度条
    const t = wb.transition;
    if (t) {
      const p = transitionProgress(t, wb.clock.nowMs);
      ctx.fillStyle = '#22304f';
      ctx.fillRect(0, H - 8, W, 8);
      ctx.fillStyle = '#5aa2ff';
      ctx.fillRect(0, H - 8, W * p, 8);
      ctx.fillStyle = '#cfe0ff';
      ctx.textAlign = 'left';
      ctx.font = '12px system-ui, sans-serif';
      ctx.fillText(
        `过渡中 →「${t.cueName}」 ${Math.round(p * 100)}%（目标已在调用时固定）`,
        10,
        H - 14,
      );
    }

    // 总控横幅
    if (wb.master < 1) {
      ctx.fillStyle = 'rgba(5,6,12,0.6)';
      ctx.fillRect(0, 0, W, 22);
      ctx.fillStyle = '#ffd479';
      ctx.textAlign = 'left';
      ctx.font = '12px system-ui, sans-serif';
      ctx.fillText(`总控 ${(wb.master * 100).toFixed(0)}%：仅缩放最终亮度，不改颜色与基础值`, 10, 15);
    }

    // 暗场提示
    if (fixtures.every((f) => f.display.intensity === 0)) {
      ctx.fillStyle = '#5b6584';
      ctx.font = '14px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('暗  场', W / 2, H / 2);
    }
  });

  return <canvas ref={ref} width={760} height={360} className="stage-canvas" />;
}
