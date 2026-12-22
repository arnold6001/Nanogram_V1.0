// Auth tokens are held strictly in memory (never stored in localStorage/sessionStorage).
let memoryUserToken: string | null = null;
let memoryAdminToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryUserToken = token;
}

export function getAuthToken(): string | null {
  return memoryUserToken;
}

export function setAdminToken(token: string | null): void {
  memoryAdminToken = token;
}

export function getAdminToken(): string | null {
  return memoryAdminToken;
}

interface ApiRequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  useAdminToken?: boolean;
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const { body, useAdminToken = false, headers: customHeaders, ...rest } = options;
  const headers = new Headers(customHeaders);
  const token = useAdminToken ? memoryAdminToken : memoryUserToken;

  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (!useAdminToken) {
    headers.set('X-Requested-With', 'Nanogram');
  }

  let finalBody: BodyInit | undefined;
  if (body instanceof FormData) {
    finalBody = body;
  } else if (body !== undefined) {
    headers.set('Content-Type', 'application/json');
    finalBody = JSON.stringify(body);
  }

  const res = await fetch(path, {
    ...rest,
    headers,
    body: finalBody,
    credentials: useAdminToken ? 'omit' : 'include',
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : null;

  if (!res.ok) {
    const message = data && typeof data.error === 'string' ? data.error : `Request failed (${res.status})`;
    throw new Error(message);
  }

  return data as T;
}
