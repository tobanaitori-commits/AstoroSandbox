import type { ReactNode } from 'react';
import type { SandboxPresetId } from '../experiments/sandbox/params';
import type { TranslateFn } from '../i18n';
import { Modal } from './layout/Modal';
import { mergeHints, splitHint } from './helpHints';
import { splitNote } from './note';
import { CHALLENGES, EXPERIMENT_LABEL, experimentEntries, galleryGroups, presetIcon, type Challenge, type ExperimentId } from './sceneCatalog';
import { useUiPrefs } from './uiPrefs';

/** カード 1 枚（アイコン・名前・説明の 1 文目） */
function Card({ icon, title, desc, current, onClick }: { icon: string; title: string; desc?: string; current?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={current ? 'true' : undefined}
      className={`flex items-start gap-2 rounded-md border p-2 text-left transition-colors ${
        current ? 'border-cyan-400/80 bg-cyan-950/40' : 'border-slate-700 bg-slate-900/70 hover:border-sky-400/70 hover:bg-slate-800/80'
      }`}
    >
      <span className="text-2xl leading-none" aria-hidden="true">
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium leading-snug text-slate-100">{title}</span>
        {desc && <span className="mt-0.5 block text-[11px] leading-snug text-slate-400">{desc}</span>}
      </span>
    </button>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="mb-5 last:mb-0">
      <h3 className="text-sm font-semibold text-slate-200">{title}</h3>
      {note && <p className="mb-2 text-[11px] text-slate-400">{note}</p>}
      <div className={`grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 ${note ? '' : 'mt-2'}`}>{children}</div>
    </section>
  );
}

/** やってみようのカードの並び（ギャラリーと ? の窓で共通） */
export function ChallengeCards({ t, onChallenge }: { t: TranslateFn; onChallenge: (c: Challenge) => void }) {
  return (
    <>
      {CHALLENGES.map((c) => (
        <Card key={c.id} icon={c.icon} title={t(`ui.challenges.${c.id}.title`)} desc={splitNote(t(`ui.challenges.${c.id}.hint`)).head} onClick={() => onChallenge(c)} />
      ))}
    </>
  );
}

/**
 * シーンのギャラリー（ADR 0057 §11）：やってみよう → サンドボックスのプリセット（組ごと） → 特別なシーン（専用の実験） → 開発用（くわしくのときだけ）
 */
export function SceneGallery({
  t,
  activeId,
  activePreset,
  onClose,
  onPreset,
  onExperiment,
  onChallenge,
}: {
  t: TranslateFn;
  activeId: ExperimentId;
  activePreset: string | null;
  onClose: () => void;
  onPreset: (id: SandboxPresetId) => void;
  onExperiment: (id: ExperimentId) => void;
  onChallenge: (c: Challenge) => void;
}) {
  const { detail } = useUiPrefs();
  const entries = experimentEntries(detail === 'detailed');
  const desc = (key: string) => splitNote(t(key)).head;
  return (
    <Modal title={t('ui.gallery.title')} onClose={onClose} closeLabel={t('ui.gallery.close')} wide>
      <Section title={`🎯 ${t('ui.gallery.challenges')}`}>
        <ChallengeCards t={t} onChallenge={onChallenge} />
      </Section>
      <h3 className="mb-1 text-sm font-semibold text-slate-200">{`🪐 ${t('ui.gallery.scenes')}`}</h3>
      <p className="mb-2 text-[11px] text-slate-400">{t('ui.gallery.scenesNote')}</p>
      {galleryGroups().map((g) => (
        <section key={g.id} className="mb-4">
          <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
            {g.icon} {t(`sandbox.presetGroups.${g.id}`)}
          </h4>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {g.ids.map((id) => (
              <Card
                key={id}
                icon={presetIcon(id)}
                title={t(`sandbox.presets.${id}.title`)}
                desc={desc(`sandbox.presets.${id}.desc`)}
                current={activeId === 'sandbox' && activePreset === id}
                onClick={() => onPreset(id)}
              />
            ))}
          </div>
        </section>
      ))}
      <Section title={`🔭 ${t('ui.gallery.showcases')}`} note={t('ui.gallery.showcasesNote')}>
        {entries
          .filter((e) => e.kind === 'showcase')
          .map((e) => (
            <Card key={e.id} icon={e.icon} title={t(EXPERIMENT_LABEL[e.id])} current={activeId === e.id} onClick={() => onExperiment(e.id)} />
          ))}
      </Section>
      {entries.some((e) => e.kind === 'dev') && (
        <Section title={`🔧 ${t('ui.gallery.dev')}`}>
          {entries
            .filter((e) => e.kind === 'dev')
            .map((e) => (
              <Card key={e.id} icon={e.icon} title={t(EXPERIMENT_LABEL[e.id])} current={activeId === e.id} onClick={() => onExperiment(e.id)} />
            ))}
        </Section>
      )}
    </Modal>
  );
}

/** 操作と遊び方の窓（ADR 0057 §6・12）：操作の説明を 1 項目 1 行に、その下にやってみよう */
export function HelpDialog({ t, hintKeys, onClose, onChallenge }: { t: TranslateFn; hintKeys: readonly string[]; onClose: () => void; onChallenge: (c: Challenge) => void }) {
  const items = mergeHints(hintKeys.map((k) => splitHint(t(k))));
  return (
    <Modal title={t('ui.help.title')} onClose={onClose} closeLabel={t('ui.gallery.close')} wide>
      <h3 className="mb-2 text-sm font-semibold text-slate-200">{t('ui.help.controls')}</h3>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        {items.map((it, i) => (
          <div key={i} className="contents">
            <dt className="whitespace-nowrap">
              <kbd className="rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 font-mono-num text-xs text-slate-100">{it.keys}</kbd>
            </dt>
            <dd className="text-slate-300">{it.desc}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-[11px] text-slate-400">{t('ui.help.keyNote')}</p>
      <h3 className="mb-2 mt-5 text-sm font-semibold text-slate-200">{`🎯 ${t('ui.help.challenges')}`}</h3>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <ChallengeCards t={t} onChallenge={onChallenge} />
      </div>
    </Modal>
  );
}
