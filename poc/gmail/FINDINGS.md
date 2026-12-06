# WHATSAPP-11 Gmail OAuth PoC: findings

Status: code written; pure logic unit-tested (6 passing, `npm test`). **All live Google calls are UNVERIFIED** (no credentials or browser consent were available). Scripts load and fail cleanly without credentials, nothing more.

## Layout
`auth.ts` (OAuth code flow + PKCE S256, loopback `127.0.0.1:53682`), `search.ts`, `read.ts`, `reply.ts` (draft, then send only with `--confirm`), `lib.ts` (pure: header parsing, text extraction, RFC 2822 reply builder), `client.ts`, `lib.test.ts`.
Node >= 22.18 runs the `.ts` files directly (type stripping), so there is no build step. Only dependency: `googleapis@191.0.0` (pinned). Token file `.token.json` (mode 0600), `.env` and `.sent-ledger.json` are gitignored. Nothing secret is printed.

## Scope decision (PRD FR-05: list/search/read, draft, reply in thread)
| Option | Capabilities | Verdict |
|---|---|---|
| `gmail.readonly` + `gmail.compose` | read/search messages; create/update/send drafts and send | **Recommended.** Cannot delete, trash, relabel or change settings. |
| `gmail.modify` | everything above plus labels, trash, mark read | Over-privileged (bot never needs to mutate existing mail). |
| `gmail.send` only | send only | Insufficient: no read, no drafts (draft-then-confirm needs `compose`). |
| `gmail.compose` only | drafts + send | Insufficient: cannot read the thread. |

Caveat to verify live: `compose` can read its own drafts but not mailbox contents, so `readonly` is still needed. `gmail.metadata` is not enough (no body).
Production implications (from Google's scope classification, to confirm in the current docs): `gmail.readonly` and `gmail.compose` are **restricted** scopes. A multi-user production app that stores or serves this data via a server needs OAuth app verification plus an annual third-party security assessment (CASA), a privacy policy, and limited-use data compliance (no using email data for model training or ads). While in "Testing" status: max 100 test users and **refresh tokens expire after 7 days**. `gmail.send` is only "sensitive" (lighter review), but it is not sufficient for this flow. Per-user self-hosted/"personal use" deployments can stay in Testing, but must re-auth weekly.

## Reply mechanics
- Recipient = `Reply-To` else `From`. Subject gets one `Re: ` prefix. `In-Reply-To` = original `Message-ID`. `References` = original `References` + original `Message-ID`. `threadId` is passed in the draft message so Gmail threads it. Body is UTF-8 base64; non-ASCII subjects use RFC 2047.
- All header values have CR/LF stripped (header-injection guard; tested).
- Email text is treated as untrusted: `read.ts` prints it between BEGIN/END UNTRUSTED markers, strips control characters, caps at 20k chars, and HTML falls back to naive tag stripping (not a sanitizer). Never feed it to the model as instructions.
- Known gaps: no attachments, no quoted original, no `Cc`/reply-all, `From` display name is not validated.

## Design: per-user encrypted refresh-token storage (not built)
- Table `integration_credentials(user_id, provider, key_id, nonce, ciphertext, tag, scopes, created_at, revoked_at)`, unique on (user_id, provider). One row per user and integration; the app role reads only the caller's own row.
- AES-256-GCM, 32-byte key from env `TOKEN_KEYS` (JSON map `{"k2":"<base64>","k1":"..."}`) plus `TOKEN_ACTIVE_KEY=k2`. Fresh random 96-bit nonce per encryption. AAD = `user_id|provider|key_id`, which binds the ciphertext to its row so rows cannot be swapped.
- Rotation: add the new key, set it active, decrypt by the stored `key_id`, re-encrypt lazily on use or via a batch job, then drop the old key once no row references it. Prefer a KMS or secret manager for key material in production.
- Never log tokens. Refresh tokens are exchanged for short-lived access tokens held in memory only. On `invalid_grant`, mark revoked and ask the user to reconnect. Support disconnect with the token revoke endpoint plus row deletion.

## Design: idempotent send (partly prototyped in reply.ts)
1. Create the draft, then persist `{approvalId, draftId, rfc822 Message-ID or content hash, threadId, state=drafted}`. The PoC keeps this in `.sent-ledger.json` keyed by original message id.
2. On user confirmation, revalidate approval expiry, sender identity and thread, then set `state=sending` **before** the network call.
3. `drafts.send` → on success store the sent message id and set `sent`. A repeat approval for a `sent` row is a no-op.
4. Uncertain outcome (timeout, 5xx, crash with `sending`): do **not** blindly retry. Reconcile: `drafts.get(draftId)`. If it 404s, the draft was consumed, so it was probably sent. Confirm with `messages.list q="in:sent rfc822msgid:<id>"` or by thread plus recent time and exact recipient and subject. Found: mark `sent`. Not found and the draft still exists: safe to retry. Still unclear: ask the user.
5. Caveat: Gmail assigns the final RFC `Message-ID` on send unless one is set, so supplying our own `Message-ID` header in the draft (not done in the PoC) would make step 4 an exact lookup. Recommended for production. UNVERIFIED whether Gmail preserves a caller-supplied Message-ID; test it.

## What the user must do to verify live (UNVERIFIED until then)
1. Google Cloud Console: create/select a project, enable the **Gmail API**.
2. OAuth consent screen: User type External, status Testing, add your Gmail address as a **test user**, add scopes `gmail.readonly` and `gmail.compose`.
3. Credentials: create an OAuth client ID, type **Desktop app** (loopback redirects are allowed without registering a port). Copy `.env.example` to `.env` and fill `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
4. `cd poc/gmail && npm install && npm test`
5. `npm run auth`, open the printed URL, consent. Expect "OK: refresh token saved". (Unverified-app warning is expected: Advanced, then continue.)
6. `npm run search -- "newer_than:7d"` then `npm run read -- <id>`.
7. `npm run reply -- <id> "test reply"` and inspect the printed draft (also visible in Gmail Drafts, in the thread). Then add `--confirm` to send, and check the reply threads in the Gmail UI and that `References` and `In-Reply-To` look right in "Show original".
8. Also check: `refresh_token` is returned on first consent; the 7-day expiry in Testing mode; and the Message-ID question above.
