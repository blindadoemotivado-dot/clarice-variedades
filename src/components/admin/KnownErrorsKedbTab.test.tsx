import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import {
  filterKnownErrors,
  formatKnownErrorClipboardText,
  generateNextKnownErrorCode,
  type KnownErrorRecord,
} from '@/utils/kedbHelpers';
import { KnownErrorsKedbTab } from './KnownErrorsKedbTab';

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

const SAMPLE_ITEMS: KnownErrorRecord[] = [
  {
    id: '11111111-1111-1111-1111-111111111111',
    code: 'KE-001',
    title: 'Bloqueio WAF Mercado Livre em URLs de catálogo /p/MLB',
    category: 'Links / Afiliados',
    severity: 'alta',
    status: 'resolvido',
    symptoms: 'Links longos /p/MLB falham na captura de foto e preço.',
    workaround: 'Orientar lojista a copiar o link curto /sec/ ou meli.la.',
    root_cause: 'Página /p/MLB aciona account-verification no datacenter Vercel.',
    permanent_fix: 'Extrair wid=MLB... e buscar produto.mercadolivre.com.br/MLB-{id}.',
    affected_files: ['src/services/productMetadataServerFn.ts'],
    tags: ['mercadolivre', 'waf', 'catalogo'],
    recurrence_count: 4,
    created_at: '2026-11-30T10:00:00.000Z',
    updated_at: '2026-11-30T10:00:00.000Z',
  },
  {
    id: '22222222-2222-2222-2222-222222222222',
    code: 'KE-002',
    title: 'Falso positivo ao salvar produto sem retorno do Supabase',
    category: 'Banco / RLS',
    severity: 'critica',
    status: 'resolvido',
    symptoms: 'Toast informa salvo mas produto não aparece no catálogo.',
    workaround: 'Recarregar /admin e conferir se a sessão do lojista está ativa.',
    root_cause: 'Insert via anon key bloqueado por RLS sem checar erro/id.',
    permanent_fix: 'Usar Server Function autenticada com service role e .select(*).single().',
    affected_files: ['src/routes/admin.tsx', 'src/services/superAdminServerFn.ts'],
    tags: ['rls', 'supabase', 'persistencia'],
    recurrence_count: 2,
    created_at: '2026-11-30T11:00:00.000Z',
    updated_at: '2026-11-30T11:00:00.000Z',
  },
];

describe('kedbHelpers', () => {
  it('generates sequential KE-XXX codes', () => {
    expect(generateNextKnownErrorCode([])).toBe('KE-001');
    expect(generateNextKnownErrorCode(['KE-001', 'KE-005'])).toBe('KE-006');
    expect(generateNextKnownErrorCode(['KE-009', 'KE-002'])).toBe('KE-010');
  });

  it('filters known errors by category, code, symptom, root cause, tag, and affected file', () => {
    expect(filterKnownErrors(SAMPLE_ITEMS, '', 'Todas')).toHaveLength(2);
    expect(filterKnownErrors(SAMPLE_ITEMS, '', 'Banco / RLS')).toHaveLength(1);
    expect(filterKnownErrors(SAMPLE_ITEMS, 'KE-001', 'Todas')[0].code).toBe('KE-001');
    expect(filterKnownErrors(SAMPLE_ITEMS, 'account-verification', 'Todas')[0].code).toBe('KE-001');
    expect(filterKnownErrors(SAMPLE_ITEMS, 'superAdminServerFn.ts', 'Todas')[0].code).toBe('KE-002');
    expect(filterKnownErrors(SAMPLE_ITEMS, 'persistencia', 'Todas')[0].code).toBe('KE-002');
  });

  it('formats clipboard summary with code, workaround, and permanent fix', () => {
    const text = formatKnownErrorClipboardText(SAMPLE_ITEMS[0]);
    expect(text).toContain('[KE-001]');
    expect(text).toContain('Contorno Imediato (Suporte):');
    expect(text).toContain('Correção Definitiva:');
    expect(text).toContain('src/services/productMetadataServerFn.ts');
  });
});

describe('KnownErrorsKedbTab', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders cards, filters by search and category, and opens modal', () => {
    render(<KnownErrorsKedbTab initialItems={SAMPLE_ITEMS} />);

    expect(screen.getByText('KE-001')).toBeTruthy();
    expect(screen.getByText('KE-002')).toBeTruthy();
    expect(screen.getByText('4x')).toBeTruthy();

    const searchInput = screen.getByPlaceholderText(/Buscar por código/i);
    fireEvent.change(searchInput, { target: { value: 'KE-002' } });
    expect(screen.queryByText('KE-001')).toBeNull();
    expect(screen.getByText('KE-002')).toBeTruthy();

    fireEvent.change(searchInput, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Links / Afiliados' }));
    expect(screen.getByText('KE-001')).toBeTruthy();
    expect(screen.queryByText('KE-002')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Registrar Bug/i }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByText('Registrar Novo Bug (KEDB)')).toBeTruthy();
  });
});
