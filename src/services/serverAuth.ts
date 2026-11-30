export interface ServerSessionPayload {
  role: 'super_admin' | 'lojista';
  slug?: string;
  email?: string;
  exp: number;
}

const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 dias

function getSigningSecret(): string {
  const secret =
    process.env.ADMIN_SESSION_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    '';

  if (!secret) {
    throw new Error(
      'Segredo de sessão administrativa (ADMIN_SESSION_SECRET ou SUPABASE_SERVICE_ROLE_KEY) não configurado no servidor.'
    );
  }
  return secret;
}

export async function signServerSessionToken(
  payload: Omit<ServerSessionPayload, 'exp'>
): Promise<string> {
  const { createHmac } = await import('node:crypto');
  const fullPayload: ServerSessionPayload = {
    ...payload,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export async function verifyServerSessionToken(
  token?: string | null
): Promise<ServerSessionPayload | null> {
  if (!token || typeof token !== 'string' || !token.includes('.')) {
    return null;
  }

  try {
    const { createHmac, timingSafeEqual } = await import('node:crypto');
    const [encoded, sig] = token.split('.');
    if (!encoded || !sig) return null;

    const expectedSig = createHmac('sha256', getSigningSecret())
      .update(encoded)
      .digest('base64url');

    const sigBuf = Buffer.from(sig, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }

    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as ServerSessionPayload;

    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }

    if (parsed.role !== 'super_admin' && parsed.role !== 'lojista') {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

export async function requireSuperAdminAuth(
  authToken?: string | null
): Promise<ServerSessionPayload> {
  const session = await verifyServerSessionToken(authToken);
  if (!session || session.role !== 'super_admin') {
    throw new Error('Não autorizado: sessão de Super Admin inválida ou expirada.');
  }
  return session;
}

export async function requireLojistaOrAdminAuth(
  authToken?: string | null,
  targetSlug?: string
): Promise<ServerSessionPayload> {
  const session = await verifyServerSessionToken(authToken);
  if (!session) {
    throw new Error('Não autorizado: faça login novamente no painel.');
  }
  if (session.role === 'super_admin') {
    return session;
  }
  const cleanTarget = (targetSlug || '').trim().toLowerCase();
  const sessionSlug = (session.slug || '').trim().toLowerCase();
  if (!cleanTarget || sessionSlug !== cleanTarget) {
    throw new Error('Não autorizado: sem permissão para alterar esta loja.');
  }
  return session;
}
