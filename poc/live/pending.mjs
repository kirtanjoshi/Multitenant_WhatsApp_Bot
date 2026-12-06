// node pending.mjs   - unknown sender ids the gate dropped (ids only, never text)
import { gateLog } from './lib.mjs';
const seen = new Map();
for (const e of gateLog()) if (e.d === 'unknown-sender' && e.from) { const s = seen.get(e.from) || { n: 0 }; s.n++; s.last = e.t; seen.set(e.from, s); }
if (!seen.size) console.log('no unknown senders seen yet');
for (const [id, s] of seen) console.log(`${id}  x${s.n}  last ${s.last}   -> node allow.mjs ${id}`);
