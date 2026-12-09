/**
 * TDE の破片の表示位置（three.js 非依存）。表示単位 r_t = 1、シーン座標 (x, z, −y)。
 *
 * - 近点の前：放物線軌道の星の中心＋内部の配置。潮汐半径の付近から動径方向へ引き伸ばす [ILLUSTRATIVE]
 * - 近点の後：破片ごとの比エネルギーのケプラー軌道（凍結近似）[APPROXIMATION]
 * - 束縛された破片は 1 周して戻ると円盤状に丸まる（円盤形成は計算していない）[APPROXIMATION]
 * - 地平面の内側に入った破片は消す。星の大きさとエネルギー幅は誇張 [ILLUSTRATIVE]
 */
import { TDE_DISPLAY_SPREAD, type TdeSim } from '../../experiments/nbody-lab/scenario';
import { keplerFromPeriapsis } from '../../physics/tde';

/** 星の表示半径（表示単位） */
export const TDE_STAR_RADIUS = 0.07;
/** 引き伸ばしが始まる距離（表示単位） */
const STRETCH_START = 1.3;

const smooth = (a: number, b: number, x: number) => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
};

/**
 * position[3i..] にシーン座標、info[2i..] に [温度 K, 明るさ] を書く。明るさ 0 は呑み込まれた破片。
 */
export function tdeDebrisFrame(sim: TdeSim, position: Float32Array, info: Float32Array): void {
  const { tau, rp, horizon, debris } = sim;
  const R = TDE_STAR_RADIUS;
  const center = keplerFromPeriapsis(1, rp, 0, Math.min(tau, 0));
  const rc = Math.hypot(center.x, center.y);
  const swallowed = sim.outcome === 'swallowed';
  const stretch = swallowed ? 0 : smooth(STRETCH_START, rp, rc);

  for (let i = 0; i < debris.energy.length; i++) {
    const e = debris.energy[i];
    const ox = debris.offset[3 * i] * R;
    const oy = debris.offset[3 * i + 1] * R;
    const oz = debris.offset[3 * i + 2] * R;
    let x: number;
    let y: number;
    let z = oz;
    let temperature = 5800;
    let brightness = 1;

    if (tau < 0) {
      const along = (2 * e * R * stretch) / rc;
      x = center.x * (1 + along) + ox;
      y = center.y * (1 + along) + oy;
      temperature += 3000 * stretch;
      const r = Math.hypot(x, y, z);
      // 地平面に近づくと赤方偏移して暗くなる
      brightness = r > horizon ? (swallowed ? Math.sqrt(1 - horizon / r) : 1) : 0;
      if (swallowed) temperature *= Math.max(brightness, 0.4);
    } else if (rp <= horizon) {
      x = rp;
      y = 0;
      brightness = 0;
    } else {
      const energy = e * TDE_DISPLAY_SPREAD;
      const orbit = keplerFromPeriapsis(1, rp, energy, tau);
      x = orbit.x + 2 * e * R + ox;
      y = orbit.y + oy;
      temperature = 8800;
      if (energy < 0) {
        const period = (2 * Math.PI) / (-2 * energy) ** 1.5;
        const w = smooth(0.85 * period, 1.2 * period, tau);
        if (w > 0) {
          const jitter = debris.offset[3 * i];
          const circular = Math.max(2 * rp, 2.5 * horizon) * (1 + 0.35 * jitter);
          const age = Math.max(tau - period, 0);
          // 角運動量を失ってゆっくり内側へ落ちる（表示上の寿命）[ILLUSTRATIVE]
          const radius = Math.max(circular * Math.exp(-age / 70), Math.max(2 * horizon, 0.2));
          const angle = (tau - period) / circular ** 1.5 + 6.2831853 * debris.offset[3 * i + 1];
          x += w * (radius * Math.cos(angle) - x);
          y += w * (radius * Math.sin(angle) - y);
          z *= 1 + w;
          temperature += w * (9000 + 12000 / (radius + 0.4));
          brightness = 1 - 0.5 * w * smooth(0, 60, age);
        }
      }
    }
    position[3 * i] = x;
    position[3 * i + 1] = z;
    position[3 * i + 2] = -y;
    info[2 * i] = temperature;
    info[2 * i + 1] = brightness;
  }
}
