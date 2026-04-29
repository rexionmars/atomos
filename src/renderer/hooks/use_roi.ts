import { useState, useCallback, useEffect, useRef } from 'react';
import type React from 'react';
import type { Rect } from '../utils/spectral';

export type { Rect };

export interface UseROIOptions {
  onSingleClick?: (x: number, y: number) => void;
}

export interface UseROIReturn {
  roi:        Rect | null;
  displayRoi: Rect | null;
  dragRect:   Rect | null;   // kept for API compat — always null now (overlay drawn via RAF)
  isDragging: boolean;
  handlers: {
    onMouseDown: (e: React.MouseEvent) => void;
  };
  clearROI: () => void;
}

export function useROI(
  containerRef:    React.RefObject<HTMLElement>,
  imageW:          number,
  imageH:          number,
  options?:        UseROIOptions,
  overlayCanvasRef?: React.RefObject<HTMLCanvasElement>,
): UseROIReturn {
  const [roi,        setRoi]        = useState<Rect | null>(null);
  const [displayRoi, setDisplayRoi] = useState<Rect | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  // All mutable drag state in refs — never causes re-renders during a drag
  const dragStartRef  = useRef<{ x: number; y: number } | null>(null);
  const rafRef        = useRef<number>(0);
  const optionsRef    = useRef(options);
  optionsRef.current  = options;

  // Keep latest imageW/imageH accessible in document listeners without recreating them
  const imageSizeRef = useRef({ w: imageW, h: imageH });
  imageSizeRef.current = { w: imageW, h: imageH };

  const getContainerRect = useCallback(() =>
    containerRef.current?.getBoundingClientRect() ?? new DOMRect(),
  [containerRef]);

  const toDisplay = (clientX: number, clientY: number): { x: number; y: number } => {
    const r = containerRef.current?.getBoundingClientRect() ?? new DOMRect();
    return { x: clientX - r.left, y: clientY - r.top };
  };

  const toImage = (dx: number, dy: number): { x: number; y: number } => {
    const r  = getContainerRect();
    const iW = imageSizeRef.current.w;
    const iH = imageSizeRef.current.h;
    if (iW === 0 || iH === 0) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(iW - 1, Math.round(dx * (iW / r.width)))),
      y: Math.max(0, Math.min(iH - 1, Math.round(dy * (iH / r.height)))),
    };
  };

  const scheduleOverlay = (rect: Rect | null) => {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      const canvas = overlayCanvasRef?.current;
      if (canvas) drawROIOverlay(canvas, rect);
    });
  };

  const onMouseDown = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();

    const start = toDisplay(e.clientX, e.clientY);
    dragStartRef.current = start;

    // Clear previous ROI immediately (no state — just canvas)
    scheduleOverlay(null);

    // ── Register document listeners right here — no useEffect, no re-render ──
    const onMove = (ev: MouseEvent) => {
      const s = dragStartRef.current;
      if (!s) return;
      const cur = toDisplay(ev.clientX, ev.clientY);
      const rect: Rect = {
        x: Math.min(s.x, cur.x),
        y: Math.min(s.y, cur.y),
        w: Math.abs(cur.x - s.x),
        h: Math.abs(cur.y - s.y),
      };
      scheduleOverlay(rect);
    };

    const onUp = (ev: MouseEvent) => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup',   onUp);

      const s = dragStartRef.current;
      dragStartRef.current = null;
      setIsDragging(false);

      if (!s) return;
      const end = toDisplay(ev.clientX, ev.clientY);
      const dw  = Math.abs(end.x - s.x);
      const dh  = Math.abs(end.y - s.y);

      if (dw < 4 && dh < 4) {
        // Single click
        scheduleOverlay(null);
        const imgPt = toImage(s.x, s.y);
        optionsRef.current?.onSingleClick?.(imgPt.x, imgPt.y);
      } else {
        // Commit ROI
        const dispX = Math.min(s.x, end.x);
        const dispY = Math.min(s.y, end.y);
        const committed: Rect = { x: dispX, y: dispY, w: dw, h: dh };
        scheduleOverlay(committed);
        const tl = toImage(dispX,      dispY);
        const br = toImage(dispX + dw, dispY + dh);
        setDisplayRoi(committed);
        setRoi({
          x: tl.x,
          y: tl.y,
          w: Math.max(1, br.x - tl.x),
          h: Math.max(1, br.y - tl.y),
        });
      }
    };

    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup',   onUp);
    setIsDragging(true);
    // Clear committed ROI state so panel disappears while re-drawing
    setRoi(null);
    setDisplayRoi(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef, overlayCanvasRef]);

  // Redraw committed ROI after displayRoi changes (window resize, etc.)
  useEffect(() => {
    scheduleOverlay(displayRoi);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayRoi]);

  const clearROI = useCallback(() => {
    dragStartRef.current = null;
    setRoi(null);
    setDisplayRoi(null);
    setIsDragging(false);
    scheduleOverlay(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlayCanvasRef]);

  return {
    roi,
    displayRoi,
    dragRect:   null,
    isDragging,
    handlers: { onMouseDown },
    clearROI,
  };
}

// ── ROI overlay drawing ───────────────────────────────────────────────────────

export function drawROIOverlay(
  canvas: HTMLCanvasElement,
  rect:   Rect | null,
  color = '#e85d04',
): void {
  const W = canvas.offsetWidth;
  const H = canvas.offsetHeight;
  if (W <= 0 || H <= 0) return;
  if (canvas.width  !== W) canvas.width  = W;
  if (canvas.height !== H) canvas.height = H;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, W, H);
  if (!rect || rect.w < 2 || rect.h < 2) return;

  ctx.fillStyle = color + '18';
  ctx.fillRect(rect.x + 1, rect.y + 1, rect.w - 2, rect.h - 2);

  ctx.strokeStyle = color;
  ctx.lineWidth   = 1.5;
  ctx.setLineDash([5, 4]);
  ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.w, rect.h);
  ctx.setLineDash([]);

  ctx.fillStyle = color;
  const hs = 5;
  ([
    [rect.x,          rect.y],
    [rect.x + rect.w, rect.y],
    [rect.x,          rect.y + rect.h],
    [rect.x + rect.w, rect.y + rect.h],
  ] as [number, number][]).forEach(([cx, cy]) =>
    ctx.fillRect(cx - hs / 2, cy - hs / 2, hs, hs),
  );
}
