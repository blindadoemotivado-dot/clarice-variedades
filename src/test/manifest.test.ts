import { describe, it, expect, vi, beforeEach } from 'vitest';
// @ts-expect-error JS serverless module
import manifestHandler from '../../api/manifest.js';

describe('Dynamic PWA Manifest (/api/manifest)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('returns default Clarice Achadinhos manifest when loja query is omitted or clarice', async () => {
    const req = new Request('https://clariceachadinhos.vercel.app/api/manifest');
    const res = await manifestHandler(req, {});
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/manifest+json');

    const json = await res.json();
    expect(json.id).toBe('/');
    expect(json.start_url).toBe('/');
    expect(json.name).toContain('Clarice Achadinhos');
    expect(json.display).toBe('standalone');
  });

  it('returns store-specific manifest with start_url=/?loja=loja-demo for valid demo slug', async () => {
    const req = new Request('https://clariceachadinhos.vercel.app/api/manifest?loja=loja-demo');
    const res = await manifestHandler(req, {});
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/manifest+json');

    const json = await res.json();
    expect(json.id).toBe('/?loja=loja-demo');
    expect(json.start_url).toBe('/?loja=loja-demo');
    expect(json.name).toContain('Achadinhos Demo FCIA');
    expect(json.display).toBe('standalone');
    expect(Array.isArray(json.icons)).toBe(true);
    expect(json.icons.length).toBeGreaterThan(0);
  });

  it('falls back safely to Clarice manifest for non-existent slug', async () => {
    const req = new Request('https://clariceachadinhos.vercel.app/api/manifest?loja=loja-inexistente-xyz-999');
    const res = await manifestHandler(req, {});
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.start_url).toBe('/');
    expect(json.name).toContain('Clarice Achadinhos');
  });
});
