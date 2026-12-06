import { readFileSync } from 'node:fs';
import { google } from 'googleapis';

export const SCOPES = ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.compose'];
export const TOKEN_FILE = new URL('.token.json', import.meta.url);

export function oauthClient(redirectUri?: string) {
  const { GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_SECRET: secret } = process.env;
  if (!id || !secret) throw new Error('Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (see .env.example)');
  return new google.auth.OAuth2(id, secret, redirectUri);
}

export function gmailClient() {
  let refreshToken: string;
  try { refreshToken = JSON.parse(readFileSync(TOKEN_FILE, 'utf8')).refresh_token; }
  catch { throw new Error('No .token.json; run `npm run auth` first'); }
  const auth = oauthClient();
  auth.setCredentials({ refresh_token: refreshToken });
  return google.gmail({ version: 'v1', auth });
}
