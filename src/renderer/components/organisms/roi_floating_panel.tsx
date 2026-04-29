import React, { useEffect, useRef, useState, useCallback } from 'react';
import type { Rect } from '../../hooks/use_roi';
import {
  BAND_ORDER,
  BAND_COLORS,
  BAND_NM,
  BandData,
  IndexDef,
  classifyMaterial,
  roiMeanSpectrum,
  roiMeanIndex,
  inferFunctionalGroups,
} from '../../utils/spectral';

// ── Props ─────────────────────────────────────────────────────────────────────

interface ROIFloatingPanelProps {
  roi:             Rect;                         // image-space ROI
  displayRoi:      Rect;                         // display-space (for positioning)
  containerWidth:  number;
  containerHeight: number;
  sourceCanvas:    HTMLCanvasElement | null;     // base canvas to magnify
  bandData:        BandData | null;
  imageW:          number;
  imageH:          number;
  availableIndices: IndexDef[];
  onClose:         () => void;
}

// ── Panel ─────────────────────────────────────────────────────────────────────

const PANEL_W = 260;

const ROIFloatingPanel: React.FC<ROIFloatingPanelProps> = ({
  roi,
  displayRoi,
  containerWidth,
  containerHeight,
  sourceCanvas,
  bandData,
  imageW,
  imageH,
  availableIndices,
  onClose,
}) => {
  const panelRef   = useRef<HTMLDivElement>(null);
  const zoomRef    = useRef<HTMLCanvasElement>(null);
  const [panelH,   setPanelH]   = useState(400);
  const [computed, setComputed] = useState<{
    meanSpectrum:  Record<string, number>;
    indexValues:   Record<string, number>;
    funcGroups:    ReturnType<typeof inferFunctionalGroups>;
  } | null>(null);

  // Measure panel height after render
  useEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const obs = new ResizeObserver(([entry]) => setPanelH(entry.contentRect.height));
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Draw magnifier
  useEffect(() => {
    const canvas = zoomRef.current;
    if (!canvas || !sourceCanvas || roi.w < 1 || roi.h < 1) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(sourceCanvas, roi.x, roi.y, roi.w, roi.h, 0, 0, canvas.width, canvas.height);
  }, [roi, sourceCanvas]);

  // Compute spectral data for the ROI (deferred to avoid blocking the render thread)
  useEffect(() => {
    if (!bandData || roi.w < 1 || roi.h < 1 || imageW === 0) return;
    let cancelled = false;

    const handle = setTimeout(() => {
      if (cancelled) return;
      const meanSpectrum = roiMeanSpectrum(bandData, roi, imageW);

      const indexValues: Record<string, number> = {};
      for (const idx of availableIndices) {
        if (cancelled) return;
        indexValues[idx.key] = roiMeanIndex(idx, bandData, roi, imageW, imageH);
      }

      if (!cancelled) {
        const funcGroups = inferFunctionalGroups(indexValues);
        setComputed({ meanSpectrum, indexValues, funcGroups });
      }
    }, 0);

    return () => { cancelled = true; clearTimeout(handle); };
  }, [roi, bandData, imageW, imageH, availableIndices]);

  // Panel positioning (display-space)
  const roiCenterX = displayRoi.x + displayRoi.w / 2;
  const roiCenterY = displayRoi.y + displayRoi.h / 2;

  let panelLeft = displayRoi.x + displayRoi.w + 16;
  let arrowFromX = displayRoi.x + displayRoi.w;
  let arrowToX   = panelLeft;
  const panelFitsRight = panelLeft + PANEL_W <= containerWidth - 8;
  if (!panelFitsRight) {
    panelLeft  = displayRoi.x - PANEL_W - 16;
    arrowFromX = displayRoi.x;
    arrowToX   = panelLeft + PANEL_W;
  }
  const panelTop = Math.max(8, Math.min(containerHeight - panelH - 8, roiCenterY - panelH / 2));
  const arrowToY = panelTop + panelH / 2;

  const zoomFactor = roi.w > 0 ? (200 / roi.w).toFixed(1) : '—';

  // Material classification
  const topMatches = computed ? classifyMaterial(computed.meanSpectrum).slice(0, 3) : [];
  const present = BAND_ORDER.filter((b) => computed?.meanSpectrum && b in computed.meanSpectrum);
  const maxSpec  = present.length > 0
    ? Math.max(...present.map((b) => computed!.meanSpectrum[b]), 0.001)
    : 1;

  return (
    <>
      {/* SVG connecting arrow */}
      <svg
        className="absolute inset-0 pointer-events-none"
        style={{ width: containerWidth, height: containerHeight, zIndex: 30 }}
      >
        {/* ROI outline pulse */}
        <rect
          x={displayRoi.x} y={displayRoi.y}
          width={displayRoi.w} height={displayRoi.h}
          fill="none"
          stroke="#e85d04"
          strokeWidth="1"
          strokeDasharray="4 3"
          opacity="0.6"
        />
        {/* Connecting line */}
        <line
          x1={arrowFromX} y1={roiCenterY}
          x2={arrowToX}   y2={arrowToY}
          stroke="#e85d04" strokeWidth="1" opacity="0.5" strokeDasharray="3 2"
        />
        {/* Source dot */}
        <circle cx={arrowFromX} cy={roiCenterY} r="3" fill="#e85d04" />
        {/* Arrow head at panel */}
        <polygon
          points={`${arrowToX},${arrowToY - 4} ${arrowToX},${arrowToY + 4} ${arrowToX + (panelFitsRight ? -6 : 6)},${arrowToY}`}
          fill="#e85d04"
          opacity="0.7"
        />
      </svg>

      {/* Floating panel */}
      <div
        ref={panelRef}
        className="absolute bg-msi-surface border border-msi-border rounded shadow-lg flex flex-col overflow-hidden"
        style={{
          left:     panelLeft,
          top:      panelTop,
          width:    PANEL_W,
          zIndex:   40,
          maxHeight: 480,
          overflowY: 'auto',
        }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-3 py-2 border-b border-msi-border flex-shrink-0">
          <div className="flex flex-col">
            <span className="text-[9px] font-mono text-msi-accent uppercase tracking-wider">ROI Analysis</span>
            <span className="text-[8px] font-mono text-msi-muted">{roi.w} × {roi.h} px</span>
          </div>
          <button
            onClick={onClose}
            className="text-msi-muted hover:text-msi-red text-xs font-mono transition-colors px-1"
            title="Close"
          >
            ×
          </button>
        </div>

        {/* Magnifier */}
        <div className="p-3 border-b border-msi-border flex flex-col gap-1 flex-shrink-0">
          <div className="flex items-center justify-between">
            <span className="text-[9px] font-mono text-msi-muted uppercase tracking-wider">Magnifier</span>
            <span className="text-[8px] font-mono text-msi-muted/60">{zoomFactor}×</span>
          </div>
          <canvas
            ref={zoomRef}
            width={234}
            height={110}
            className="rounded border border-msi-border w-full"
            style={{ imageRendering: 'pixelated' }}
          />
        </div>

        {/* Spectral signature */}
        {computed && present.length > 0 && (
          <div className="p-3 border-b border-msi-border flex flex-col gap-1.5 flex-shrink-0">
            <span className="text-[9px] font-mono text-msi-muted uppercase tracking-wider">Spectral Signature</span>
            {present.map((band) => {
              const val = computed.meanSpectrum[band] ?? 0;
              const pct = Math.round((val / maxSpec) * 100);
              const nm  = BAND_NM[band] ?? '--';
              const color = BAND_COLORS[band] ?? '#888';
              return (
                <div key={band} className="flex items-center gap-1.5">
                  <span className="text-[8px] font-mono text-msi-muted w-7 uppercase leading-none">{band}</span>
                  <span className="text-[7px] font-mono text-msi-muted/50 w-8 leading-none">{nm}nm</span>
                  <div className="flex-1 h-2.5 bg-msi-border rounded-sm overflow-hidden">
                    <div className="h-full rounded-sm" style={{ width: `${pct}%`, backgroundColor: color }} />
                  </div>
                  <span className="text-[8px] font-mono text-msi-text w-8 text-right leading-none">
                    {(val * 100).toFixed(1)}%
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* Material match */}
        {computed && topMatches.length > 0 && (
          <div className="p-3 border-b border-msi-border flex flex-col gap-1.5 flex-shrink-0">
            <span className="text-[9px] font-mono text-msi-muted uppercase tracking-wider">Material Match</span>
            <div className="px-2 py-1.5 bg-msi-accent/10 border border-msi-accent/30 rounded flex flex-col gap-0.5">
              <span className="text-[9px] font-mono text-msi-accent font-semibold">{topMatches[0].material.name}</span>
              <span className="text-[7px] font-mono text-msi-muted leading-relaxed">{topMatches[0].material.desc}</span>
              <span className="text-[7px] font-mono text-msi-muted/60">
                {(topMatches[0].score * 100).toFixed(1)}% similarity
              </span>
            </div>
            {topMatches.slice(1).map((r) => (
              <div key={r.material.name} className="flex items-center gap-2">
                <div className="w-10 h-1 bg-msi-border rounded-sm overflow-hidden flex-shrink-0">
                  <div className="h-full bg-msi-muted/50 rounded-sm" style={{ width: `${r.score * 100}%` }} />
                </div>
                <span className="text-[8px] font-mono text-msi-muted flex-1 truncate">{r.material.name}</span>
                <span className="text-[7px] font-mono text-msi-muted/60 flex-shrink-0">{(r.score * 100).toFixed(0)}%</span>
              </div>
            ))}
          </div>
        )}

        {/* Spectral index values */}
        {computed && availableIndices.length > 0 && (
          <div className="p-3 border-b border-msi-border flex flex-col gap-1.5 flex-shrink-0">
            <span className="text-[9px] font-mono text-msi-muted uppercase tracking-wider">Index Values (ROI Mean)</span>
            {availableIndices.map((idx) => {
              const val  = computed.indexValues[idx.key] ?? 0;
              const [lo, hi] = idx.range;
              const pct  = Math.max(0, Math.min(100, ((val - lo) / (hi - lo)) * 100));
              return (
                <div key={idx.key} className="flex items-center gap-1.5">
                  <span className="text-[8px] font-mono text-msi-accent w-10 uppercase flex-shrink-0">{idx.abbr}</span>
                  <div
                    className="flex-1 h-2.5 rounded-sm overflow-hidden"
                    style={{ background: '#2e2e2e' }}
                  >
                    <div
                      className="h-full rounded-sm"
                      style={{
                        width: `${pct}%`,
                        background: `linear-gradient(to right, ${idx.colorLow}, ${idx.colorHigh})`,
                      }}
                    />
                  </div>
                  <span className="text-[8px] font-mono text-msi-text w-12 text-right flex-shrink-0">
                    {val.toFixed(3)}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* Functional groups */}
        {computed && computed.funcGroups.length > 0 && (
          <div className="p-3 flex flex-col gap-1.5 flex-shrink-0">
            <span className="text-[9px] font-mono text-msi-muted uppercase tracking-wider">Estimated Functional Groups</span>
            <div className="flex flex-wrap gap-1.5">
              {computed.funcGroups.map((fg) => {
                const borderColor =
                  fg.confidence === 'high'   ? 'border-msi-green/40'  :
                  fg.confidence === 'medium' ? 'border-msi-amber/40'  :
                                               'border-msi-muted/30';
                const textColor =
                  fg.confidence === 'high'   ? 'text-msi-green'  :
                  fg.confidence === 'medium' ? 'text-msi-amber'  :
                                               'text-msi-muted';
                const bgColor =
                  fg.confidence === 'high'   ? 'bg-msi-green/10'  :
                  fg.confidence === 'medium' ? 'bg-msi-amber/10'  :
                                               'bg-msi-muted/10';
                return (
                  <div
                    key={fg.name}
                    className={`px-2 py-1 rounded border ${borderColor} ${bgColor} flex flex-col gap-0`}
                  >
                    <span className={`text-[8px] font-mono font-semibold leading-tight ${textColor}`}>
                      {fg.name}
                    </span>
                    <span className="text-[7px] font-mono text-msi-muted/70 leading-tight">{fg.formula}</span>
                  </div>
                );
              })}
            </div>
            {computed.funcGroups.length === 0 && (
              <span className="text-[8px] font-mono text-msi-muted/40">No strong signals detected</span>
            )}
          </div>
        )}

        {/* Fallback when no band data */}
        {!bandData && (
          <div className="p-3 flex flex-col items-center justify-center gap-1">
            <span className="text-[8px] font-mono text-msi-muted/40 text-center">
              No spectral data available.<br />Capture frames first.
            </span>
          </div>
        )}
      </div>
    </>
  );
};

export default ROIFloatingPanel;
