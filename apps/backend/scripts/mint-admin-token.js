// Generates a local operator/admin JWT for signing into the Admin Dashboard.
// Usage: node scripts/mint-admin-token.js [userId]
'use strict';
require('dotenv').config();
const crypto = require('node:crypto');

const secret = process.env.JWT_SECRET || 'dev-only-secret';
const sub = process.argv[2] || crypto.randomUUID();
const now = Math.floor(Date.now() / 1000);

const b64url = (obj) =>
  Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
const header = b64url({ alg: 'HS256', typ: 'JWT' });
const payload = b64url({ sub, role: 'admin', iat: now, exp: now + 7 * 86400 });
const sig = crypto
  .createHmac('sha256', secret)
  .update(`${header}.${payload}`)
  .digest('base64url');

console.log(`${header}.${payload}.${sig}`);
