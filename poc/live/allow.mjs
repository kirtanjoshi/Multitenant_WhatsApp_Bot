// node allow.mjs <senderId>   - add a sender to allowlist.txt (gate reads it on every request; no restart)
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dir } from './lib.mjs';
const id = process.argv[2];
if (!id || !/^[\w.-]+@(c\.us|lid)$/.test(id)) { console.error('usage: node allow.mjs <senderId>   e.g. 1234567890@lid or 9779800000000@c.us'); process.exit(1); }
const f = join(dir, 'allowlist.txt');
if (readFileSync(f, 'utf8').split(/\r?\n/).includes(id)) console.log('already allowed:', id);
else { appendFileSync(f, id + '\n'); console.log('allowed:', id); }
