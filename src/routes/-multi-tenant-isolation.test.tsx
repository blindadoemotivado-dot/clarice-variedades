import React from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { Storefront, Route } from './index';
import { AdminRoutePage } from './admin';
import { MERCHANT_STORE_SLUG_KEY } from '@/hooks/use-tenant';
import * as tenantService from '@/services/tenantService';
import * as catalogHook from '@/hooks/use-catalog';
import { DEFAULT_CLARICE_STORE, type LojaAfiliado } from '@/types/tenant';
import type { AffiliateProduct } from '@/types/product';

class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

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
  let mockNavigate: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
    localStorage.clear();
    window.scrollTo = vi.fn();
    (window as any).ResizeObserver = MockResizeObserver;
    mockNavigate = vi.fn();
    vi.spyOn(Route, 'useNavigate').mockReturnValue(mockNavigate as any);
  });

  afterEach(() => {
    cleanup();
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

  it('botão "Ir para Loja" no /admin aponta para /?loja=<slug_do_lojista>', async () => {
    localStorage.setItem(
      'clarice_lojista_session',
      JSON.stringify({ slug: 'achadinhos-da-zizi', store: mockZiziStore, timestamp: Date.now() })
    );
    sessionStorage.setItem('clarice_admin_authenticated', 'true');
    sessionStorage.setItem('clarice_admin_role', 'lojista');
    sessionStorage.setItem('clarice_admin_store_slug', 'achadinhos-da-zizi');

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

    render(<AdminRoutePage />);

    const irParaLojaLink = await screen.findByRole('link', { name: /Ir para Loja/i });
    expect(irParaLojaLink).toHaveAttribute('href', '/?loja=achadinhos-da-zizi');
  });

  it('abertura de / sem query string com lojista salvo no localStorage redireciona para /?loja=<slug_do_lojista>', async () => {
    localStorage.setItem(MERCHANT_STORE_SLUG_KEY, 'achadinhos-da-zizi');
    vi.spyOn(Route, 'useSearch').mockReturnValue({} as any);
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

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith({
        to: '/',
        search: { loja: 'achadinhos-da-zizi' },
        replace: true,
      });
    });

    const merchantPanelLink = await screen.findByRole('link', { name: /Painel da Minha Loja/i });
    expect(merchantPanelLink).toHaveAttribute('href', '/admin');
  });

  it('abertura de / sem sessão e sem ?loja= mantém fallback para a loja clarice', async () => {
    vi.spyOn(Route, 'useSearch').mockReturnValue({} as any);
    const resolveSpy = vi.spyOn(tenantService, 'resolvePublicStore').mockResolvedValue({
      store: DEFAULT_CLARICE_STORE,
      notFound: false,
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
      expect(resolveSpy).toHaveBeenCalledWith({ domain: undefined });
    });

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getAllByText(/Clarice Achadinhos/i).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: /^Painel da Loja$/i })).toHaveAttribute('href', '/admin');
  });
});
