import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  AntigravityWindow,
  IdeConversationSummary,
  IdeStatus,
  VisibleApprovalPrompt,
} from './antigravity.types';
import { CdpClient, WindowResolutionResult } from './cdp-client';

const MAX_DOM_REPLY_CHARS = 8000;

interface TranscriptLine {
  type?: string;
  source?: string;
  role?: string;
  content?: unknown;
  text?: unknown;
  message?: unknown;
}

const EDITOR_SELECTORS = [
  '[data-testid="agent-input-box"] [data-lexical-editor="true"][aria-label="Message input"]',
  '[data-testid="agent-input-box"] [data-lexical-editor="true"][contenteditable="true"]',
  '#conversation',
  '#cascade',
  '[data-lexical-editor="true"][contenteditable="true"]',
  '[contenteditable="true"][role="textbox"]',
];

const PROMPT_CONTAINERS =
  '[data-testid="agent-input-box"], [role="dialog"], [role="alertdialog"], [role="radiogroup"]';

function isPathInsideGeminiHome(candidate: string): string | null {
  const geminiRoot = path.resolve(path.join(os.homedir(), '.gemini'));
  const resolved = path.resolve(candidate);
  const rel = path.relative(geminiRoot, resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return null;
  }
  return resolved;
}

function extractTranscriptReply(rawContent: string): string | null {
  const lines = rawContent.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i]?.trim();
    if (!line) continue;
    let entry: TranscriptLine;
    try {
      entry = JSON.parse(line) as TranscriptLine;
    } catch {
      continue;
    }
    const isAssistant =
      entry.type === 'PLANNER_RESPONSE' ||
      entry.source === 'MODEL' ||
      entry.role === 'assistant';
    if (!isAssistant) continue;
    const text = [entry.content, entry.text, entry.message].find(
      (v): v is string => typeof v === 'string' && v.trim().length > 0,
    );
    if (text) return text.trim();
  }
  return null;
}

function buildSendPromptExpression(text: string, newChat: boolean): string {
  const payload = JSON.stringify({
    text,
    newChat,
    selectors: EDITOR_SELECTORS,
  });
  return `(async (cfg) => {
    const vis = (el) => Boolean(el && (el.offsetParent !== null || (el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden')));
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const readText = (el) => ((el && (el.innerText || el.textContent)) || '').trim();
    if (cfg.newChat) {
      const btn = Array.from(document.querySelectorAll('button[data-testid="extension-new-conversation"], a[data-testid="new-conversation-button"]')).find(vis);
      if (btn) { btn.click(); await sleep(500); }
    }
    const waitForText = async (el, tries, ms) => {
      for (let i = 0; i < tries; i += 1) {
        await sleep(ms);
        if (readText(el)) return true;
      }
      return false;
    };
    const selectAll = (el) => {
      el.focus();
      const s = window.getSelection();
      if (!s) return;
      const r = document.createRange();
      r.selectNodeContents(el);
      s.removeAllRanges();
      s.addRange(r);
    };
    let editor = null;
    for (const sel of cfg.selectors) {
      const found = Array.from(document.querySelectorAll(sel)).find(vis);
      if (!found) continue;
      editor = found.isContentEditable ? found : (found.querySelector('[contenteditable="true"]') || found);
      if (editor) break;
    }
    if (!editor) return { ok: false, reason: 'No visible Antigravity prompt editor found' };
    selectAll(editor);
    if (readText(editor)) {
      try { editor.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'deleteContentBackward' })); } catch {}
      try { document.execCommand('delete', false); } catch {}
      await sleep(60);
      selectAll(editor);
    }
    let injected = false;
    try {
      const dt = new DataTransfer();
      dt.setData('text/plain', cfg.text);
      editor.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
      injected = await waitForText(editor, 6, 50);
    } catch {}
    if (!injected) {
      selectAll(editor);
      try { document.execCommand('insertText', false, cfg.text); } catch {}
      injected = await waitForText(editor, 4, 40);
    }
    if (!injected) {
      selectAll(editor);
      try { editor.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: cfg.text })); } catch {}
      injected = await waitForText(editor, 3, 50);
    }
    if (!injected) return { ok: false, reason: 'Failed to inject prompt text into editor' };
    const box = editor.closest('[data-testid="agent-input-box"]') || document;
    const sels = ['button[data-testid="send-button"]', 'button[data-tooltip-id="input-send-button-send-tooltip"]', 'button[aria-label="Send message"]', 'button[type="submit"]'];
    const findSendBtn = () => sels.map((s) => Array.from(box.querySelectorAll(s)).find((el) => vis(el) && !el.disabled && el.getAttribute('aria-disabled') !== 'true')).find(Boolean) || null;
    let sendBtn = null;
    for (let i = 0; i < 8 && !sendBtn; i += 1) { sendBtn = findSendBtn(); if (!sendBtn) await sleep(50); }
    const pressEnter = () => { editor.focus(); editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true })); };
    if (sendBtn) sendBtn.click(); else pressEnter();
    for (let i = 0; i < 30; i += 1) {
      await sleep(100);
      const cancelEl = box.querySelector('[data-tooltip-id="input-send-button-cancel-tooltip"]');
      if (!readText(editor) || Boolean(cancelEl && cancelEl.offsetParent !== null)) return { ok: true };
      if (!sendBtn && i === 10) pressEnter();
    }
    return { ok: false, reason: 'Composer did not clear after submit' };
  })(${payload})`;
}

function buildStatusExpression(): string {
  const containers = JSON.stringify(PROMPT_CONTAINERS);
  return `(() => {
    const cancelEl = document.querySelector('[data-tooltip-id="input-send-button-cancel-tooltip"]');
    const isGenerating = Boolean(cancelEl && cancelEl.offsetParent !== null);
    const shimmer = Array.from(document.querySelectorAll('.shimmer-text-content')).find((el) => el.offsetParent !== null);
    const backgroundStatus = shimmer ? ((shimmer.innerText || shimmer.textContent || '').trim() || null) : null;
    const pendingPrompts = [];
    const seen = new Set();
    const allowRe = /^(allow once|allow|approve|run|accept|yes|confirm|proceed)$/i;
    const denyRe = /^(deny|reject|cancel|no|disallow)$/i;
    for (const box of document.querySelectorAll(${containers})) {
      if (box.offsetParent === null && !box.getClientRects().length) continue;
      const btns = Array.from(box.querySelectorAll('button, [role="button"], [role="radio"]')).filter((b) => b.offsetParent !== null);
      const options = btns.map((b) => ({
        text: (b.innerText || b.textContent || '').trim(),
        aria: (b.getAttribute('aria-label') || '').trim(),
      })).filter((o) => o.text || o.aria);
      if (options.length === 0) continue;
      const hasDecision = options.some((o) => allowRe.test(o.text || o.aria) || denyRe.test(o.text || o.aria));
      const isChoice = box.getAttribute('role') === 'radiogroup' || box.getAttribute('role') === 'dialog' || box.getAttribute('role') === 'alertdialog';
      if (!hasDecision && !isChoice) continue;
      const codeEl = box.querySelector('pre, code');
      const commandPreview = codeEl ? ((codeEl.innerText || codeEl.textContent || '').trim().slice(0, 400) || null) : null;
      const questionText = (box.innerText || box.textContent || '').trim().slice(0, 500);
      if (!questionText || seen.has(questionText)) continue;
      seen.add(questionText);
      pendingPrompts.push({
        promptType: hasDecision ? 'approval' : (box.getAttribute('role') === 'radiogroup' ? 'choice' : 'question'),
        questionText,
        commandPreview,
        options,
      });
    }
    return { isGenerating, hasActiveBackgroundTasks: Boolean(backgroundStatus), backgroundStatus, pendingPrompts };
  })()`;
}

function buildSwitchConversationExpression(selector: string): string {
  return `(async (sel) => {
    const rows = Array.from(document.querySelectorAll('[data-testid="conversation-row-sidebar"]'));
    const titleOf = (el, idx) => ((el.innerText || el.textContent || '').trim().split(/\\r?\\n/)[0] || ('Conversation ' + (idx + 1))).trim();
    let target = null;
    let targetTitle = '';
    if (/^\\d+$/.test(sel)) {
      const idx = Number.parseInt(sel, 10) - 1;
      if (idx >= 0 && idx < rows.length) {
        target = rows[idx];
        targetTitle = titleOf(target, idx);
      }
    } else {
      const lower = sel.toLowerCase();
      for (let i = 0; i < rows.length; i += 1) {
        const t = titleOf(rows[i], i);
        if (t.toLowerCase().includes(lower)) { target = rows[i]; targetTitle = t; break; }
      }
    }
    if (!target) return { ok: false, reason: 'Conversation not found: ' + sel };
    target.scrollIntoView({ block: 'nearest' });
    target.click();
    await new Promise((r) => setTimeout(r, 200));
    return { ok: true, title: targetTitle };
  })(${JSON.stringify(selector.trim())})`;
}

@Injectable()
export class AntigravityIdeAdapter {
  private readonly logger = new Logger(AntigravityIdeAdapter.name);

  constructor(private readonly cdp: CdpClient) {}

  listWindows(): Promise<AntigravityWindow[]> {
    return this.cdp.discoverWindows();
  }

  resolveWindow(rootPath: string): Promise<WindowResolutionResult> {
    return this.cdp.resolveWindowForProject(rootPath);
  }

  async sendPrompt(
    win: AntigravityWindow,
    text: string,
    opts?: { newChat?: boolean },
  ): Promise<{ ok: boolean; reason?: string }> {
    if (!text.trim()) {
      return { ok: false, reason: 'Prompt text is empty' };
    }
    return this.cdp.evaluate<{ ok: boolean; reason?: string }>(
      win.wsUrl,
      buildSendPromptExpression(text, Boolean(opts?.newChat)),
      { awaitPromise: true, timeoutMs: 8000 },
    );
  }

  async listConversations(
    win: AntigravityWindow,
  ): Promise<IdeConversationSummary[]> {
    const expr = `(() => {
      const rows = Array.from(document.querySelectorAll('[data-testid="conversation-row-sidebar"]'));
      return rows.map((el, i) => ({
        index: i + 1,
        title: ((el.innerText || el.textContent || '').trim().split(/\\r?\\n/)[0] || ('Conversation ' + (i + 1))).trim(),
        active: el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-current') === 'true' || el.getAttribute('data-active') === 'true' || /\\b(active|selected)\\b/i.test(el.className || ''),
      }));
    })()`;
    return this.cdp.evaluate<IdeConversationSummary[]>(win.wsUrl, expr, {
      awaitPromise: false,
    });
  }

  async switchConversation(
    win: AntigravityWindow,
    selector: string,
  ): Promise<{ ok: boolean; title?: string; reason?: string }> {
    if (!selector.trim()) {
      return { ok: false, reason: 'Conversation selector is empty' };
    }
    return this.cdp.evaluate<{ ok: boolean; title?: string; reason?: string }>(
      win.wsUrl,
      buildSwitchConversationExpression(selector),
      { awaitPromise: true },
    );
  }

  async getStatus(win: AntigravityWindow): Promise<IdeStatus> {
    try {
      const probed = await this.cdp.evaluate<{
        isGenerating: boolean;
        hasActiveBackgroundTasks: boolean;
        backgroundStatus: string | null;
        pendingPrompts: VisibleApprovalPrompt[];
      }>(win.wsUrl, buildStatusExpression(), { awaitPromise: false });
      return { online: true, windowTitle: win.title, ...probed };
    } catch (err) {
      this.logger.warn(
        `CDP status probe failed for "${win.title}": ${err instanceof Error ? err.message : String(err)}`,
      );
      return {
        online: false,
        windowTitle: win.title,
        isGenerating: false,
        hasActiveBackgroundTasks: false,
        backgroundStatus: null,
        pendingPrompts: [],
      };
    }
  }

  async stopGeneration(win: AntigravityWindow): Promise<{
    ok: boolean;
    outcome: 'stopped' | 'not_running' | 'failed';
    reason?: string;
  }> {
    const expr = `(async () => {
      const el = document.querySelector('[data-tooltip-id="input-send-button-cancel-tooltip"]');
      if (!el || el.offsetParent === null) return { ok: true, outcome: 'not_running' };
      (el.closest('button') || el).click();
      await new Promise((r) => setTimeout(r, 350));
      const stillEl = document.querySelector('[data-tooltip-id="input-send-button-cancel-tooltip"]');
      if (stillEl && stillEl.offsetParent !== null) {
        return { ok: false, outcome: 'failed', reason: 'Generation still active after cancel click' };
      }
      return { ok: true, outcome: 'stopped' };
    })()`;
    return this.cdp.evaluate(win.wsUrl, expr, { awaitPromise: true });
  }

  async answerVisiblePrompt(
    win: AntigravityWindow,
    decision: 'allow' | 'deny',
  ): Promise<{ ok: boolean; clickedText?: string; reason?: string }> {
    const expr = `((dec) => {
      const allowRe = /^(allow once|allow|approve|run|accept|yes|confirm|proceed)$/i;
      const denyRe = /^(deny|reject|cancel|no|disallow)$/i;
      const re = dec === 'allow' ? allowRe : denyRe;
      const boxes = document.querySelectorAll(${JSON.stringify(PROMPT_CONTAINERS)});
      for (const box of boxes) {
        if (box.offsetParent === null && !box.getClientRects().length) continue;
        for (const btn of box.querySelectorAll('button, [role="button"]')) {
          if (btn.offsetParent === null || btn.disabled) continue;
          const label = (btn.innerText || btn.textContent || btn.getAttribute('aria-label') || '').trim();
          if (!label || /always/i.test(label) || !re.test(label)) continue;
          btn.click();
          return { ok: true, clickedText: label };
        }
      }
      return { ok: false, reason: 'No matching visible prompt button found' };
    })(${JSON.stringify(decision)})`;
    return this.cdp.evaluate(win.wsUrl, expr, { awaitPromise: false });
  }

  async readLatestReply(
    transcriptPath?: string | null,
    fallbackWindow?: AntigravityWindow,
  ): Promise<string | null> {
    if (transcriptPath) {
      const safePath = isPathInsideGeminiHome(transcriptPath);
      if (safePath) {
        try {
          const content = await fs.readFile(safePath, 'utf8');
          const fromTranscript = extractTranscriptReply(content);
          if (fromTranscript) return fromTranscript;
        } catch (err) {
          this.logger.debug(
            `Transcript read skipped (${safePath}): ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }
    if (!fallbackWindow) return null;
    try {
      const expr = `(() => {
        const root = document.querySelector('#conversation, #cascade, main') || document.body;
        const blocks = Array.from(root.querySelectorAll('[data-message-author-role="assistant"], [data-testid*="assistant"], [data-testid*="planner"], [data-testid*="response"], .prose, .markdown-body'));
        for (let i = blocks.length - 1; i >= 0; i -= 1) {
          const txt = (blocks[i].innerText || blocks[i].textContent || '').trim();
          if (txt) return txt.slice(0, ${MAX_DOM_REPLY_CHARS});
        }
        return null;
      })()`;
      return await this.cdp.evaluate<string | null>(
        fallbackWindow.wsUrl,
        expr,
        {
          awaitPromise: false,
        },
      );
    } catch {
      return null;
    }
  }
}
