import { DATA_CREDITS } from '../data/credits';
import type { TranslateFn } from '../i18n';
import { Panel } from './primitives';

/** 右のパネルの「クレジット」タブ：同梱した外部のデータ・画像の出典と使用許諾（src/data/credits.ts） */
export function CreditsPanel({ t }: { t: TranslateFn }) {
  return (
    <Panel title={t('credits.title')}>
      <p className="mb-3 text-xs leading-relaxed text-slate-400">{t('credits.intro')}</p>
      <ul className="space-y-3">
        {DATA_CREDITS.map((c) => (
          <li key={c.id} className="text-xs leading-relaxed">
            <div className="font-semibold text-slate-200">{c.attribution}</div>
            <div className="text-slate-400">{t(`credits.items.${c.id}`)}</div>
            {c.details && (
              <ul className="mt-1 list-disc pl-4 text-[11px] text-slate-500">
                {c.details.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            )}
            <div className="text-slate-400">
              {t('credits.license')}：{' '}
              <a className="text-cyan-300 underline hover:text-cyan-200" href={c.licenseUrl} target="_blank" rel="noreferrer noopener">
                {c.license}
              </a>
              {' ／ '}
              <a className="text-cyan-300 underline hover:text-cyan-200" href={c.url} target="_blank" rel="noreferrer noopener">
                {t('credits.source')}
              </a>
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
