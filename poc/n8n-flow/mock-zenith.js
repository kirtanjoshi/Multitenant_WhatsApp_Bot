// Mock Zenith: POST /transform-text/ {text,prompt} -> {transformed_text,message} (same shape as zenit/backend text_processor.transform_text).
'use strict';
const http = require('node:http');

function start({ port, host = '0.0.0.0' }) {
  const calls = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (req.method !== 'POST' || req.url !== '/transform-text/') return res.writeHead(404).end();
      let b;
      try { b = JSON.parse(Buffer.concat(chunks)); } catch { return res.writeHead(400).end(); }
      if (!b.text || !b.prompt) return res.writeHead(400, { 'Content-Type': 'application/json' }).end('{"detail":"Text and prompt are required"}');
      calls.push(b);
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ transformed_text: `[mock-zenith] ${b.text}`, message: 'Instruction applied successfully.' }));
    });
  });
  return new Promise((r) => server.listen(port, host, () => r({ server, calls })));
}

module.exports = { start };
if (require.main === module) start({ port: 4103 }).then(() => console.log('mock-zenith :4103'));
