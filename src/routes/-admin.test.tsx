import React from 'react';
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { AdminRoutePage } from './admin';

// Mock ResizeObserver para Radix UI em ambiente JSDOM
class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  window.scrollTo = vi.fn();
  (window as any).ResizeObserver = MockResizeObserver;
  Object.assign(navigator, {
    clipboard: {
      writeText: vi.fn().mockResolvedValue(undefined),
    },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('AdminRoutePage (/admin)', () => {
  it('renderiza a tela de login inicial com segurança e sem exceções', () => {
    render(<AdminRoutePage />);

    expect(screen.getByText(/Acesso ao Painel Clarice/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Super Admin/i).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Lojista Assinante/i })).toBeInTheDocument();

    const pinInput = screen.getByPlaceholderText('••••••••');
    expect(pinInput).toBeInTheDocument();
    expect(pinInput).toHaveAttribute('type', 'password');
    expect(pinInput).toHaveAttribute('autocomplete', 'current-password');
  });

  it('permite alternar para o modo de login do Lojista Assinante', () => {
    render(<AdminRoutePage />);

    const lojistaBtn = screen.getByRole('button', { name: /Lojista Assinante/i });
    fireEvent.click(lojistaBtn);

    expect(screen.getByPlaceholderText('seuemail@exemplo.com.br')).toBeInTheDocument();
    const criarLojaLink = screen.getByRole('link', { name: /Ainda não tem uma loja\? Criar minha loja/i });
    expect(criarLojaLink).toBeInTheDocument();
    expect(criarLojaLink).toHaveAttribute('href', 'https://clariceachadinhos.lovable.app/');
  });

  it('sobrevive e renderiza com segurança mesmo com dados corrompidos no localStorage ou sessionStorage', () => {
    localStorage.setItem('clarice_admin_session', '{ invalid json garbage');
    localStorage.setItem('clarice_lojista_session', '{"corrupted": true}');
    sessionStorage.setItem('clarice_admin_authenticated', 'random_string');

    expect(() => render(<AdminRoutePage />)).not.toThrow();
    expect(screen.getByText(/Acesso ao Painel Clarice/i)).toBeInTheDocument();
  });

  it('restaura sessão autenticada do Super Admin sem lançar exceções', async () => {
    sessionStorage.setItem('clarice_admin_authenticated', 'true');
    sessionStorage.setItem('clarice_admin_role', 'super_admin');

    render(<AdminRoutePage />);

    await waitFor(() => {
      expect(screen.getByText(/Painel Super Admin • Clarice SaaS/i)).toBeInTheDocument();
      expect(screen.getAllByText(/Super Admin/i).length).toBeGreaterThan(0);
    });
  });

  it('restaura sessão autenticada de Lojista Assinante a partir do localStorage sem lançar exceções', async () => {
    const mockStore = {
      id: 'demo-id',
      slug: 'loja-demo',
      nomeLoja: 'Loja Teste Demo',
      plano: 'pro',
      statusAssinatura: 'ativo',
      corPrimaria: '#0F172A',
      corDestaque: '#FFE600',
    };

    localStorage.setItem(
      'clarice_lojista_session',
      JSON.stringify({ slug: 'loja-demo', store: mockStore, timestamp: Date.now() })
    );

    render(<AdminRoutePage />);

    await waitFor(() => {
      expect(screen.getByText(/Gestão • Loja Teste Demo/i)).toBeInTheDocument();
      expect(screen.getByText(/Ir para Loja/i)).toBeInTheDocument();
    });
  });

  it('mantém o header limpo sem botão redundante no Super Admin e exibe abas unificadas', async () => {
    sessionStorage.setItem('clarice_admin_authenticated', 'true');
    sessionStorage.setItem('clarice_admin_role', 'super_admin');

    render(<AdminRoutePage />);

    await waitFor(() => {
      expect(screen.getByText(/Painel Super Admin • Clarice SaaS/i)).toBeInTheDocument();
    });

    // Garante que o botão redundante 'Painel Clarice' foi removido do header
    expect(screen.queryByRole('button', { name: /Painel Clarice/i })).not.toBeInTheDocument();

    // Garante que 'Voltar ao Super Admin' NÃO aparece quando já está na matriz
    expect(screen.queryByRole('button', { name: /Voltar ao Super Admin/i })).not.toBeInTheDocument();

    // Valida que a aba unificada 'Produtos & Ofertas' está presente e 'Radar' foi removida das abas principais
    expect(screen.getByRole('tab', { name: /Produtos & Ofertas/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /WhatsApp/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Ajustes/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Personalizar Loja/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Lojas/i })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Radar/i })).not.toBeInTheDocument();

    // Valida que o seletor interno tem 'Cadastro Individual' e 'Lote / Radar de Ofertas'
    expect(screen.getByRole('button', { name: /Cadastro Individual/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Lote \/ Radar de Ofertas/i })).toBeInTheDocument();
  });
});
