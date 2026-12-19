import type { TelemetryValue } from '../core/types';
import type { TranslateFn } from '../i18n';
import { decodeCompileWhat } from '../render/progressiveLayers';
import { bodyLabel, readSandboxBodies } from './sandboxState';

/**
 * 進捗バーの「どの天体の何をコンパイルしているか」（ユーザーの要望 2026-12-19、ADR 0093）。
 * 例：「地球・地表・雲の上・雲」。岩石惑星の材質は気候の区分ごとに共有なので、その区分で描く天体を並べる（3 天体まで）。
 * 今の場面にその区分の天体がなければ「ほかの区分の惑星（先回り）」
 */
export function compileWhatLines(state: Readonly<Record<string, TelemetryValue>> | undefined, t: TranslateFn): string[] {
  const raw = state?.shaderCompileWhat;
  if (typeof raw !== 'string' || raw === '') return [];
  const rows = readSandboxBodies(state ?? {});
  const name = (id: number) => {
    const r = rows.find((x) => x.id === id);
    return r ? bodyLabel(r.spec, t) : null;
  };
  return decodeCompileWhat(raw).map((w) => {
    if (w.layer === 'background') return t('app.shaderWhat.background');
    const names = w.ids.map(name).filter((x): x is string => x !== null);
    const bodies = names.length > 0 ? names.join(t('meta.lang') === 'en' ? ', ' : '・') : w.scene === 'rocky' ? t('app.shaderWhat.others') : t(`app.shaderWhat.scene.${w.scene}`);
    const view = t(`app.shaderWhat.view.${w.surface ? 'stand' : 'space'}`);
    return w.layer === 'body'
      ? t('app.shaderWhat.itemNoLayer', { bodies, view })
      : t('app.shaderWhat.item', { bodies, view, layer: t(`sandbox.shaderMark.layers.${w.layer}`) });
  });
}

export function ShaderCompileWhat({ state, t, className = '' }: { state: Readonly<Record<string, TelemetryValue>> | undefined; t: TranslateFn; className?: string }) {
  const lines = compileWhatLines(state, t);
  if (lines.length === 0) return null;
  return (
    <div className={`text-[10px] leading-snug text-slate-400 ${className}`}>
      <span className="text-slate-500">{t('app.shaderWhat.now')}</span>
      {lines.map((l, k) => (
        <div key={k} className="truncate pl-2" title={l}>
          {l}
        </div>
      ))}
    </div>
  );
}
