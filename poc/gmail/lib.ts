// Pure helpers (no network) so they can be unit-tested. Erasable TS only (Node type stripping).
export interface Part { mimeType?: string | null; filename?: string | null; headers?: { name?: string | null; value?: string | null }[] | null; body?: { data?: string | null } | null; parts?: Part[] | null }

export const MAX_BODY_CHARS = 20000;

export function headerMap(headers: Part['headers']): Record<string, string> {
  const out: Record<string, string> = {};
  for (const h of headers ?? []) if (h.name) out[h.name.toLowerCase()] = (h.value ?? '').replace(/[\r\n]+/g, ' ').trim();
  return out;
}

const decode = (data: string) => Buffer.from(data, 'base64url').toString('utf8');

function findPart(part: Part, mime: string): string | undefined {
  if (part.mimeType === mime && !part.filename && part.body?.data) return decode(part.body.data);
  for (const child of part.parts ?? []) {
    const found = findPart(child, mime);
    if (found !== undefined) return found;
  }
  return undefined;
}

// ponytail: regex HTML strip is lossy and not a sanitizer; fine because output is plain text treated as untrusted.
const htmlToText = (html: string) =>
  html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

export function extractPlainText(payload: Part): string {
  const text = findPart(payload, 'text/plain') ?? htmlToText(findPart(payload, 'text/html') ?? '');
  // drop control chars (keep \n \t), cap length
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\r\n?/g, '\n').slice(0, MAX_BODY_CHARS);
}

export interface ParsedMessage { id: string; threadId: string; from: string; replyTo: string; subject: string; messageId: string; references: string; body: string }

export function parseMessage(msg: { id?: string | null; threadId?: string | null; payload?: Part | null }): ParsedMessage {
  const h = headerMap(msg.payload?.headers);
  return {
    id: msg.id ?? '', threadId: msg.threadId ?? '', from: h['from'] ?? '', replyTo: h['reply-to'] ?? '',
    subject: h['subject'] ?? '', messageId: h['message-id'] ?? '', references: h['references'] ?? '',
    body: msg.payload ? extractPlainText(msg.payload) : '',
  };
}

const clean = (v: string) => v.replace(/[\r\n]+/g, ' ').trim(); // header-injection guard
const encodeSubject = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);

export interface Reply { to: string; subject: string; inReplyTo: string; references: string; body: string; raw: string }

/** Builds an RFC 2822 reply. Recipient = Reply-To if present, else From. */
export function buildReply(orig: ParsedMessage, body: string): Reply {
  if (!orig.messageId) throw new Error('original message has no Message-ID; cannot thread reply');
  const to = clean(orig.replyTo || orig.from);
  if (!to) throw new Error('original message has no From/Reply-To');
  const subject = /^re:/i.test(orig.subject) ? clean(orig.subject) : `Re: ${clean(orig.subject)}`;
  const inReplyTo = clean(orig.messageId);
  const references = [clean(orig.references), inReplyTo].filter(Boolean).join(' ');
  const raw = [
    `To: ${to}`, `Subject: ${encodeSubject(subject)}`, `In-Reply-To: ${inReplyTo}`, `References: ${references}`,
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '',
    (Buffer.from(body, 'utf8').toString('base64').match(/.{1,76}/g) ?? []).join('\r\n'),
  ].join('\r\n');
  return { to, subject, inReplyTo, references, body, raw };
}

export const toBase64Url = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
