import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { CameraKeyframe } from '../core/cameraPath';
import { isCaptureActive, type CaptureController, type CaptureState } from '../core/captureController';
import {
  CAPTURE_ASPECTS,
  CAPTURE_DURATION_RANGE,
  CAPTURE_FPS_OPTIONS,
  CAPTURE_SAMPLE_OPTIONS,
  DEFAULT_CAPTURE_SETTINGS,
  totalFrameCount,
  type CaptureAspect,
} from '../core/captureRecorder';
import type { CaptureSubtitleData, EngineTelemetry } from '../core/types';
import type { TranslateFn } from '../i18n';
import { formatValue, translateTelemetryString } from './format';
import { Panel, SubHeading, ToggleButton } from './primitives';

/**
 * 撮影モード UI（Milestone 1C, SPEC §9.2）。状態は CaptureController（React の外）にあり、ここでは購読と操作のみ。
 * 書き出し中は描画ループが止まり、エンジンはオフラインで 1080p を描くので、画面のキャンバスは最後のリアルタイムフレームのまま。
 */

const EMPTY_STATE: CaptureState = {
  settings: DEFAULT_CAPTURE_SETTINGS,
  keyframes: [],
  phase: 'idle',
  progress: null,
  result: null,
  errorKey: null,
  errorDetail: null,
  support: 'unknown',
};
const noopSubscribe = () => () => {};
const emptySnapshot = () => EMPTY_STATE;

export function useCaptureState(controller: CaptureController | null): CaptureState {
  return useSyncExternalStore(controller?.subscribe ?? noopSubscribe, controller?.getSnapshot ?? emptySnapshot);
}

const ASPECT_LABEL: Record<CaptureAspect, string> = { '16:9': 'capture.aspect16x9', '9:16': 'capture.aspect9x16' };

/** 字幕用数値オーバーレイの行（映像時刻 → 実験の数値 → 信頼度バッジの種類） */
export function formatSubtitleLines(data: CaptureSubtitleData | null, videoTimeSec: number, t: TranslateFn): string[] {
  const fmt = (v: string | number | boolean) =>
    typeof v === 'string' && v.startsWith('@') ? translateTelemetryString(v, t) : formatValue(v);
  const parts = [
    t('capture.subtitle.videoTime', { value: videoTimeSec.toFixed(2) }),
    ...(data?.items ?? []).map((it) => t(`capture.subtitle.${it.key}`, { value: fmt(it.value) })),
  ];
  const lines: string[] = [];
  for (let i = 0; i < parts.length; i += 3) lines.push(parts.slice(i, i + 3).join('   '));
  if (data && data.badges.length > 0) lines.push(data.badges.map((b) => `[${t(`badgeLevels.${b}`)}]`).join(' '));
  return lines;
}

function formatClock(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '—';
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** 進捗（frame k / N・経過・残り目安）と直近フレームのサムネイル */
function CaptureProgressView({ controller, state, t }: { controller: CaptureController; state: CaptureState; t: TranslateFn }) {
  const thumb = useRef<HTMLCanvasElement>(null);
  const p = state.progress;
  useEffect(() => {
    const c = thumb.current;
    const src = controller.previewSource;
    if (!c || !src || !p || p.frame === 0) return;
    const g = c.getContext('2d');
    if (!g) return;
    const scale = Math.min(c.width / src.width, c.height / src.height);
    const w = src.width * scale;
    const h = src.height * scale;
    g.fillStyle = '#000';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(src, (c.width - w) / 2, (c.height - h) / 2, w, h);
  }, [controller, p]);
  const ratio = p && p.total > 0 ? p.frame / p.total : 0;
  return (
    <div className="mt-2 space-y-1">
      <p className="text-[11px] text-cyan-200" role="status">
        {t(`capture.phase.${state.phase}`)}
      </p>
      <div className="h-1.5 w-full overflow-hidden rounded bg-slate-800" aria-hidden="true">
        <div className="h-full bg-cyan-400 transition-[width]" style={{ width: `${(ratio * 100).toFixed(1)}%` }} />
      </div>
      {p && (
        <p className="font-mono-num text-[11px] text-slate-300">
          {t('capture.progress', { frame: p.frame, total: p.total })}
          {'  '}
          {t('capture.elapsed', { value: formatClock(p.elapsedMs) })}
          {'  '}
          {t('capture.eta', { value: formatClock(p.etaMs) })}
        </p>
      )}
      <canvas ref={thumb} width={192} height={108} className="block rounded border border-slate-800" aria-label={t('capture.thumbnail')} />
    </div>
  );
}

/** HUD を隠して書き出している間だけ出す最小のオーバーレイ（進捗＋キャンセル） */
export function CaptureOverlay({ controller, state, t }: { controller: CaptureController; state: CaptureState; t: TranslateFn }) {
  return (
    <div className="pointer-events-auto absolute bottom-3 left-3 w-[16rem] rounded-md border border-slate-700/70 bg-slate-950/85 p-3 shadow-lg backdrop-blur-sm">
      <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{t('capture.title')}</h2>
      <CaptureProgressView controller={controller} state={state} t={t} />
      <div className="mt-2">
        <ToggleButton active={false} onClick={() => controller.cancel()}>
          {t('capture.cancel')}
        </ToggleButton>
      </div>
    </div>
  );
}

/** キーフレームの視点名の i18n キー（'overview' は実験ごとに意味が違う） */
function viewLabelKey(view: CameraKeyframe['view'], experimentId: string | null): string {
  if (view === 'earth_comet' || view === 'surface_comet' || view === 'sl9' || view === 'chelyabinsk') {
    return `cometShowcase.views.${view}`;
  }
  if (view === 'binary_bh' || view === 'precession' || view === 'tde' || view === 'three_body') {
    return `nbodyLab.views.${view}`;
  }
  if (view === 'stellar_system') return 'stellarEvolution.view';
  if (view === 'wormhole') return 'wormholeLab.view';
  if (view === 'sandbox') return 'sandbox.view';
  if (view === 'sn1987a' || view === 'type_ia' || view === 'light_echo') {
    return `supernovaLab.views.${view}`;
  }
  if (view === 'zamo' || view === 'prograde') return `kerrBh.observers.${view}`;
  if (view === 'neutron_star' || view === 'white_dwarf' || view === 'brown_dwarf' || view === 'gas_giant') {
    return `compactObjects.bodies.${view}`;
  }
  if (view === 'photosphere' || view === 'interior' || (view === 'overview' && experimentId === 'sun-showcase')) {
    return `sunShowcase.views.${view}`;
  }
  return `bhShowcase.views.${view}`;
}

function KeyframeList({
  keyframes,
  experimentId,
  t,
  onDelete,
  disabled,
}: {
  experimentId: string | null;
  keyframes: readonly CameraKeyframe[];
  t: TranslateFn;
  onDelete: (i: number) => void;
  disabled: boolean;
}) {
  if (keyframes.length === 0) return <p className="text-[11px] leading-snug text-slate-500">{t('capture.noKeyframes')}</p>;
  return (
    <ul className="max-h-32 space-y-0.5 overflow-y-auto">
      {keyframes.map((k, i) => (
        <li key={`${k.timeSec}-${i}`} className="flex items-center justify-between gap-2 text-[11px]">
          <span className="font-mono-num text-slate-200">
            {t('capture.keyframeRow', {
              time: k.timeSec.toFixed(2),
              view: t(viewLabelKey(k.view, experimentId)),
            })}
          </span>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onDelete(i)}
            className="rounded border border-slate-700 px-1.5 py-px text-[10px] text-slate-400 hover:border-rose-400/70 hover:text-rose-200 disabled:opacity-40"
          >
            {t('capture.delete')}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function CapturePanel({ controller, tel, t }: { controller: CaptureController; tel: EngineTelemetry; t: TranslateFn }) {
  const state = useCaptureState(controller);
  const [open, setOpen] = useState(false);
  const [keyTime, setKeyTime] = useState(0);
  const [seedText, setSeedText] = useState(String(state.settings.seed));
  const s = state.settings;
  const active = isCaptureActive(state.phase);
  const total = totalFrameCount(s.durationSec, s.fps);

  useEffect(() => {
    if (open && state.support === 'unknown') void controller.checkSupport();
  }, [open, state.support, controller]);

  const unsupported = state.support === 'no-api' || state.support === 'no-h264';
  const canStart = tel.captureSupported && !active && !unsupported;

  const addKeyframe = () => {
    if (controller.addKeyframe(keyTime)) setKeyTime(Math.round((keyTime + 1) * 100) / 100);
  };

  return (
    <Panel
      title={t('capture.title')}
      action={
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="rounded border border-slate-700 px-1.5 py-px text-[10px] text-slate-400 hover:border-slate-500 hover:text-slate-100"
        >
          {t(open ? 'capture.collapse' : 'capture.expand')}
        </button>
      }
    >
      {!open ? (
        <p className="text-[11px] leading-snug text-slate-500">{t('capture.summary')}</p>
      ) : (
        <div>
          {!tel.captureSupported && <p className="mb-2 text-[11px] leading-snug text-amber-300">{t('capture.unsupportedExperiment')}</p>}
          {unsupported && (
            <p role="alert" className="mb-2 text-[11px] leading-snug text-amber-300">
              {t(`capture.errors.${state.support}`)}
            </p>
          )}
          {state.support === 'checking' && <p className="mb-2 text-[11px] text-slate-500">{t('capture.supportChecking')}</p>}

          <SubHeading>{t('capture.aspect')}</SubHeading>
          <div className="flex flex-wrap gap-1">
            {CAPTURE_ASPECTS.map((a) => (
              <ToggleButton key={a} active={s.aspect === a} disabled={active} onClick={() => controller.setSettings({ aspect: a })}>
                {t(ASPECT_LABEL[a])}
              </ToggleButton>
            ))}
          </div>

          <SubHeading>{`${t('capture.fps')} / ${t('capture.samples')}`}</SubHeading>
          <div className="flex flex-wrap gap-1">
            {CAPTURE_FPS_OPTIONS.map((f) => (
              <ToggleButton key={f} active={s.fps === f} disabled={active} onClick={() => controller.setSettings({ fps: f })}>
                {t('capture.fpsValue', { value: f })}
              </ToggleButton>
            ))}
            <span className="w-2" />
            {CAPTURE_SAMPLE_OPTIONS.map((n) => (
              <ToggleButton
                key={n}
                active={s.samplesPerFrame === n}
                disabled={active}
                onClick={() => controller.setSettings({ samplesPerFrame: n })}
              >
                {t('capture.samplesValue', { value: n })}
              </ToggleButton>
            ))}
          </div>
          <p className="mt-1 text-[11px] leading-snug text-slate-400">{t('capture.samplesHint')}</p>

          <label className="mt-2 block text-[11px] text-slate-400">
            <span className="flex justify-between gap-2">
              <span>{t('capture.duration')}</span>
              <span className="font-mono-num text-slate-100">{t('capture.durationValue', { value: s.durationSec, frames: total })}</span>
            </span>
            <input
              type="range"
              min={CAPTURE_DURATION_RANGE.min}
              max={CAPTURE_DURATION_RANGE.max}
              step={1}
              value={s.durationSec}
              disabled={active}
              aria-label={t('capture.duration')}
              className="mt-1 w-full accent-cyan-400"
              onChange={(e) => controller.setSettings({ durationSec: Number(e.target.value) })}
            />
          </label>

          <label className="mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>{t('capture.seed')}</span>
            <input
              type="number"
              min={0}
              step={1}
              value={seedText}
              disabled={active}
              aria-label={t('capture.seed')}
              className="w-28 rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-right font-mono-num text-[11px] text-slate-100"
              onChange={(e) => setSeedText(e.target.value)}
              onBlur={() => {
                controller.setSettings({ seed: Number(seedText) });
                setSeedText(String(controller.getSnapshot().settings.seed));
              }}
            />
          </label>

          <div className="mt-2 flex flex-wrap gap-1">
            <ToggleButton active={s.subtitles} disabled={active} onClick={() => controller.setSettings({ subtitles: !s.subtitles })}>
              {`${t('capture.subtitles')}: ${t(s.subtitles ? 'hud.on' : 'hud.off')}`}
            </ToggleButton>
            <ToggleButton active={s.hideHud} disabled={active} onClick={() => controller.setSettings({ hideHud: !s.hideHud })}>
              {`${t('capture.hideHud')}: ${t(s.hideHud ? 'hud.on' : 'hud.off')}`}
            </ToggleButton>
          </div>

          <SubHeading>{t('capture.keyframes')}</SubHeading>
          <div className="mb-1 flex items-center gap-1">
            <label className="flex items-center gap-1 text-[11px] text-slate-400">
              <span>{t('capture.keyTime')}</span>
              <input
                type="number"
                min={0}
                step={0.1}
                value={keyTime}
                disabled={active || !tel.captureSupported}
                aria-label={t('capture.keyTime')}
                className="w-16 rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-right font-mono-num text-[11px] text-slate-100"
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v >= 0) setKeyTime(v);
                }}
              />
            </label>
            <ToggleButton active={false} disabled={active || !tel.captureSupported} onClick={addKeyframe}>
              {t('capture.addKeyframe')}
            </ToggleButton>
          </div>
          <KeyframeList
            keyframes={state.keyframes}
            experimentId={tel.experimentId}
            t={t}
            disabled={active}
            onDelete={(i) => controller.removeKeyframe(i)}
          />
          <div className="mt-1 flex flex-wrap gap-1">
            {tel.pathPreviewing ? (
              <ToggleButton active onClick={() => controller.stopPreview()}>
                {t('capture.stopPreview')}
              </ToggleButton>
            ) : (
              <ToggleButton active={false} disabled={active || state.keyframes.length === 0} onClick={() => controller.previewPath()}>
                {t('capture.previewPath')}
              </ToggleButton>
            )}
            <ToggleButton active={false} disabled={active || state.keyframes.length === 0} onClick={() => controller.clearKeyframes()}>
              {t('capture.clearKeyframes')}
            </ToggleButton>
          </div>
          <p className="mt-1 text-[11px] leading-snug text-slate-500">{t('capture.keyframesHint')}</p>

          <SubHeading>{t('capture.export')}</SubHeading>
          {active ? (
            <>
              <CaptureProgressView controller={controller} state={state} t={t} />
              <div className="mt-2">
                <ToggleButton active={false} onClick={() => controller.cancel()}>
                  {t('capture.cancel')}
                </ToggleButton>
              </div>
            </>
          ) : (
            <ToggleButton
              active={false}
              disabled={!canStart}
              onClick={() => void controller.start((d, tv) => formatSubtitleLines(d, tv, t))}
            >
              {t('capture.start', { frames: total })}
            </ToggleButton>
          )}

          {state.phase === 'done' && state.result && (
            <div className="mt-2 text-[11px]">
              <a
                href={state.result.url}
                download={state.result.fileName}
                className="inline-block rounded border border-emerald-400/70 bg-emerald-950/60 px-2 py-1 text-emerald-200 hover:text-emerald-100"
              >
                {t('capture.download', { size: (state.result.sizeBytes / (1024 * 1024)).toFixed(1) })}
              </a>
              <p className="mt-1 break-all font-mono-num text-[10px] text-slate-500">{state.result.fileName}</p>
            </div>
          )}
          {state.phase === 'cancelled' && <p className="mt-2 text-[11px] text-slate-400">{t('capture.phase.cancelled')}</p>}
          {state.phase === 'error' && state.errorKey && (
            <p role="alert" className="mt-2 text-[11px] leading-snug text-amber-300">
              {t(state.errorKey, { message: state.errorDetail ?? '' })}
            </p>
          )}
          {(state.phase === 'done' || state.phase === 'cancelled' || state.phase === 'error') && (
            <div className="mt-1">
              <ToggleButton active={false} onClick={() => controller.dismissResult()}>
                {t('capture.dismiss')}
              </ToggleButton>
            </div>
          )}
          <p className="mt-2 text-[10px] leading-snug text-slate-500">{t('capture.deterministicNote')}</p>
        </div>
      )}
    </Panel>
  );
}
