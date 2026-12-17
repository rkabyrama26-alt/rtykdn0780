import { auth } from '../lib/firebase.ts';

// Keep auth session token strictly in JS memory (never in localStorage/sessionStorage)
let memoryBearerToken: string | null = null;

export function setMemoryAuthToken(token: string | null) {
  memoryBearerToken = token;
}

export function getMemoryAuthToken(): string | null {
  return memoryBearerToken;
}

async function resolveBearerToken(): Promise<string | null> {
  if (memoryBearerToken) return memoryBearerToken;
  try {
    await auth.authStateReady();
    if (auth.currentUser) {
      return await auth.currentUser.getIdToken();
    }
  } catch {
    // Ignore Firebase readiness error if not signed in via Google
  }
  return null;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { requireAuth?: boolean } = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (typeof options.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const token = await resolveBearerToken();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  } else if (options.requireAuth) {
    throw new Error('يرجى تسجيل الدخول أولاً للمتابعة.');
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  if (!res.ok) {
    let message = `خطأ في الخادم (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {
      // Ignore parse error
    }
    throw new Error(message);
  }

  return (await res.json()) as T;
}

export async function downloadBuildArtifact(buildId: number, fallbackName: string): Promise<void> {
  const token = await resolveBearerToken();
  if (!token) {
    throw new Error('يرجى تسجيل الدخول لتحميل الحزمة.');
  }
  const res = await fetch(`/api/builds/${buildId}/download`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    let msg = 'تعذر تحميل ملف التطبيق.';
    try {
      const d = (await res.json()) as { error?: string };
      if (d.error) msg = d.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
