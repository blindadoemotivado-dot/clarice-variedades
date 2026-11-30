import { describe, expect, it } from 'vitest';
import {
  extractMlAffiliateParams,
  normalizeAffiliateProductUrl,
} from './affiliateLinkNormalizer';

describe('extractMlAffiliateParams', () => {
  it('extracts matt_word and matt_tool from a Mercado Livre affiliate URL', () => {
    const res = extractMlAffiliateParams(
      'https://www.mercadolivre.com.br/social/zizicabral?matt_word=zizi_tag&matt_tool=99887766&forceInApp=true'
    );
    expect(res).toEqual({
      matt_word: 'zizi_tag',
      matt_tool: '99887766',
    });
  });

  it('returns nulls when parameters are absent', () => {
    expect(
      extractMlAffiliateParams('https://www.mercadolivre.com.br/produto/p/MLB123456')
    ).toEqual({ matt_word: null, matt_tool: null });
  });
});

describe('normalizeAffiliateProductUrl', () => {
  it('preserves official short links unchanged as short_affiliate', () => {
    const mlShort = 'https://mercadolivre.com/sec/2AbCdEf';
    expect(normalizeAffiliateProductUrl(mlShort, { matt_word: 'zizi' })).toEqual({
      url: mlShort,
      status: 'short_affiliate',
    });

    const meliLa = 'https://meli.la/11rvn3r';
    expect(normalizeAffiliateProductUrl(meliLa, { matt_word: 'zizi' })).toEqual({
      url: meliLa,
      status: 'short_affiliate',
    });

    const shopeeShort = 'https://s.shopee.com.br/40iNZkIFU7';
    expect(normalizeAffiliateProductUrl(shopeeShort)).toEqual({
      url: shopeeShort,
      status: 'short_affiliate',
    });

    const shopeEe = 'https://shope.ee/9zAbCdE';
    expect(normalizeAffiliateProductUrl(shopeEe)).toEqual({
      url: shopeEe,
      status: 'short_affiliate',
    });
  });

  it('preserves long ML URL that already contains matt_word as tagged_affiliate', () => {
    const tagged =
      'https://www.mercadolivre.com.br/air-fryer/p/MLB123456?matt_word=minhatag&matt_tool=12345';
    expect(normalizeAffiliateProductUrl(tagged, { matt_word: 'outratag' })).toEqual({
      url: tagged,
      status: 'tagged_affiliate',
    });
  });

  it('cleans noise params, preserves wid, and injects matt_word + matt_tool on PC ML URLs', () => {
    const pcUrl =
      'https://www.mercadolivre.com.br/trena-laser/p/MLB22699235?polycard_client=recommendations&deal_print_id=abc&tracking_id=xyz&sid=123&position=2&pdp_filters=category%3AMLB123&wid=MLB4474856581#polycard_client=abc';
    const res = normalizeAffiliateProductUrl(pcUrl, {
      matt_word: 'zizicabral',
      matt_tool: '51555285',
    });

    expect(res.status).toBe('auto_converted_pc');
    expect(res.url).not.toContain('polycard_client');
    expect(res.url).not.toContain('deal_print_id');
    expect(res.url).not.toContain('tracking_id');
    expect(res.url).not.toContain('sid=');
    expect(res.url).not.toContain('position=');
    expect(res.url).not.toContain('pdp_filters=');
    expect(res.url).not.toContain('#');
    expect(res.url).toContain('/p/MLB22699235');
    expect(res.url).toContain('wid=MLB4474856581');
    expect(res.url).toContain('matt_word=zizicabral');
    expect(res.url).toContain('matt_tool=51555285');
  });

  it('returns untagged_warning with cleaned URL when store has no matt_word', () => {
    const pcUrl =
      'https://www.mercadolivre.com.br/trena-laser/p/MLB22699235?polycard_client=rec&wid=MLB111#hash';
    const res = normalizeAffiliateProductUrl(pcUrl, {});

    expect(res.status).toBe('untagged_warning');
    expect(res.url).toBe(
      'https://www.mercadolivre.com.br/trena-laser/p/MLB22699235?wid=MLB111'
    );
  });

  it('cleans Shopee PC URLs removing sp_atk, xptdk, uls_trackid, utm_* and fragment', () => {
    const shopeePc =
      'https://shopee.com.br/Produto-Legal-i.12345.67890?sp_atk=aaa&xptdk=bbb&uls_trackid=ccc&utm_source=fb&utm_medium=cpc#section';
    const res = normalizeAffiliateProductUrl(shopeePc);

    expect(res.status).toBe('shopee_pc_clean');
    expect(res.url).toBe('https://shopee.com.br/Produto-Legal-i.12345.67890');
  });
});
