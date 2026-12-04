export const config = {
  maxDuration: 30,
};

const PAID_STATUSES = new Set(['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH']);

function sendJson(isFetch, res, statusCode, payload) {
  if (isFetch) {
    return new Response(JSON.stringify(payload), {
      status: statusCode,
      headers: { 'content-type': 'application/json' },
    });
  }
  return res.status(statusCode).json(payload);
}

export default async function handler(req, res) {
  const isFetch = req && typeof req.headers?.get === 'function';
  const method = req?.method;

  if (method !== 'GET') {
    return sendJson(isFetch, res, 405, { success: false, error: 'Method not allowed' });
  }

  let paymentId = '';
  try {
    if (isFetch && req.url) {
      const parsed = new URL(req.url, 'https://clariceachadinhos.vercel.app');
      paymentId = String(parsed.searchParams.get('paymentId') || '').trim();
    } else if (req?.query?.paymentId) {
      paymentId = String(req.query.paymentId).trim();
    } else if (req?.url) {
      const parsed = new URL(req.url, 'https://clariceachadinhos.vercel.app');
      paymentId = String(parsed.searchParams.get('paymentId') || '').trim();
    }
  } catch {
    paymentId = '';
  }

  if (!/^[a-zA-Z0-9_-]{6,64}$/.test(paymentId)) {
    return sendJson(isFetch, res, 400, {
      success: false,
      paid: false,
      error: 'Parâmetro paymentId inválido ou ausente.',
    });
  }

  const asaasApiKey = process.env.ASAAS_API_KEY;
  const asaasApiUrl = (process.env.ASAAS_API_URL || 'https://api.asaas.com/v3').replace(/\/+$/, '');

  if (!asaasApiKey) {
    return sendJson(isFetch, res, 500, {
      success: false,
      paid: false,
      error: 'Gateway de pagamentos Asaas não configurado no servidor.',
    });
  }

  try {
    const asaasRes = await fetch(`${asaasApiUrl}/payments/${encodeURIComponent(paymentId)}`, {
      headers: {
        'Content-Type': 'application/json',
        access_token: asaasApiKey,
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!asaasRes.ok) {
      return sendJson(isFetch, res, asaasRes.status === 404 ? 404 : 502, {
        success: false,
        paid: false,
        error: `Falha ao consultar cobrança no Asaas (HTTP ${asaasRes.status}).`,
      });
    }

    const payment = await asaasRes.json();
    const status = String(payment?.status || 'PENDING').toUpperCase();
    const paid = PAID_STATUSES.has(status);

    return sendJson(isFetch, res, 200, {
      success: true,
      status,
      paid,
    });
  } catch (err) {
    return sendJson(isFetch, res, 502, {
      success: false,
      paid: false,
      error: err instanceof Error ? err.message : 'Erro ao consultar status do pagamento.',
    });
  }
}
