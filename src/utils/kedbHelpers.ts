export const KEDB_CATEGORIES = [
  'Banco / RLS',
  'Multi-Tenant',
  'Links / Afiliados',
  'Auth / Sessão',
  'UI / Mobile',
  'Deploy / Build',
] as const;

export type KnownErrorCategory = (typeof KEDB_CATEGORIES)[number];

export const KEDB_SEVERITIES = ['critica', 'alta', 'media', 'baixa'] as const;
export type KnownErrorSeverity = (typeof KEDB_SEVERITIES)[number];

export const KEDB_STATUSES = ['resolvido', 'contorno', 'investigando'] as const;
export type KnownErrorStatus = (typeof KEDB_STATUSES)[number];

export interface KnownErrorRecord {
  id: string;
  code: string;
  title: string;
  category: string;
  severity: KnownErrorSeverity;
  status: KnownErrorStatus;
  symptoms: string;
  workaround: string;
  root_cause: string;
  permanent_fix: string;
  affected_files: string[];
  tags: string[];
  recurrence_count: number;
  created_at: string;
  updated_at: string;
}

export interface UpsertKnownErrorInput {
  id?: string;
  title: string;
  category: string;
  severity: KnownErrorSeverity;
  status: KnownErrorStatus;
  symptoms: string;
  workaround: string;
  root_cause: string;
  permanent_fix: string;
  affected_files: string[];
  tags?: string[];
}

/**
 * Generates the next sequential Known Error code (e.g. KE-001, KE-006, KE-010).
 */
export function generateNextKnownErrorCode(existingCodes: string[]): string {
  let maxNumber = 0;

  for (const rawCode of existingCodes) {
    const match = /^KE-(\d+)$/i.exec(String(rawCode || '').trim());
    if (!match) continue;
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isFinite(parsed) && parsed > maxNumber) {
      maxNumber = parsed;
    }
  }

  return `KE-${String(maxNumber + 1).padStart(3, '0')}`;
}

/**
 * Filters Known Error records by category and case-insensitive search query.
 */
export function filterKnownErrors(
  items: KnownErrorRecord[],
  query: string,
  category: string
): KnownErrorRecord[] {
  const normalizedCategory = String(category || 'Todas').trim();
  const normalizedQuery = String(query || '').trim().toLowerCase();

  return items.filter((item) => {
    if (normalizedCategory && normalizedCategory !== 'Todas' && item.category !== normalizedCategory) {
      return false;
    }

    if (!normalizedQuery) {
      return true;
    }

    const searchableParts = [
      item.code,
      item.title,
      item.symptoms,
      item.root_cause,
      item.workaround,
      item.permanent_fix,
      ...(Array.isArray(item.tags) ? item.tags : []),
      ...(Array.isArray(item.affected_files) ? item.affected_files : []),
    ];

    return searchableParts.some((part) => String(part || '').toLowerCase().includes(normalizedQuery));
  });
}

/**
 * Formats a concise support summary for clipboard copy.
 */
export function formatKnownErrorClipboardText(item: KnownErrorRecord): string {
  const filesLine =
    Array.isArray(item.affected_files) && item.affected_files.length > 0
      ? `\nArquivos afetados: ${item.affected_files.join(', ')}`
      : '';

  return [
    `[${item.code}] ${item.title} (${item.category} | Severidade: ${item.severity} | Status: ${item.status})`,
    `Sintoma: ${item.symptoms}`,
    `Contorno Imediato (Suporte): ${item.workaround}`,
    `Causa Raiz: ${item.root_cause}`,
    `Correção Definitiva: ${item.permanent_fix}${filesLine}`,
  ].join('\n');
}
