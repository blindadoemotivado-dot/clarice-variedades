import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ClipboardCopy,
  Edit3,
  FileCode2,
  Loader2,
  Plus,
  Search,
  ShieldAlert,
  TrendingUp,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { getAdminAuthToken } from '@/lib/adminSession';
import {
  incrementKnownErrorRecurrenceServerFn,
  listKnownErrorsServerFn,
  upsertKnownErrorServerFn,
} from '@/services/superAdminServerFn';
import {
  KEDB_CATEGORIES,
  KEDB_SEVERITIES,
  KEDB_STATUSES,
  filterKnownErrors,
  formatKnownErrorClipboardText,
  type KnownErrorRecord,
  type KnownErrorSeverity,
  type KnownErrorStatus,
} from '@/utils/kedbHelpers';

interface KnownErrorFormState {
  id?: string;
  title: string;
  category: string;
  severity: KnownErrorSeverity;
  status: KnownErrorStatus;
  symptoms: string;
  workaround: string;
  root_cause: string;
  permanent_fix: string;
  affectedFilesText: string;
  tagsText: string;
}

const EMPTY_FORM: KnownErrorFormState = {
  title: '',
  category: 'Banco / RLS',
  severity: 'media',
  status: 'resolvido',
  symptoms: '',
  workaround: '',
  root_cause: '',
  permanent_fix: '',
  affectedFilesText: '',
  tagsText: '',
};

const SEVERITY_BADGE_MAP: Record<KnownErrorSeverity, { label: string; className: string }> = {
  critica: { label: 'Crítica', className: 'bg-rose-100 text-rose-800 border-rose-200' },
  alta: { label: 'Alta', className: 'bg-amber-100 text-amber-800 border-amber-200' },
  media: { label: 'Média', className: 'bg-sky-100 text-sky-800 border-sky-200' },
  baixa: { label: 'Baixa', className: 'bg-slate-100 text-slate-700 border-slate-200' },
};

const STATUS_BADGE_MAP: Record<KnownErrorStatus, { label: string; className: string }> = {
  resolvido: { label: 'Resolvido', className: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  contorno: { label: 'Contorno', className: 'bg-amber-100 text-amber-800 border-amber-200' },
  investigando: { label: 'Investigando', className: 'bg-purple-100 text-purple-800 border-purple-200' },
};

interface KnownErrorsKedbTabProps {
  initialItems?: KnownErrorRecord[];
}

export function KnownErrorsKedbTab({ initialItems }: KnownErrorsKedbTabProps) {
  const [items, setItems] = useState<KnownErrorRecord[]>(initialItems || []);
  const [isLoading, setIsLoading] = useState(!initialItems);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('Todas');

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [formState, setFormState] = useState<KnownErrorFormState>(EMPTY_FORM);
  const [isSaving, setIsSaving] = useState(false);
  const [incrementingId, setIncrementingId] = useState<string | null>(null);

  const loadKnownErrors = async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const result = await listKnownErrorsServerFn({
        data: { authToken: getAdminAuthToken() || undefined },
      });
      if (!result?.success) {
        setLoadError(result?.error || 'Não foi possível carregar a Base KEDB.');
      } else {
        setItems(result.items || []);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao carregar Base KEDB.';
      setLoadError(msg);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (initialItems) return;
    void loadKnownErrors();
  }, [initialItems]);

  const filteredItems = useMemo(
    () => filterKnownErrors(items, searchQuery, selectedCategory),
    [items, searchQuery, selectedCategory]
  );

  const openCreateModal = () => {
    setFormState(EMPTY_FORM);
    setIsModalOpen(true);
  };

  const openEditModal = (item: KnownErrorRecord) => {
    setFormState({
      id: item.id,
      title: item.title,
      category: item.category,
      severity: item.severity,
      status: item.status,
      symptoms: item.symptoms,
      workaround: item.workaround,
      root_cause: item.root_cause,
      permanent_fix: item.permanent_fix,
      affectedFilesText: Array.isArray(item.affected_files) ? item.affected_files.join(', ') : '',
      tagsText: Array.isArray(item.tags) ? item.tags.join(', ') : '',
    });
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formState.title.trim() || !formState.symptoms.trim()) {
      toast.error('Preencha pelo menos o título e os sintomas.');
      return;
    }

    setIsSaving(true);
    try {
      const affected_files = formState.affectedFilesText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const tags = formState.tagsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await upsertKnownErrorServerFn({
        data: {
          authToken: getAdminAuthToken() || undefined,
          payload: {
            id: formState.id,
            title: formState.title,
            category: formState.category,
            severity: formState.severity,
            status: formState.status,
            symptoms: formState.symptoms,
            workaround: formState.workaround,
            root_cause: formState.root_cause,
            permanent_fix: formState.permanent_fix,
            affected_files,
            tags,
          },
        },
      });

      if (!res?.success || !res.item) {
        toast.error(res?.error || 'Falha ao salvar erro conhecido.');
        return;
      }

      setItems((prev) => {
        const exists = prev.some((it) => it.id === res.item!.id);
        if (exists) {
          return prev.map((it) => (it.id === res.item!.id ? res.item! : it));
        }
        return [res.item!, ...prev];
      });

      toast.success(formState.id ? `Registro ${res.item.code} atualizado.` : `Registro ${res.item.code} criado.`);
      setIsModalOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao salvar registro KEDB.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleIncrementRecurrence = async (item: KnownErrorRecord) => {
    setIncrementingId(item.id);
    try {
      const res = await incrementKnownErrorRecurrenceServerFn({
        data: {
          authToken: getAdminAuthToken() || undefined,
          id: item.id,
        },
      });
      if (!res?.success || !res.item) {
        toast.error(res?.error || 'Não foi possível registrar nova ocorrência.');
        return;
      }
      setItems((prev) => prev.map((it) => (it.id === res.item!.id ? res.item! : it)));
      toast.success(`${res.item.code} agora tem ${res.item.recurrence_count} ocorrências.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao incrementar ocorrência.');
    } finally {
      setIncrementingId(null);
    }
  };

  const handleCopySolution = async (item: KnownErrorRecord) => {
    const formatted = formatKnownErrorClipboardText(item);
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(formatted);
        toast.success(`Solução de ${item.code} copiada para a área de transferência.`);
      } else {
        toast.info(formatted);
      }
    } catch {
      toast.error('Não foi possível copiar automaticamente.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-amber-600 shrink-0" />
              Base KEDB — Erros Conhecidos (ITIL)
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Histórico de causa raiz, contorno imediato para suporte e correção definitiva do SaaS.
            </p>
          </div>

          <button
            type="button"
            onClick={openCreateModal}
            className="min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 text-white hover:bg-slate-800 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            Registrar Bug
          </button>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar por código (KE-001), sintoma, causa raiz, arquivo ou tag..."
            className="w-full min-h-[44px] pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-400 focus:bg-white transition"
          />
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
          {['Todas', ...KEDB_CATEGORIES].map((cat) => {
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap border transition cursor-pointer ${
                  active
                    ? 'bg-[#FFE600] text-slate-950 border-amber-300 shadow-xs'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>
      </div>

      {isLoading ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" />
          Carregando base de conhecimento...
        </div>
      ) : loadError ? (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 text-xs sm:text-sm text-rose-800 space-y-2">
          <div className="font-bold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            Erro ao carregar Base KEDB
          </div>
          <p>{loadError}</p>
          <button
            type="button"
            onClick={() => void loadKnownErrors()}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-rose-600 text-white font-bold text-xs cursor-pointer"
          >
            Tentar Novamente
          </button>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
          Nenhum erro conhecido encontrado para o filtro atual.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredItems.map((item) => {
            const sev = SEVERITY_BADGE_MAP[item.severity] || SEVERITY_BADGE_MAP.media;
            const st = STATUS_BADGE_MAP[item.status] || STATUS_BADGE_MAP.resolvido;

            return (
              <article
                key={item.id}
                className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-sm space-y-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-1 rounded-lg bg-slate-900 text-[#FFE600] text-xs font-extrabold tracking-wide">
                    {item.code}
                  </span>
                  <span className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold ${sev.className}`}>
                    {sev.label}
                  </span>
                  <span className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold ${st.className}`}>
                    {st.label}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-bold">
                    {item.category}
                  </span>
                  <span className="ml-auto px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-extrabold">
                    {item.recurrence_count}x
                  </span>
                </div>

                <h3 className="text-sm sm:text-base font-extrabold text-slate-900 leading-snug">
                  {item.title}
                </h3>

                <div className="space-y-1">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Sintoma
                  </div>
                  <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">{item.symptoms}</p>
                </div>

                {item.workaround && (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 space-y-1">
                    <div className="text-[11px] font-extrabold uppercase tracking-wider text-amber-900 flex items-center gap-1.5">
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                      Contorno Imediato (Suporte)
                    </div>
                    <p className="text-xs sm:text-sm text-amber-950 leading-relaxed">{item.workaround}</p>
                  </div>
                )}

                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
                  <div>
                    <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      Causa Raiz & Correção Definitiva
                    </div>
                    {item.root_cause && (
                      <p className="text-xs sm:text-sm text-slate-700 mt-1 leading-relaxed">
                        <strong className="text-slate-900">Causa:</strong> {item.root_cause}
                      </p>
                    )}
                    {item.permanent_fix && (
                      <p className="text-xs sm:text-sm text-slate-700 mt-1 leading-relaxed">
                        <strong className="text-slate-900">Correção:</strong> {item.permanent_fix}
                      </p>
                    )}
                  </div>

                  {Array.isArray(item.affected_files) && item.affected_files.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {item.affected_files.map((file) => (
                        <span
                          key={file}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[11px] font-mono text-slate-700 break-all"
                        >
                          <FileCode2 className="w-3 h-3 text-slate-400 shrink-0" />
                          {file}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleCopySolution(item)}
                    className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
                  >
                    <ClipboardCopy className="w-4 h-4" />
                    Copiar Solução
                  </button>
                  <button
                    type="button"
                    disabled={incrementingId === item.id}
                    onClick={() => void handleIncrementRecurrence(item)}
                    className="min-h-[44px] px-3 py-2 rounded-xl border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                  >
                    {incrementingId === item.id ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <TrendingUp className="w-4 h-4" />
                    )}
                    +1 Ocorrência
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditModal(item)}
                    className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
                  >
                    <Edit3 className="w-4 h-4" />
                    Editar
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {isModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="kedb-modal-title"
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="bg-white w-full sm:max-w-xl max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-slate-200 shadow-2xl p-4 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 id="kedb-modal-title" className="text-base sm:text-lg font-extrabold text-slate-900">
                {formState.id ? 'Editar Erro Conhecido' : 'Registrar Novo Bug (KEDB)'}
              </h3>
              <button
                type="button"
                aria-label="Fechar modal"
                onClick={() => setIsModalOpen(false)}
                className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSave(e)} className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Título *</label>
                <input
                  type="text"
                  required
                  value={formState.title}
                  onChange={(e) => setFormState((s) => ({ ...s, title: e.target.value }))}
                  placeholder="Ex.: Bloqueio de preço ML em links longos"
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Categoria</label>
                  <select
                    value={formState.category}
                    onChange={(e) => setFormState((s) => ({ ...s, category: e.target.value }))}
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white"
                  >
                    {KEDB_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Severidade</label>
                  <select
                    value={formState.severity}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, severity: e.target.value as KnownErrorSeverity }))
                    }
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white"
                  >
                    {KEDB_SEVERITIES.map((sev) => (
                      <option key={sev} value={sev}>
                        {SEVERITY_BADGE_MAP[sev].label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Status</label>
                  <select
                    value={formState.status}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, status: e.target.value as KnownErrorStatus }))
                    }
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white"
                  >
                    {KEDB_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {STATUS_BADGE_MAP[st].label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Sintomas *</label>
                <textarea
                  required
                  rows={2}
                  value={formState.symptoms}
                  onChange={(e) => setFormState((s) => ({ ...s, symptoms: e.target.value }))}
                  placeholder="O que o usuário ou suporte observa na prática..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Contorno Imediato (Suporte)
                </label>
                <textarea
                  rows={2}
                  value={formState.workaround}
                  onChange={(e) => setFormState((s) => ({ ...s, workaround: e.target.value }))}
                  placeholder="Instrução rápida para destravar o lojista enquanto não há deploy..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Causa Raiz</label>
                <textarea
                  rows={2}
                  value={formState.root_cause}
                  onChange={(e) => setFormState((s) => ({ ...s, root_cause: e.target.value }))}
                  placeholder="Por que o bug acontece tecnicamente..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Correção Definitiva</label>
                <textarea
                  rows={2}
                  value={formState.permanent_fix}
                  onChange={(e) => setFormState((s) => ({ ...s, permanent_fix: e.target.value }))}
                  placeholder="O que foi alterado para resolver permanentemente..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Arquivos Afetados (separados por vírgula)
                </label>
                <input
                  type="text"
                  value={formState.affectedFilesText}
                  onChange={(e) => setFormState((s) => ({ ...s, affectedFilesText: e.target.value }))}
                  placeholder="src/routes/admin.tsx, src/services/productMetadataServerFn.ts"
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Tags (separadas por vírgula)
                </label>
                <input
                  type="text"
                  value={formState.tagsText}
                  onChange={(e) => setFormState((s) => ({ ...s, tagsText: e.target.value }))}
                  placeholder="rls, mercadolivre, super_admin"
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 text-slate-700 text-sm font-bold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="min-h-[44px] px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                  {formState.id ? 'Salvar Alterações' : 'Cadastrar na Base KEDB'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
