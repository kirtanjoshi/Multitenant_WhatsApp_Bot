import axios, { AxiosRequestConfig } from 'axios';
import { useSessionStore } from '../store/useSessionStore';

function client() {
  const { baseUrl, token } = useSessionStore.getState();
  const instance = axios.create({
    baseURL: baseUrl.replace(/\/+$/, ''),
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  return instance;
}

function unwrap<T>(payload: unknown): T {
  if (payload && typeof payload === 'object' && 'data' in payload) {
    return (payload as { data: T }).data;
  }
  return payload as T;
}

function formatError(err: unknown): Error {
  if (axios.isAxiosError(err)) {
    const body = err.response?.data as
      | { error?: { message?: string | string[] }; message?: string | string[] }
      | undefined;
    const raw = body?.error?.message ?? body?.message ?? err.message;
    const msg = Array.isArray(raw) ? raw.join(', ') : String(raw);
    return new Error(msg);
  }
  return err instanceof Error ? err : new Error(String(err));
}

export async function GetRequest<T>(
  url: string,
  config?: AxiosRequestConfig,
): Promise<T> {
  try {
    const res = await client().get(url, config);
    return unwrap<T>(res.data);
  } catch (err) {
    throw formatError(err);
  }
}

export async function PostRequest<T>(
  url: string,
  data?: unknown,
  config?: AxiosRequestConfig,
): Promise<T> {
  try {
    const res = await client().post(url, data, config);
    return unwrap<T>(res.data);
  } catch (err) {
    throw formatError(err);
  }
}

export async function PatchRequest<T>(
  url: string,
  data?: unknown,
  config?: AxiosRequestConfig,
): Promise<T> {
  try {
    const res = await client().patch(url, data, config);
    return unwrap<T>(res.data);
  } catch (err) {
    throw formatError(err);
  }
}

export async function DeleteRequest<T = void>(
  url: string,
  config?: AxiosRequestConfig,
): Promise<T> {
  try {
    const res = await client().delete(url, config);
    return unwrap<T>(res.data);
  } catch (err) {
    throw formatError(err);
  }
}
