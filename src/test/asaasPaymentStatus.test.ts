import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
// @ts-expect-error JS serverless module
import paymentStatusHandler from '../../api/asaas/payment-status.js';
// @ts-expect-error JS serverless module
import checkoutHandler from '../../api/asaas/checkout.js';

describe('Asaas Transparent Pix Endpoints', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.ASAAS_API_KEY = 'asaas_test_key_123';
    process.env.ASAAS_API_URL = 'https://api.asaas.com/v3';
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('payment-status rejects invalid paymentId with 400', async () => {
    const req = new Request('https://clariceachadinhos.vercel.app/api/asaas/payment-status?paymentId=bad!', {
      method: 'GET',
    });
    const res = await paymentStatusHandler(req, {});
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.paid).toBe(false);
  });

  it('payment-status returns paid=true for RECEIVED/CONFIRMED and paid=false for PENDING', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'pay_123456', status: 'RECEIVED' }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'pay_123456', status: 'PENDING' }), { status: 200 })
      );

    const req1 = new Request(
      'https://clariceachadinhos.vercel.app/api/asaas/payment-status?paymentId=pay_123456',
      { method: 'GET' }
    );
    const res1 = await paymentStatusHandler(req1, {});
    expect(res1.status).toBe(200);
    expect(await res1.json()).toEqual({ success: true, status: 'RECEIVED', paid: true });

    const req2 = new Request(
      'https://clariceachadinhos.vercel.app/api/asaas/payment-status?paymentId=pay_123456',
      { method: 'GET' }
    );
    const res2 = await paymentStatusHandler(req2, {});
    expect(res2.status).toBe(200);
    expect(await res2.json()).toEqual({ success: true, status: 'PENDING', paid: false });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('checkout returns pixQrCodeImage, pixCopyPaste, and pixExpiresAt when Asaas returns pixQrCode', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [{ id: 'cus_999' }] }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'sub_999' }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [{ id: 'pay_999', invoiceUrl: 'https://www.asaas.com/i/real999' }],
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            encodedImage: 'base64pngdata',
            payload: '00020101021226830014br.gov.bcb.pix',
          }),
          { status: 200 }
        )
      );

    const req = new Request('https://clariceachadinhos.vercel.app/api/asaas/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        loja_slug: 'loja-teste',
        nome: 'Loja Teste',
        email: 'teste@gmail.com',
        plano: 'start',
      }),
    });

    const res = await checkoutHandler(req, {});
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.paymentId).toBe('pay_999');
    expect(json.invoiceUrl).toBe('https://www.asaas.com/i/real999');
    expect(json.pixQrCodeImage).toBe('base64pngdata');
    expect(json.pixCopyPaste).toBe('00020101021226830014br.gov.bcb.pix');
    expect(typeof json.pixExpiresAt).toBe('string');

    const subCallBody = JSON.parse(String(fetchSpy.mock.calls[1][1]?.body || '{}'));
    expect(subCallBody.externalReference).toBe('clarice:loja-teste');
  });

  it('checkout falls back gracefully to invoiceUrl when pixQrCode fails', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [{ id: 'cus_888' }] }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'sub_888' }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [{ id: 'pay_888', invoiceUrl: 'https://www.asaas.com/i/real888' }],
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response('Error', { status: 500 }));

    const req = new Request('https://clariceachadinhos.vercel.app/api/asaas/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        loja_slug: 'loja-fallback',
        nome: 'Loja Fallback',
        email: 'fallback@gmail.com',
        plano: 'start',
      }),
    });

    const res = await checkoutHandler(req, {});
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.invoiceUrl).toBe('https://www.asaas.com/i/real888');
    expect(json.pixQrCodeImage).toBeNull();
    expect(json.pixCopyPaste).toBeNull();
  });
});
