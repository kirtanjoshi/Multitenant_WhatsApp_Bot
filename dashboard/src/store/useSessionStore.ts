import { create } from 'zustand';

const STORAGE_URL_KEY = 'wa_admin_base_url';
const STORAGE_TOKEN_KEY = 'wa_admin_token';

interface SessionState {
  baseUrl: string;
  token: string;
  setBaseUrl: (baseUrl: string) => void;
  setToken: (token: string) => void;
  clearToken: () => void;
}

const initialUrl =
  typeof window !== 'undefined'
    ? sessionStorage.getItem(STORAGE_URL_KEY) || 'http://localhost:3100'
    : 'http://localhost:3100';

const initialToken =
  typeof window !== 'undefined'
    ? sessionStorage.getItem(STORAGE_TOKEN_KEY) || ''
    : '';

export const useSessionStore = create<SessionState>((set) => ({
  baseUrl: initialUrl,
  token: initialToken,
  setBaseUrl: (baseUrl) => {
    sessionStorage.setItem(STORAGE_URL_KEY, baseUrl);
    set({ baseUrl });
  },
  setToken: (token) => {
    sessionStorage.setItem(STORAGE_TOKEN_KEY, token);
    set({ token });
  },
  clearToken: () => {
    sessionStorage.removeItem(STORAGE_TOKEN_KEY);
    set({ token: '' });
  },
}));
