// usage: npm run search -- "from:alice newer_than:7d"
import { gmailClient } from './client.ts';
import { headerMap } from './lib.ts';

const q = process.argv[2];
if (!q) { console.error('usage: search.ts "<gmail query>"'); process.exit(1); }
const gmail = gmailClient();
const { data } = await gmail.users.messages.list({ userId: 'me', q, maxResults: 10 });
for (const { id } of data.messages ?? []) {
  const m = await gmail.users.messages.get({ userId: 'me', id: id!, format: 'metadata', metadataHeaders: ['From', 'Subject', 'Date'] });
  const h = headerMap(m.data.payload?.headers);
  console.log(`${id}\t${m.data.threadId}\t${h['date'] ?? ''}\t${h['from'] ?? ''}\t${h['subject'] ?? ''}`);
}
if (!data.messages?.length) console.log('(no results)');
