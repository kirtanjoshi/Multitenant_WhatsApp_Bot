// usage: npm run reply -- <messageId> "<reply body>" [--confirm]
// Always creates a draft and prints the preview. Sends only with --confirm.
// Idempotency: the draft id is written to .sent-ledger.json BEFORE send; a re-run for the same
// original message reuses/skips instead of double-sending (see FINDINGS.md for the reconcile design).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { gmailClient } from './client.ts';
import { buildReply, parseMessage, toBase64Url } from './lib.ts';

const args = process.argv.slice(2);
const confirm = args.includes('--confirm');
const [messageId, body] = args.filter((a) => a !== '--confirm');
if (!messageId || !body) { console.error('usage: reply.ts <messageId> "<body>" [--confirm]'); process.exit(1); }

const LEDGER = new URL('.sent-ledger.json', import.meta.url);
const ledger: Record<string, { draftId: string; state: 'drafted' | 'sending' | 'sent' }> =
  existsSync(LEDGER) ? JSON.parse(readFileSync(LEDGER, 'utf8')) : {};
const save = () => writeFileSync(LEDGER, JSON.stringify(ledger, null, 2));

const gmail = gmailClient();
const { data } = await gmail.users.messages.get({ userId: 'me', id: messageId, format: 'full' });
const orig = parseMessage(data);
const reply = buildReply(orig, body);

const prior = ledger[messageId];
if (prior?.state === 'sent') { console.log(`Already sent for ${messageId}; refusing to send again.`); process.exit(0); }
if (prior?.state === 'sending') {
  console.error(`Previous send for ${messageId} had an UNCERTAIN outcome. Check the Sent folder (thread ${orig.threadId}) before retrying; delete the ledger entry only if it is not there.`);
  process.exit(2);
}

const requestBody = { message: { threadId: orig.threadId, raw: toBase64Url(reply.raw) } };
let draftId = prior?.draftId;
if (draftId) await gmail.users.drafts.update({ userId: 'me', id: draftId, requestBody });
else draftId = (await gmail.users.drafts.create({ userId: 'me', requestBody })).data.id!;
ledger[messageId] = { draftId, state: 'drafted' }; save();

console.log(`DRAFT ${draftId} (thread ${orig.threadId})\nTo:      ${reply.to}\nSubject: ${reply.subject}\nIn-Reply-To: ${reply.inReplyTo}\n--- body ---\n${reply.body}\n------------`);
if (!confirm) { console.log('Not sent. Re-run with --confirm to send this draft.'); process.exit(0); }

ledger[messageId] = { draftId, state: 'sending' }; save(); // persisted before the network call
const sent = await gmail.users.drafts.send({ userId: 'me', requestBody: { id: draftId } });
ledger[messageId] = { draftId, state: 'sent' }; save();
console.log(`SENT message ${sent.data.id} in thread ${sent.data.threadId}`);
