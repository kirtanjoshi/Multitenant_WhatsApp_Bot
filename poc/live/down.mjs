// node down.mjs [--wipe]   stop everything. --wipe also deletes volumes (WAHA linked session, n8n DB).
import { execFileSync } from 'node:child_process';
import { dir, stopBg } from './lib.mjs';
execFileSync('docker', ['compose', 'down', ...(process.argv.includes('--wipe') ? ['-v'] : [])], { cwd: dir, stdio: 'inherit' });
for (const n of ['gate', 'zenith']) console.log(n, stopBg(n) ? 'stopped' : 'not started by up.mjs (left alone)');
