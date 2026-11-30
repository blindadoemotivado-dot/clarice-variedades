import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { Storefront, Route } from './index';
import * as tenantService from '@/services/tenantService';
import * as catalogHook from '@/hooks/use-catalog';
import type { LojaAfiliado } from '@/types/tenant';
import type { AffiliateProduct } from '@/types/product';

vi.mock('@/components/pwa/InstallAppPrompt', () => ({
  InstallHeaderButton: () => null,
}));

const mockZiziStore: LojaAfiliado = {
  id: 'zizi-uuid-123',
  slug: 'achadinhos-da-zizi',
  nomeLoja: 'Achadinhos da Zizi',
  subtitulo: 'Ofertas selecionadas pela Zizi',
  corPrimaria: '#0F172A',
  corDestaque: '#FFE600',
  logoUrl: undefined,
  heroMascoteUrl: undefined,
  bannerUrl: undefined,
  whatsappVipUrl: '',
  instagramUrl: '',
  plano: 'pro',
  statusAssinatura: 'ativo',
};

const mockZiziProduct: AffiliateProduct = {
  id: 'prod-zizi-1',
  mlbId: 'MLB-67838482',
  title: 'Kit 1200 Lenço Umedecido Baby Club Aloe Vera',
  originalPrice: 99.9,
  currentPrice: 78.9,
  discountPercent: 21,
  installmentsText: 'À vista',
  imageUrl: 'https://http2.mlstatic.com/D_NQ_NP_901534-MLB111187215833_052026-P.webp',
  affiliateUrl: 'https://mercadolivre.com/sec/zizi-test',
  category: 'Casa & Cozinha',
  freeShipping: true,
  isFull: false,
  rating: 4.9,
  reviewsCount: 120,
  featured: true,
  status: 'ativo',
  marketplace: 'mercadolivre',
  lojaSlug: 'achadinhos-da-zizi',
};

describe('Multi-Tenant Isolation (Vitrine Pública)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
    localStorage.clear();
  });

  it('renderiza ?loja=achadinhos-da-zizi isolada sem referências visuais ou textuais à Clarice Achadinhos', async () => {
    vi.spyOn(Route, 'useSearch').mockReturnValue({ loja: 'achadinhos-da-zizi' } as any);
    vi.spyOn(tenantService, 'resolvePublicStore').mockResolvedValue({
      store: mockZiziStore,
      notFound: false,
    });
    vi.spyOn(catalogHook, 'useCatalog').mockReturnValue({
      products: [mockZiziProduct],
      pendingProducts: [],
      favorites: [],
      isSyncing: false,
      fetchCatalog: vi.fn().mockResolvedValue(undefined),
      toggleFavorite: vi.fn(),
      add: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
      reset: vi.fn(),
    } as any);

    render(<Storefront />);

    await waitFor(
      () => {
        expect(screen.getAllByText('Achadinhos da Zizi').length).toBeGreaterThan(0);
        expect(screen.getByText('Achadinhos por Achadinhos da Zizi')).toBeInTheDocument();
        expect(screen.getAllByText('Kit 1200 Lenço Umedecido Baby Club Aloe Vera').length).toBeGreaterThan(0);
      },
      { timeout: 2500 }
    );

    // Zero referências à Clarice Achadinhos no cabeçalho, banner ou rodapé
    expect(screen.queryByText(/Clarice Achadinhos/i)).not.toBeInTheDocument();
    expect(screen.queryByAltText(/Clarice Achadinhos/i)).not.toBeInTheDocument();
    const imgs = screen.queryAllByRole('img');
    for (const img of imgs) {
      const src = img.getAttribute('src') || '';
      expect(src).not.toContain('og-image.png');
      expect(src).not.toContain('icon-192x192.png');
      expect(src).not.toContain('avatar-circular.png');
    }
  });

  it('exibe página 404 neutra para ?loja=slug-inexistente sem cair na loja clarice', async () => {
    vi.spyOn(Route, 'useSearch').mockReturnValue({ loja: 'slug-inexistente' } as any);
    vi.spyOn(tenantService, 'resolvePublicStore').mockResolvedValue({
      store: null,
      notFound: true,
    });
    vi.spyOn(catalogHook, 'useCatalog').mockReturnValue({
      products: [],
      pendingProducts: [],
      favorites: [],
      isSyncing: false,
      fetchCatalog: vi.fn().mockResolvedValue(undefined),
      toggleFavorite: vi.fn(),
      add: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
      reset: vi.fn(),
    } as any);

    render(<Storefront />);

    await waitFor(() => {
      expect(screen.getByText('Loja não encontrada')).toBeInTheDocument();
    });

    expect(screen.queryByText(/Clarice Achadinhos/i)).not.toBeInTheDocument();
  });
});
