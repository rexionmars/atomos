// Web Worker: runs renderComposite off the main thread.
// Receives transferable Float32Arrays — zero copy.

export interface CompositorRequest {
  id:     number;
  layers: Array<{
    lum:     Float32Array;
    op:      'add' | 'sub' | 'ratio' | 'mask';
    weight:  number;
    channel: 'r' | 'g' | 'b' | 'lum';
  }>;
  W: number;
  H: number;
}

export interface CompositorResponse {
  id:     number;
  pixels: Uint8ClampedArray; // RGBA flat array, W×H×4
}

self.onmessage = (e: MessageEvent<CompositorRequest>) => {
  const { id, layers, W, H } = e.data;
  const n = W * H;

  const r = new Float32Array(n);
  const g = new Float32Array(n);
  const b = new Float32Array(n);

  for (const layer of layers) {
    const lum = layer.lum;
    const w   = layer.weight / 100;
    for (let i = 0; i < n; i++) {
      const v = lum[i] * w;
      if (layer.channel === 'lum') {
        if (layer.op === 'add')        { r[i] += v; g[i] += v; b[i] += v; }
        else if (layer.op === 'sub')   { r[i] -= v; g[i] -= v; b[i] -= v; }
        else if (layer.op === 'ratio') {
          const dr = r[i] || 1, dg = g[i] || 1, db = b[i] || 1;
          r[i] = (r[i] / dr) * v; g[i] = (g[i] / dg) * v; b[i] = (b[i] / db) * v;
        }
        else if (layer.op === 'mask') { r[i] *= v / 255; g[i] *= v / 255; b[i] *= v / 255; }
      } else {
        const ch  = layer.channel;
        const cur = ch === 'r' ? r[i] : ch === 'g' ? g[i] : b[i];
        let val = cur;
        if (layer.op === 'add')        val = cur + v;
        else if (layer.op === 'sub')   val = cur - v;
        else if (layer.op === 'ratio') val = cur > 0 ? (cur / (cur || 1)) * v : v;
        else if (layer.op === 'mask')  val = cur * (v / 255);
        if (ch === 'r') r[i] = val;
        else if (ch === 'g') g[i] = val;
        else b[i] = val;
      }
    }
  }

  // Normalize each channel
  const norm = (arr: Float32Array): Uint8ClampedArray => {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < n; i++) { if (arr[i] < lo) lo = arr[i]; if (arr[i] > hi) hi = arr[i]; }
    const range = hi - lo || 1;
    const out = new Uint8ClampedArray(n);
    for (let i = 0; i < n; i++) out[i] = Math.round(((arr[i] - lo) / range) * 255);
    return out;
  };

  const nr = norm(r), ng = norm(g), nb = norm(b);
  const pixels = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    pixels[i * 4]     = nr[i];
    pixels[i * 4 + 1] = ng[i];
    pixels[i * 4 + 2] = nb[i];
    pixels[i * 4 + 3] = 255;
  }

  // Transfer the buffer back — zero copy
  const resp: CompositorResponse = { id, pixels };
  (self as any).postMessage(resp, [pixels.buffer]);
};
