import { Injectable, Logger } from '@nestjs/common';
import * as path from 'node:path';
import { AntigravityWindow } from './antigravity.types';

const DEFAULT_CDP_PORTS = [9222, 9223, 9224, 9225, 9226, 9000, 9001, 9002];
const DISCOVERY_TIMEOUT_MS = 1500;
const WS_CONNECT_TIMEOUT_MS = 3500;
const DEFAULT_CALL_TIMEOUT_MS = 5000;
const WS_OPEN = 1;
const SKIPPED_TYPES = new Set([
  'service_worker',
  'worker',
  'shared_worker',
  'background_page',
]);
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

interface NativeWebSocket {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'open' | 'close', listener: () => void): void;
  addEventListener(type: 'error', listener: (err: unknown) => void): void;
  addEventListener(
    type: 'message',
    listener: (ev: { data: unknown }) => void,
  ): void;
}
type NativeWebSocketCtor = new (url: string) => NativeWebSocket;

interface RawCdpTarget {
  id?: string;
  title?: string;
  type?: string;
  url?: string;
  webSocketDebuggerUrl?: string;
}

interface CdpEvaluateResponse {
  id?: number;
  error?: { message?: string };
  result?: {
    result?: { value?: unknown };
    exceptionDetails?: {
      text?: string;
      exception?: { description?: string };
    };
  };
}

export type WindowResolutionResult =
  | { ok: true; window: AntigravityWindow }
  | {
      ok: false;
      reason: 'ide_offline' | 'window_not_found' | 'ambiguous_window';
      windows: AntigravityWindow[];
    };

/** Converts a file:// URI (including encoded Windows drive colons) into a local path. */
export function uriToLocalPath(uri: string): string | null {
  if (!uri || typeof uri !== 'string') return null;
  try {
    const parsed = new URL(uri);
    if (parsed.protocol !== 'file:') return null;
    const decoded = decodeURIComponent(parsed.pathname);
    if (!decoded) return null;
    const winDrive = /^\/([a-zA-Z]:)(\/.*)?$/.exec(decoded);
    if (winDrive) {
      return `${winDrive[1]}${(winDrive[2] || '/').replace(/\//g, '\\')}`;
    }
    return decoded;
  } catch {
    return null;
  }
}

/** Normalizes file-system paths for case-aware/separator-agnostic matching. */
export function normalizePathForMatch(p: string): string {
  const unified = p.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (!unified) return '/';
  const isWin = /^[a-zA-Z]:/.test(unified) || process.platform === 'win32';
  return isWin ? unified.toLowerCase() : unified;
}

function parseCdpPorts(): number[] {
  const raw = process.env.ANTIGRAVITY_CDP_PORTS;
  if (!raw?.trim()) return DEFAULT_CDP_PORTS;
  const parsed = raw
    .split(',')
    .map((part) => Number.parseInt(part.trim(), 10))
    .filter((n) => Number.isInteger(n) && n > 0 && n <= 65535);
  return parsed.length > 0 ? parsed : DEFAULT_CDP_PORTS;
}

function isLoopbackWsUrl(wsUrl: string): boolean {
  try {
    const parsed = new URL(wsUrl);
    return (
      (parsed.protocol === 'ws:' || parsed.protocol === 'wss:') &&
      LOOPBACK_HOSTS.has(parsed.hostname)
    );
  } catch {
    return false;
  }
}

function isSkippedTarget(target: RawCdpTarget): boolean {
  if (
    typeof target.webSocketDebuggerUrl !== 'string' ||
    !target.webSocketDebuggerUrl
  ) {
    return true;
  }
  if (SKIPPED_TYPES.has((target.type || '').toLowerCase())) return true;
  const urlLower = (target.url || '').toLowerCase();
  const titleLower = (target.title || '').toLowerCase();
  return (
    urlLower.startsWith('devtools://') ||
    urlLower.startsWith('vscode-webview://') ||
    urlLower.includes('launchpad') ||
    titleLower === 'launchpad'
  );
}

function extractWorkspacePath(parsedUrl: URL | null): string | null {
  if (!parsedUrl) return null;
  const uriCandidate =
    parsedUrl.searchParams.get('workspaceUri') ||
    parsedUrl.searchParams.get('folderUri') ||
    parsedUrl.searchParams.get('workspace');
  if (uriCandidate) {
    const local = uriToLocalPath(uriCandidate);
    if (local) return local;
  }
  return parsedUrl.searchParams.get('workspacePath')?.trim() || null;
}

function toWindowEntry(port: number, target: RawCdpTarget): AntigravityWindow {
  const pageUrl = target.url || '';
  let parsedUrl: URL | null = null;
  try {
    parsedUrl = new URL(pageUrl);
  } catch {
    parsedUrl = null;
  }
  const isExtensionView = Boolean(
    parsedUrl &&
    (parsedUrl.searchParams.get('extensionView') === 'true' ||
      parsedUrl.searchParams.get('hostVariant') === 'antigravity'),
  );
  const workspacePath = extractWorkspacePath(parsedUrl);
  const rawTitle = (target.title || '').trim();
  const title = /^https?:\/\//i.test(rawTitle) ? '' : rawTitle;
  const fallbackTitle = workspacePath
    ? path.basename(workspacePath)
    : 'Antigravity';
  return {
    id: target.id || `${port}:${pageUrl}`,
    port,
    wsUrl: target.webSocketDebuggerUrl!,
    pageUrl,
    title: title || fallbackTitle,
    workspacePath,
    isExtensionView,
  };
}

function enrichFromWorkbench(
  extWindows: AntigravityWindow[],
  workbenchWindows: AntigravityWindow[],
): AntigravityWindow[] {
  const hint = workbenchWindows[0];
  if (!hint) return extWindows;
  return extWindows.map((win) => ({
    ...win,
    workspacePath: win.workspacePath ?? hint.workspacePath,
    title:
      win.title && win.title !== 'Antigravity'
        ? win.title
        : hint.title || win.title,
  }));
}

@Injectable()
export class CdpClient {
  private readonly logger = new Logger(CdpClient.name);

  async discoverWindows(ports?: number[]): Promise<AntigravityWindow[]> {
    const targetPorts = ports && ports.length > 0 ? ports : parseCdpPorts();
    const settled = await Promise.allSettled(
      targetPorts.map((port) => this.fetchPortWindows(port)),
    );
    const windows = settled.flatMap((item) =>
      item.status === 'fulfilled' ? item.value : [],
    );
    return windows.sort((a, b) => {
      if (a.isExtensionView !== b.isExtensionView) {
        return a.isExtensionView ? -1 : 1;
      }
      return a.port - b.port;
    });
  }

  async resolveWindowForProject(
    rootPath: string,
    ports?: number[],
  ): Promise<WindowResolutionResult> {
    const windows = await this.discoverWindows(ports);
    if (windows.length === 0) {
      return { ok: false, reason: 'ide_offline', windows: [] };
    }
    const normalizedRoot = normalizePathForMatch(rootPath);
    const exactMatches = windows.filter(
      (w) =>
        w.workspacePath !== null &&
        normalizePathForMatch(w.workspacePath) === normalizedRoot,
    );
    if (exactMatches.length === 1) return { ok: true, window: exactMatches[0] };
    if (exactMatches.length > 1) {
      return { ok: false, reason: 'ambiguous_window', windows: exactMatches };
    }
    const folderName =
      rootPath
        .trim()
        .split(/[\\/]+/)
        .filter(Boolean)
        .pop()
        ?.toLowerCase() ?? '';
    if (folderName) {
      const titleMatches = windows.filter((w) =>
        w.title.toLowerCase().includes(folderName),
      );
      if (titleMatches.length === 1)
        return { ok: true, window: titleMatches[0] };
      if (titleMatches.length > 1) {
        return { ok: false, reason: 'ambiguous_window', windows: titleMatches };
      }
    }
    return { ok: false, reason: 'window_not_found', windows };
  }

  async evaluate<T>(
    wsUrl: string,
    expression: string,
    options?: { awaitPromise?: boolean; timeoutMs?: number },
  ): Promise<T> {
    if (!isLoopbackWsUrl(wsUrl)) {
      throw new Error('Refusing non-loopback CDP WebSocket URL');
    }
    const WsCtor = (
      globalThis as unknown as { WebSocket?: NativeWebSocketCtor }
    ).WebSocket;
    if (!WsCtor) {
      throw new Error('Global WebSocket is unavailable in this Node runtime');
    }
    const ws = new WsCtor(wsUrl);
    try {
      await this.waitForOpen(ws, WS_CONNECT_TIMEOUT_MS);
      return await this.sendEvaluate<T>(
        ws,
        expression,
        options?.awaitPromise ?? true,
        options?.timeoutMs ?? DEFAULT_CALL_TIMEOUT_MS,
      );
    } finally {
      try {
        ws.close();
      } catch {
        // Ignore close errors on already-closed sockets.
      }
    }
  }

  private async fetchPortWindows(port: number): Promise<AntigravityWindow[]> {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
      });
      if (!res.ok) return [];
      const targets = (await res.json()) as unknown;
      if (!Array.isArray(targets)) return [];
      const candidates = (targets as RawCdpTarget[])
        .filter((t) => !isSkippedTarget(t))
        .map((t) => toWindowEntry(port, t));
      const extViews = candidates.filter((w) => w.isExtensionView);
      const workbenches = candidates.filter((w) =>
        w.pageUrl.toLowerCase().includes('workbench.html'),
      );
      if (extViews.length > 0)
        return enrichFromWorkbench(extViews, workbenches);
      if (workbenches.length > 0) return [workbenches[0]];
      return candidates.slice(0, 1);
    } catch (err) {
      this.logger.debug(
        `CDP port ${port} unavailable: ${err instanceof Error ? err.message : String(err)}`,
      );
      return [];
    }
  }

  private waitForOpen(ws: NativeWebSocket, timeoutMs: number): Promise<void> {
    if (ws.readyState === WS_OPEN) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () =>
          reject(new Error(`CDP WebSocket connect timeout (${timeoutMs}ms)`)),
        timeoutMs,
      );
      const settle = (fn: () => void) => {
        clearTimeout(timer);
        fn();
      };
      ws.addEventListener('open', () => settle(resolve));
      ws.addEventListener('error', () =>
        settle(() => reject(new Error('CDP WebSocket connection error'))),
      );
      ws.addEventListener('close', () =>
        settle(() => reject(new Error('CDP WebSocket closed before opening'))),
      );
    });
  }

  private sendEvaluate<T>(
    ws: NativeWebSocket,
    expression: string,
    awaitPromise: boolean,
    timeoutMs: number,
  ): Promise<T> {
    const callId = 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () =>
          reject(new Error(`CDP Runtime.evaluate timeout (${timeoutMs}ms)`)),
        timeoutMs,
      );
      const finish = (fn: () => void) => {
        clearTimeout(timer);
        fn();
      };
      ws.addEventListener('message', (ev) => {
        const parsed = this.parseEvaluateMessage(ev.data, callId);
        if (!parsed) return;
        finish(() =>
          parsed.error
            ? reject(new Error(parsed.error))
            : resolve(parsed.value as T),
        );
      });
      ws.addEventListener('error', () =>
        finish(() => reject(new Error('CDP WebSocket error during evaluate'))),
      );
      ws.addEventListener('close', () =>
        finish(() => reject(new Error('CDP WebSocket closed before response'))),
      );
      ws.send(
        JSON.stringify({
          id: callId,
          method: 'Runtime.evaluate',
          params: { expression, returnByValue: true, awaitPromise },
        }),
      );
    });
  }

  private parseEvaluateMessage(
    raw: unknown,
    expectedId: number,
  ): { error?: string; value?: unknown } | null {
    const rawStr =
      typeof raw === 'string'
        ? raw
        : Buffer.isBuffer(raw)
          ? raw.toString('utf8')
          : null;
    if (!rawStr) return null;
    let msg: CdpEvaluateResponse;
    try {
      msg = JSON.parse(rawStr) as CdpEvaluateResponse;
    } catch {
      return null;
    }
    if (msg.id !== expectedId) return null;
    if (msg.error?.message) return { error: msg.error.message };
    const ex = msg.result?.exceptionDetails;
    if (ex) {
      return {
        error: ex.exception?.description || ex.text || 'Evaluation error',
      };
    }
    return { value: msg.result?.result?.value };
  }
}
