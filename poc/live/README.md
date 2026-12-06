# Live WhatsApp round-trip rig

WhatsApp -> real WAHA (:3300) -> dedicated n8n + Postgres (:5682) -> gate stub (host :4101, allowlist) -> real Zenith (host :4103) -> WAHA sendText -> WhatsApp.
Local only: all ports are loopback, except gate :4101 and Zenith :4103, which listen on all interfaces so Docker can reach them (gate needs a bearer token).

## Run

    node up.mjs        # creates .env with random secrets, compose up, publishes workflow, starts gate + Zenith, saves out/qr.png
    node status.mjs    # WAHA session, workflow active, gate decisions, filtered logs (no message text)
    node down.mjs      # stop (add --wipe to delete the linked WhatsApp session and n8n DB)

## Human steps

1. Run `node up.mjs`, open `out/qr.png`.
2. On a **TEST phone number**: WhatsApp > Settings > Linked devices > Link a device > scan the QR. The QR lasts about 60 s; run `node up.mjs` again for a fresh one.
3. `node status.mjs` should show `WAHA session: WORKING`.
4. From a **different phone**, message the test number `hello`. The gate drops it silently (unknown sender).
5. `node pending.mjs` lists the unknown sender id (ids only, never text). Allow it: `node allow.mjs <senderId>` (no restart needed).
6. Message again. `ping` and `help` are answered by n8n; anything else goes to Zenith and the reply comes back to the same chat.

Use a test number only: automated replies can get a WhatsApp number banned.
