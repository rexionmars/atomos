/**
 * Manages the lifecycle of the Python FastAPI backend process.
 *
 * - Spawns  python/main.py on app ready
 * - Waits for "ATOMOS_PYTHON_READY" on stdout before resolving
 * - Exposes a typed HTTP client for IPC handlers
 * - Kills the process cleanly on app quit
 */

import { app } from 'electron';
import { spawn, ChildProcess } from 'child_process';
import path from 'path';
import fs from 'fs';
import http from 'http';

const PYTHON_PORT        = 7842;
const READY_SIGNAL       = 'ATOMOS_PYTHON_READY';
const STARTUP_TIMEOUT_MS = 20_000;

let proc: ChildProcess | null = null;
let _ready = false;
let _readyResolve: (() => void) | null = null;
const readyPromise = new Promise<void>((res) => { _readyResolve = res; });

// ── Locate the project root reliably in dev and packaged builds ───────────────
//
// In dev:      __dirname = <project>/.webpack/main
// In packaged: __dirname = <app>.app/Contents/Resources/app/.webpack/main
//
// We walk up from __dirname until we find the python/ directory.

function findProjectRoot(): string {
  let dir = __dirname;
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(dir, 'python', 'main.py'))) return dir;
    dir = path.dirname(dir);
  }
  // Fallback: resolve relative to the app path
  return path.join(app.getAppPath(), '..');
}

// ── Resolve the Python executable from the uv .venv ──────────────────────────

function resolvePythonBin(pythonDir: string): string {
  // uv .venv created by `uv sync` inside python/ — always use this first
  const venvCandidates = process.platform === 'win32'
    ? [path.join(pythonDir, '.venv', 'Scripts', 'python.exe')]
    : [
        path.join(pythonDir, '.venv', 'bin', 'python3'),
        path.join(pythonDir, '.venv', 'bin', 'python'),
      ];

  for (const bin of venvCandidates) {
    if (fs.existsSync(bin)) {
      console.log(`[py] using venv python: ${bin}`);
      return bin;
    }
  }

  // No .venv found — fail loudly so the developer knows to run `uv sync`
  throw new Error(
    `[py] Python venv not found in ${pythonDir}/.venv\n` +
    `Run:  cd python && uv sync`,
  );
}

// ── Spawn ─────────────────────────────────────────────────────────────────────

export function startPythonServer(): void {
  const projectRoot = findProjectRoot();
  const pythonDir   = path.join(projectRoot, 'python');
  const mainScript  = path.join(pythonDir, 'main.py');

  let pyBin: string;
  try {
    pyBin = resolvePythonBin(pythonDir);
  } catch (e) {
    console.error(e);
    _readyResolve?.();   // don't block the UI
    return;
  }

  console.log(`[py] cwd: ${pythonDir}`);
  console.log(`[py] spawn: ${pyBin} ${mainScript} --port ${PYTHON_PORT}`);

  proc = spawn(pyBin, [mainScript, '--port', String(PYTHON_PORT)], {
    cwd:   pythonDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env:   { ...process.env },   // forward env so uvicorn can find its own libs
  });

  proc.stdout?.on('data', (chunk: Buffer) => {
    const text = chunk.toString();
    process.stdout.write(`[py] ${text}`);
    if (!_ready && text.includes(READY_SIGNAL)) {
      _ready = true;
      _readyResolve?.();
    }
  });

  proc.stderr?.on('data', (chunk: Buffer) => {
    process.stderr.write(`[py-err] ${chunk.toString()}`);
  });

  proc.on('exit', (code, signal) => {
    console.warn(`[py] server exited (code=${code} signal=${signal})`);
    proc = null;
    _ready = false;
  });

  // Safety timeout — resolve anyway so the UI doesn't hang
  setTimeout(() => {
    if (!_ready) {
      console.warn('[py] startup timeout — proceeding without Python backend');
      _readyResolve?.();
    }
  }, STARTUP_TIMEOUT_MS);

  // Kill child on app quit
  app.on('will-quit', () => stopPythonServer());
}

export function stopPythonServer(): void {
  if (proc) {
    proc.kill('SIGTERM');
    proc = null;
  }
}

export function waitForPythonReady(): Promise<void> {
  return readyPromise;
}

export function isPythonReady(): boolean {
  return _ready;
}

// ── HTTP client ───────────────────────────────────────────────────────────────

function httpRequest(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : undefined;
    const options: http.RequestOptions = {
      hostname: '127.0.0.1',
      port:     PYTHON_PORT,
      path,
      method,
      headers: {
        'Content-Type':   'application/json',
        'Content-Length': payload ? Buffer.byteLength(payload) : 0,
      },
    };

    const req = http.request(options, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString()));
        } catch {
          reject(new Error('Invalid JSON from Python backend'));
        }
      });
    });

    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

// ── Public API (used by IPC handlers) ────────────────────────────────────────

export async function pyHealth(): Promise<unknown> {
  return httpRequest('GET', '/health');
}

export async function pyAnalyseSession(body: unknown): Promise<unknown> {
  return httpRequest('POST', '/analyse/session', body);
}

export async function pyAnalyseSpectrum(body: unknown): Promise<unknown> {
  return httpRequest('POST', '/analyse/spectrum', body);
}

export async function pyAnalyseBandStats(body: unknown): Promise<unknown> {
  return httpRequest('POST', '/analyse/band-stats', body);
}

export async function pyAnalyseROI(body: unknown): Promise<unknown> {
  return httpRequest('POST', '/analyse/roi', body);
}

export async function pyAnalysePCA(body: unknown): Promise<unknown> {
  return httpRequest('POST', '/analyse/pca', body);
}
