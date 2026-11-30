const ADMIN_TOKEN_KEY = 'clarice_admin_token';

export function setAdminAuthToken(token: string | null) {
  if (typeof window === 'undefined') return;
  try {
    if (token) {
      sessionStorage.setItem(ADMIN_TOKEN_KEY, token);
    } else {
      sessionStorage.removeItem(ADMIN_TOKEN_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function getAdminAuthToken(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const direct = sessionStorage.getItem(ADMIN_TOKEN_KEY);
    if (direct) return direct;

    const adminRaw = localStorage.getItem('clarice_admin_session');
    if (adminRaw) {
      const parsed = JSON.parse(adminRaw);
      if (typeof parsed?.token === 'string' && parsed.token) {
        return parsed.token;
      }
    }

    const lojistaRaw = localStorage.getItem('clarice_lojista_session');
    if (lojistaRaw) {
      const parsed = JSON.parse(lojistaRaw);
      if (typeof parsed?.token === 'string' && parsed.token) {
        return parsed.token;
      }
    }
  } catch {
    // ignore storage errors
  }
  return undefined;
}
