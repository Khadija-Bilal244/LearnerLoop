import axios, { AxiosError } from 'axios';

export const env = {
  apiBaseUrl: import.meta.env.VITE_API_BASE_URL ?? '/api/v1',
  useMock: import.meta.env.VITE_USE_MOCK === 'true',
};

/** Normalised error shape the UI works with. */
export class ApiError extends Error {
  status: number;
  code: string;
  fields?: Record<string, string>;
  constructor(message: string, status: number, code: string, fields?: Record<string, string>) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export const api = axios.create({
  baseURL: env.apiBaseUrl,
  // JWT lives in an httpOnly cookie set by the Express API.
  withCredentials: true,
  timeout: 20000,
  headers: { 'X-Requested-With': 'XMLHttpRequest' },
});

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

api.interceptors.response.use(
  (r) => r,
  (err: AxiosError<{ message?: string; code?: string; fields?: Record<string, string> }>) => {
    if (!err.response) {
      return Promise.reject(
        new ApiError('Cannot reach the server. Check your connection and try again.', 0, 'NETWORK'),
      );
    }
    const { status, data } = err.response;
    if (status === 401 && !err.config?.url?.includes('/auth/')) onUnauthorized?.();
    const fallback: Record<number, string> = {
      400: 'Some fields need attention.',
      401: 'Your session has ended. Sign in again.',
      403: 'You do not have access to this.',
      404: 'Not found.',
      409: 'This changed since you loaded it. Refresh and try again.',
      429: 'Too many requests. Wait a moment and try again.',
      503: 'A required service is unavailable right now.',
    };
    return Promise.reject(
      new ApiError(
        data?.message ?? fallback[status] ?? 'Something went wrong on the server.',
        status,
        data?.code ?? `HTTP_${status}`,
        data?.fields,
      ),
    );
  },
);

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return 'Something went wrong.';
}

/**
 * Resolves once the API client is ready. In demo mode the synthetic API is
 * lazy-loaded so it is code-split away from real deployments.
 */
export const apiReady: Promise<void> = env.useMock
  ? import('@/mock/adapter').then(({ installMockAdapter }) => installMockAdapter(api))
  : Promise.resolve();
