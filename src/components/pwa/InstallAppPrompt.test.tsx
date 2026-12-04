import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { InstallAppPrompt, InstallHeaderButton } from './InstallAppPrompt';

describe('PWA Install Components', () => {
  beforeEach(() => {
    localStorage.clear();
    delete window.__clarice_deferred_pwa_prompt;
    vi.restoreAllMocks();
  });

  describe('InstallHeaderButton', () => {
    it('renders install button when not in standalone mode', () => {
      render(<InstallHeaderButton />);
      expect(screen.getByRole('button', { name: /Instalar Aplicativo Oficial/i })).toBeInTheDocument();
      expect(screen.getByText(/Instalar App/i)).toBeInTheDocument();
    });

    it('dispatches clarice:open-install-prompt when clicked and no deferredPrompt exists', () => {
      const dispatchSpy = vi.spyOn(window, 'dispatchEvent');
      render(<InstallHeaderButton />);

      const btn = screen.getByRole('button', { name: /Instalar Aplicativo Oficial/i });
      fireEvent.click(btn);

      expect(dispatchSpy).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'clarice:open-install-prompt' })
      );
    });
  });

  describe('InstallAppPrompt', () => {
    it('opens and displays app branding when clarice:open-install-prompt is dispatched', () => {
      render(<InstallAppPrompt />);

      // Inicialmente não deve estar visível se não houver deferredPrompt nem iOS trigger
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      // Dispara o evento de abertura manual
      act(() => {
        window.dispatchEvent(new CustomEvent('clarice:open-install-prompt'));
      });

      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.getByText('Clarice Achadinhos')).toBeInTheDocument();
      expect(screen.getByText(/App Oficial · Leve, rápido e sem barras/i)).toBeInTheDocument();
      expect(screen.getByText(/Agora não/i)).toBeInTheDocument();
    });

    it('dismisses prompt and records 7-day cooldown in localStorage on close', () => {
      render(<InstallAppPrompt />);

      act(() => {
        window.dispatchEvent(new CustomEvent('clarice:open-install-prompt'));
      });

      expect(screen.getByRole('dialog')).toBeInTheDocument();

      const closeBtn = screen.getByRole('button', { name: /Fechar aviso de instalação/i });
      fireEvent.click(closeBtn);

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      const saved = localStorage.getItem('clarice_pwa_dismissed_v2');
      expect(saved).toBeTruthy();
      expect(Number(saved)).toBeGreaterThan(0);
    });

    it('opens 2-step Android/iOS instructions on /admin when clicking InstallHeaderButton without deferredPrompt', () => {
      window.history.pushState({}, '', '/admin');
      render(
        <>
          <InstallHeaderButton />
          <InstallAppPrompt />
        </>
      );

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /Instalar Aplicativo Oficial/i }));

      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.getByText(/Android Chrome:/i)).toBeInTheDocument();
      expect(screen.getByText(/iOS Safari:/i)).toBeInTheDocument();
      window.history.pushState({}, '', '/');
    });

    it('captures beforeinstallprompt on /admin and calls prompt() on InstallHeaderButton click', async () => {
      window.history.pushState({}, '', '/admin');
      const promptMock = vi.fn().mockResolvedValue(undefined);
      const fakeEvent = Object.assign(new Event('beforeinstallprompt'), {
        prompt: promptMock,
        userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
      });

      render(
        <>
          <InstallHeaderButton />
          <InstallAppPrompt />
        </>
      );

      act(() => {
        window.dispatchEvent(fakeEvent);
      });

      // Não deve abrir banner automático no /admin, apenas armazenar o prompt
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Instalar Aplicativo Oficial/i }));
      });

      expect(promptMock).toHaveBeenCalledTimes(1);
      window.history.pushState({}, '', '/');
    });
  });
});
