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

const defaultUrl =
  import.meta.env.VITE_CONTROL_PLANE_URL || 'http://localhost:3100';
const defaultToken = import.meta.env.VITE_OPERATOR_JWT || '';

const initialUrl =
  typeof window !== 'undefined'
    ? sessionStorage.getItem(STORAGE_URL_KEY) || defaultUrl
    : defaultUrl;

const initialToken =
  typeof window !== 'undefined'
    ? sessionStorage.getItem(STORAGE_TOKEN_KEY) || defaultToken
    : defaultToken;

export const useSessionStore = create<SessionState>((set) => ({
  baseUrl: initialUrl,
  token: initialToken,
  setBaseUrl: (baseUrl) => {
    sessionStorage.setItem(STORAGE_URL_KEY, baseUrl);
    set({ baseUrl });
  },
  setToken: (raw) => {
    const token = raw.trim().replace(/^Bearer\s+/i, '');
    sessionStorage.setItem(STORAGE_TOKEN_KEY, token);
    set({ token });
  },
  clearToken: () => {
    sessionStorage.removeItem(STORAGE_TOKEN_KEY);
    set({ token: '' });
  },
}));
