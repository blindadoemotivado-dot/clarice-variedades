import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  extractProductMetadata,
  decodeHtmlEntities,
  clearMercadoLibreTokenCacheForTests,
} from './productMetadataServerFn';
import { normalizeAffiliateProductUrl } from '@/utils/affiliateLinkNormalizer';
import * as shopeeOpenApi from './shopeeOpenApi';

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env['ML_CLIENT_ID'];
  delete process.env['ML_CLIENT_SECRET'];
  clearMercadoLibreTokenCacheForTests();
});

describe('extractProductMetadata', () => {
  it('decodes HTML entities correctly', () => {
    expect(decodeHtmlEntities('Oferta &quot;Especial&#34; 10&#43; &amp; Frete')).toBe(
      'Oferta "Especial" 10+ & Frete'
    );
    expect(decodeHtmlEntities('Beliche D&#39;Arte &lt;Premium&gt; &nbsp;')).toBe(
      "Beliche D'Arte <Premium>  "
    );
  });
  it('extracts real title and image from Shopee short link without fake fallbacks', async () => {
    const res = await extractProductMetadata('https://s.shopee.com.br/40iNZkIFU7');

    expect(res.success).toBe(true);
    expect(res.title).toBeDefined();
    expect(res.title?.toLowerCase()).toContain('beliche');
    expect(res.title).not.toBe('Oferta Shopee');

    // Never fills fake prices (79.90, 106.53, etc.)
    expect(res.currentPrice).toBeUndefined();
    expect(res.originalPrice).toBeUndefined();

    // Never uses unsplash
    if (res.imageUrl) {
      expect(res.imageUrl).not.toContain('unsplash.com');
      expect(res.imageUrl).toContain('susercontent.com');
    }

    // Must be marked as partial because price was not provided by Shopee anti-bot
    expect(res.partial).toBe(true);
    expect(res.marketplace).toBe('shopee');
  }, 15000);

  it('preserves currentPrice and originalPrice when passed from clipboard shared text', async () => {
    const res = await extractProductMetadata('https://s.shopee.com.br/40iNZkIFU7', {
      preservedCurrentPrice: '2.707,69',
      preservedOriginalPrice: '3.500,00',
    });

    expect(res.success).toBe(true);
    expect(res.currentPrice).toBe('2.707,69');
    expect(res.originalPrice).toBe('3.500,00');
    // If image was also fetched, partial should be false
    if (res.imageUrl) {
      expect(res.partial).toBe(false);
    }
  }, 15000);

  it('uses Shopee Open API when credentials are provided', async () => {
    const mockOffer: shopeeOpenApi.ShopeeProductOffer = {
      itemId: '22894416890',
      title: 'Beliche Casinha Oficial Shopee API',
      imageUrl: 'https://down-br.img.susercontent.com/file/sg-fake-image',
      currentPrice: '2707,69',
      originalPrice: '3500,00',
    };

    const spy = vi
      .spyOn(shopeeOpenApi, 'fetchShopeeProductOffer')
      .mockResolvedValueOnce(mockOffer);

    const res = await extractProductMetadata('https://s.shopee.com.br/40iNZkIFU7', {
      shopeeAppId: '18364201389',
      shopeeSecret: 'my_secret_key',
    });

    expect(res.success).toBe(true);
    expect(res.title).toBe('Beliche Casinha Oficial Shopee API');
    expect(res.currentPrice).toBe('2707,69');
    expect(res.originalPrice).toBe('3500,00');
    expect(res.partial).toBe(false);

    spy.mockRestore();
  });

  it('extracts real price and title from Mercado Livre meli.la short link', async () => {
    const res = await extractProductMetadata('https://meli.la/11rvn3r');

    expect(res.success).toBe(true);
    expect(res.marketplace).toBe('mercadolivre');
    expect(res.title).toContain("Elseve Collagen Lifter");
    expect(parseFloat(res.currentPrice!.replace(',', '.'))).toBeGreaterThan(20);
    expect(parseFloat(res.originalPrice!.replace(',', '.'))).toBeGreaterThan(50);
    expect(res.imageUrl).toBeDefined();
    expect(res.imageUrl).toContain('mlstatic.com');
    expect(res.partial).toBe(false);
  }, 15000);

  it('handles invalid or empty URLs safely without throwing', async () => {
    const res = await extractProductMetadata('');
    expect(res.success).toBe(false);
    expect(res.error).toBeDefined();
  });

  it('extracts Mercado Livre direct item (MLB...) via official JSON API and upgrades thumbnail', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('api.mercadolibre.com/items/MLB1234567890')) {
        return new Response(
          JSON.stringify({
            id: 'MLB1234567890',
            title: 'Air Fryer Mondial 4L Preta',
            price: 299.9,
            original_price: 449.9,
            thumbnail: 'http://http2.mlstatic.com/D_12345-MLB-I.jpg',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('', { status: 403 });
    });

    const res = await extractProductMetadata(
      'https://produto.mercadolivre.com.br/MLB-1234567890-air-fryer'
    );

    expect(res.success).toBe(true);
    expect(res.marketplace).toBe('mercadolivre');
    expect(res.title).toBe('Air Fryer Mondial 4L Preta');
    expect(res.currentPrice).toBe('299,90');
    expect(res.originalPrice).toBe('449,90');
    expect(res.imageUrl).toBe('http://http2.mlstatic.com/D_12345-MLB-O.jpg');
    expect(res.partial).toBe(false);
    fetchSpy.mockRestore();
  });

  it('extracts Mercado Livre catalog product (/p/MLB...) via products API and /items fallback', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url === 'https://api.mercadolibre.com/products/MLB19876543') {
        return new Response(
          JSON.stringify({
            id: 'MLB19876543',
            name: 'Escova Secadora Britania Soft Bec02',
            pictures: [{ url: 'https://http2.mlstatic.com/D_NQ_NP_999-O.jpg' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.startsWith('https://api.mercadolibre.com/products/MLB19876543/items')) {
        return new Response(
          JSON.stringify({
            results: [{ price: 149.9, original_price: 199.9 }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('', { status: 403 });
    });

    const res = await extractProductMetadata(
      'https://www.mercadolivre.com.br/escova-secadora/p/MLB19876543'
    );

    expect(res.success).toBe(true);
    expect(res.title).toBe('Escova Secadora Britania Soft Bec02');
    expect(res.currentPrice).toBe('149,90');
    expect(res.originalPrice).toBe('199,90');
    expect(res.imageUrl).toBe('https://http2.mlstatic.com/D_NQ_NP_999-O.jpg');
    expect(res.partial).toBe(false);
    fetchSpy.mockRestore();
  });

  it('uses OAuth client_credentials token for /social/zizicabral links when ML_CLIENT_ID and ML_CLIENT_SECRET are configured', async () => {
    process.env['ML_CLIENT_ID'] = 'test-client-id';
    process.env['ML_CLIENT_SECRET'] = 'test-client-secret';

    let seenAuthHeader: string | null = null;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === 'https://www.mercadolivre.com.br/social/zizicabral') {
        return new Response(
          '<html><body><a href="https://www.mercadolivre.com.br/produto-teste/p/MLB55544433">Ver</a></body></html>',
          { status: 200, headers: { 'content-type': 'text/html' } }
        );
      }
      if (url === 'https://api.mercadolibre.com/oauth/token') {
        return new Response(
          JSON.stringify({ access_token: 'APP_USR_MOCK_TOKEN', expires_in: 21600 }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url === 'https://api.mercadolibre.com/products/MLB55544433') {
        seenAuthHeader = (init?.headers as Record<string, string>)?.['Authorization'] ?? null;
        return new Response(
          JSON.stringify({
            id: 'MLB55544433',
            name: 'Kit Organizador Cozinha Zizi',
            pictures: [{ url: 'https://http2.mlstatic.com/D_NQ_NP_555-O.jpg' }],
            buy_box_winner: { price: 89.9, original_price: 119.9 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    });

    const res = await extractProductMetadata('https://www.mercadolivre.com.br/social/zizicabral');

    expect(seenAuthHeader).toBe('Bearer APP_USR_MOCK_TOKEN');
    expect(res.success).toBe(true);
    expect(res.title).toBe('Kit Organizador Cozinha Zizi');
    expect(res.currentPrice).toBe('89,90');
    expect(res.originalPrice).toBe('119,90');
    expect(res.imageUrl).toBe('https://http2.mlstatic.com/D_NQ_NP_555-O.jpg');
    expect(res.partial).toBe(false);
    fetchSpy.mockRestore();
  });

  it('never returns generic "Mercado Livre" title and falls back to clean slug title with partial: true when blocked', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('api.mercadolibre.com')) {
        return new Response(JSON.stringify({ message: 'PolicyAgent', status: 403 }), { status: 403 });
      }
      return new Response(
        '<html><head><title>Mercado Livre</title><meta property="og:title" content="Mercado Livre" /></head><body>account-verification</body></html>',
        { status: 200, headers: { 'content-type': 'text/html' } }
      );
    });

    const res = await extractProductMetadata(
      'https://www.mercadolivre.com.br/smartphone-motorola-edge-70-fusion-5g-fifa-world-cup-collection/p/MLB44556677?polycard_client=rec'
    );

    expect(res.success).toBe(true);
    expect(res.title).toBe('Smartphone Motorola Edge 70 Fusion 5g Fifa World Cup Collection');
    expect(res.title).not.toBe('Mercado Livre');
    expect(res.partial).toBe(true);
    fetchSpy.mockRestore();
  });

  it('extracts full OpenGraph from PC long URL /p/MLB67444410?wid=MLB6676374114 via produto.mercadolivre.com.br/MLB-6676374114 and converts affiliate tag', async () => {
    let fetchedProductUrl = '';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url === 'https://produto.mercadolivre.com.br/MLB-6676374114') {
        fetchedProductUrl = url;
        return new Response(
          `<html><head>
            <meta property="og:title" content="Kit 20 Cuecas Boxer Algodão Sem Costura - R$ 89,90" />
            <meta property="og:image" content="https://http2.mlstatic.com/D_NQ_NP_6676374114-O.jpg" />
            <meta property="product:price:amount" content="89.90" />
          </head><body></body></html>`,
          { status: 200, headers: { 'content-type': 'text/html' } }
        );
      }
      return new Response('', { status: 403 });
    });

    const pcUrl =
      'https://www.mercadolivre.com.br/kit-20-cuecas-boxer/p/MLB67444410?polycard_client=recommendations&wid=MLB6676374114#polycard';

    const res = await extractProductMetadata(pcUrl);
    expect(fetchedProductUrl).toBe('https://produto.mercadolivre.com.br/MLB-6676374114');
    expect(res.success).toBe(true);
    expect(res.title).toBe('Kit 20 Cuecas Boxer Algodão Sem Costura');
    expect(res.currentPrice).toBe('89,90');
    expect(res.imageUrl).toBe('https://http2.mlstatic.com/D_NQ_NP_6676374114-O.jpg');
    expect(res.partial).toBe(false);

    const converted = normalizeAffiliateProductUrl(pcUrl, {
      matt_word: 'zizicabral',
      matt_tool: '98630931',
    });
    expect(converted.status).toBe('auto_converted_pc');
    expect(converted.url).toContain('/p/MLB67444410');
    expect(converted.url).toContain('wid=MLB6676374114');
    expect(converted.url).toContain('matt_word=zizicabral');
    expect(converted.url).toContain('matt_tool=98630931');
    fetchSpy.mockRestore();
  });
});
