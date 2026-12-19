import { useId, useRef, type PointerEvent } from 'react';
import {
  HR_VIEW,
  activeTrackMarker,
  hrDiagramPoint,
  hrDiagramTrackPath,
  hrMainSequenceBandPath,
  nearestTrackAge,
} from '../experiments/stellar-evolution/params';
import type { TranslateFn } from '../i18n';
import { STELLAR_TRACKS, trackForMass, trackMarkers, type TrackMarkerId } from '../physics/stellarEvolution';

const TEFF_TICKS = [50000, 20000, 10000, 5000, 3000];
const L_TICKS = [-4, -2, 0, 2, 4, 6];

function starMarkerColor(logTeff: number): string {
  const teff = 10 ** logTeff;
  if (teff < 4200) return '#fb923c';
  if (teff < 7200) return '#fef08a';
  return '#93c5fd';
}

/**
 * インタラクティブ HR 図（主系列帯・領域名・全トラック・段階マーカー・現在の星）：
 * クリックまたはドラッグで進化トラックに沿って年齢・進化段階を連続的に選べる。
 */
export function HrDiagram({
  mass,
  logL,
  logTeff,
  ageYr,
  maxAgeYr,
  collapsed = false,
  caption,
  t,
  onSeekAge,
  onSelectStage,
}: {
  mass: number;
  logL: number;
  logTeff: number;
  ageYr?: number;
  maxAgeYr?: number;
  collapsed?: boolean;
  caption?: string;
  t: TranslateFn;
  onSeekAge: (ageYr: number) => void;
  onSelectStage: (marker: TrackMarkerId, ageYr: number) => void;
}) {
  const gradId = useId();
  const draggingRef = useRef(false);
  const track = trackForMass(mass);
  const v = HR_VIEW;
  const now = hrDiagramPoint(logTeff, logL);
  const corner = hrDiagramPoint(v.logTeffRight, v.logLMin);
  const origin = hrDiagramPoint(v.logTeffLeft, v.logLMax);
  const activeMarker = ageYr !== undefined ? activeTrackMarker(track, ageYr, maxAgeYr) : null;
  const markers = maxAgeYr === undefined ? trackMarkers(track) : trackMarkers(track).filter((m) => track.points[m.index].ageYr <= maxAgeYr);
  const starColor = starMarkerColor(logTeff);

  const posMain = hrDiagramPoint(3.98, 0.7);
  const posRedGiants = hrDiagramPoint(3.52, 2.2);
  const posSupergiants = hrDiagramPoint(3.62, 5.25);
  const posWhiteDwarfs = hrDiagramPoint(4.45, -3.3);

  const seekAt = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return;
    const x = ((e.clientX - rect.left) / rect.width) * v.width;
    const y = ((e.clientY - rect.top) / rect.height) * v.height;
    onSeekAge(nearestTrackAge(track, x, y, maxAgeYr));
  };

  return (
    <figure className="mt-2">
      <svg
        viewBox={`0 0 ${v.width} ${v.height}`}
        className="w-full cursor-crosshair touch-none select-none rounded bg-slate-950/70"
        role="img"
        aria-label={t('stellarEvolution.hrDiagram')}
        onPointerDown={(e) => {
          draggingRef.current = true;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // 合成イベント等では無視
          }
          seekAt(e);
        }}
        onPointerMove={(e) => {
          if (draggingRef.current) seekAt(e);
        }}
        onPointerUp={(e) => {
          draggingRef.current = false;
          try {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
          } catch {
            // 無視
          }
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
        }}
      >
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#60a5fa" stopOpacity="0.22" />
            <stop offset="38%" stopColor="#e0f2fe" stopOpacity="0.14" />
            <stop offset="72%" stopColor="#fde047" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#fb7185" stopOpacity="0.20" />
          </linearGradient>
        </defs>
        <rect x={origin.x} y={origin.y} width={corner.x - origin.x} height={corner.y - origin.y} fill="none" stroke="#334155" />
        {TEFF_TICKS.map((T) => {
          const p = hrDiagramPoint(Math.log10(T), v.logLMin);
          return (
            <g key={T}>
              <line x1={p.x} y1={origin.y} x2={p.x} y2={corner.y} stroke="#1e293b" />
              <text x={p.x} y={v.height - 3} fontSize="7" textAnchor="middle" fill="#64748b">
                {T >= 10000 ? `${T / 1000}k` : T}
              </text>
            </g>
          );
        })}
        {L_TICKS.map((l) => {
          const p = hrDiagramPoint(v.logTeffLeft, l);
          return (
            <g key={l}>
              <line x1={origin.x} y1={p.y} x2={corner.x} y2={p.y} stroke="#1e293b" />
              <text x={3} y={p.y + 2.5} fontSize="7" fill="#64748b">
                {l === 0 ? '1' : `10${l < 0 ? '⁻' : ''}${String(Math.abs(l)).replace(/\d/g, (d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(d)])}`}
              </text>
            </g>
          );
        })}
        <path
          d={hrMainSequenceBandPath()}
          fill={`url(#${gradId})`}
          stroke="#94a3b8"
          strokeOpacity="0.22"
          strokeWidth="0.6"
          pointerEvents="none"
        />
        <g fontSize="6.5" fill="#94a3b8" fillOpacity="0.72" pointerEvents="none">
          <text x={posMain.x} y={posMain.y} textAnchor="middle">
            {t('stellarEvolution.hrRegions.mainSequence')}
          </text>
          <text x={posRedGiants.x} y={posRedGiants.y} textAnchor="middle">
            {t('stellarEvolution.hrRegions.redGiants')}
          </text>
          <text x={posSupergiants.x} y={posSupergiants.y} textAnchor="middle">
            {t('stellarEvolution.hrRegions.supergiants')}
          </text>
          <text x={posWhiteDwarfs.x} y={posWhiteDwarfs.y} textAnchor="middle">
            {t('stellarEvolution.hrRegions.whiteDwarfs')}
          </text>
        </g>
        {STELLAR_TRACKS.filter((tr) => tr !== track).map((tr) => (
          <path key={tr.initialMassSolar} d={hrDiagramTrackPath(tr)} fill="none" stroke="#475569" strokeWidth="0.8" strokeDasharray="2 2" />
        ))}
        {maxAgeYr !== undefined && (
          <path d={hrDiagramTrackPath(track)} fill="none" stroke="#22d3ee" strokeWidth="0.9" strokeOpacity="0.32" strokeDasharray="2 2" />
        )}
        <path d={hrDiagramTrackPath(track, maxAgeYr)} fill="none" stroke="#22d3ee" strokeWidth="1.5" />
        {markers.map((m) => {
          const p = track.points[m.index];
          const at = hrDiagramPoint(p.logTeff, p.logL);
          const isActive = activeMarker === m.marker;
          return (
            <g
              key={m.marker}
              role="button"
              tabIndex={0}
              aria-label={t(`stellarEvolution.markers.${m.marker}`)}
              onPointerDown={(e) => {
                e.stopPropagation();
                draggingRef.current = false;
                onSelectStage(m.marker, p.ageYr);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectStage(m.marker, p.ageYr);
                }
              }}
              className="cursor-pointer"
            >
              <title>{t(`stellarEvolution.markers.${m.marker}`)}</title>
              <circle
                cx={at.x}
                cy={at.y}
                r={isActive ? '3.8' : '3.2'}
                fill={isActive ? '#fde047' : '#0f172a'}
                stroke="#fbbf24"
                strokeWidth="1"
              />
            </g>
          );
        })}
        {!collapsed && (
          <g pointerEvents="none">
            <circle cx={now.x} cy={now.y} r="6.5" fill="none" stroke={starColor} strokeWidth="0.9" strokeOpacity="0.85" />
            <circle cx={now.x} cy={now.y} r="2.6" fill={starColor} />
          </g>
        )}
      </svg>
      <figcaption className="text-[11px] leading-snug text-slate-400">{caption ?? t('stellarEvolution.hrCaption')}</figcaption>
    </figure>
  );
}
