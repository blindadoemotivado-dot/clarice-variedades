import React, { useState, useEffect, type FormEvent } from 'react';
import {
  Palette,
  Upload,
  Loader2,
  Globe,
  Sparkles,
  CheckCircle2,
  Lock,
  Link as LinkIcon,
  Eye,
  EyeOff,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import type { LojaAfiliado } from '@/types/tenant';
import type { PlanPermissions } from '@/config/planPermissions';
import { uploadStoreImage } from '@/services/storageService';
import { updateStoreBranding } from '@/services/tenantService';
import { resolveMlAffiliateLinkServerFn } from '@/services/mlAffiliateServerFn';
import { extractMlAffiliateParams } from '@/utils/affiliateLinkNormalizer';
import { PlanGate } from './PlanGate';

export interface LojistaStoreSettingsProps {
  store: LojaAfiliado;
  permissions: PlanPermissions;
  onSaved?: (updatedStore: Partial<LojaAfiliado>) => void;
  onUpgrade?: () => void;
  className?: string;
}

export function LojistaStoreSettings({
  store,
  permissions,
  onSaved,
  onUpgrade,
  className,
}: LojistaStoreSettingsProps) {
  const [storeBrandName, setStoreBrandName] = useState(store.nomeLoja || '');
  const [storeBrandSubtitle, setStoreBrandSubtitle] = useState(store.subtitulo || '');
  const [storeBrandPrimaryColor, setStoreBrandPrimaryColor] = useState(store.corPrimaria || '#0F172A');
  const [storeBrandAccentColor, setStoreBrandAccentColor] = useState(store.corDestaque || '#FFE600');
  const [storeBrandLogoUrl, setStoreBrandLogoUrl] = useState(store.logoUrl || '');
  const [storeBrandMascoteUrl, setStoreBrandMascoteUrl] = useState(store.heroMascoteUrl || '');
  const [storeBrandMobileBannerUrl, setStoreBrandMobileBannerUrl] = useState(() => {
    if (typeof window === 'undefined' || !store?.slug) return '';
    try {
      return localStorage.getItem(`clarice:banner_mobile:${store.slug}`) || '';
    } catch {
      return '';
    }
  });
  const [storeBrandWhatsappVip, setStoreBrandWhatsappVip] = useState(store.whatsappVipUrl || '');
  const [storeBrandInstagram, setStoreBrandInstagram] = useState(store.instagramUrl || '');
  const [storeBrandDomain, setStoreBrandDomain] = useState(store.dominioCustomizado || '');
  const [storeMlAffiliateTag, setStoreMlAffiliateTag] = useState(store.mlAffiliateTag || store.shopeeSecret || '');
  const [storeMlMattTool, setStoreMlMattTool] = useState(store.mlMattTool || '');
  const [storeShopeeAffiliateId, setStoreShopeeAffiliateId] = useState(store.shopeeAffiliateId || store.shopeeAppId || '');
  const [storeShopeeAppId, setStoreShopeeAppId] = useState(store.shopeeAppId || '');
  const [storeShopeeSecret, setStoreShopeeSecret] = useState(
    store.shopeeSecret && !store.shopeeSecret.includes('|') ? store.shopeeSecret : ''
  );
  const [showShopeeSecret, setShowShopeeSecret] = useState(false);
  const [extractUrlInput, setExtractUrlInput] = useState('');
  const [isExtractingMl, setIsExtractingMl] = useState(false);

  // Sincroniza estado visual quando a loja for carregada ou atualizada
  useEffect(() => {
    if (store) {
      setStoreBrandName(store.nomeLoja || '');
      setStoreBrandSubtitle(store.subtitulo || '');
      setStoreBrandPrimaryColor(store.corPrimaria || '#0F172A');
      setStoreBrandAccentColor(store.corDestaque || '#FFE600');
      setStoreBrandLogoUrl(store.logoUrl || '');
      setStoreBrandMascoteUrl(store.heroMascoteUrl || '');
      try {
        setStoreBrandMobileBannerUrl(
          (typeof window !== 'undefined' && store.slug && localStorage.getItem(`clarice:banner_mobile:${store.slug}`)) || ''
        );
      } catch {
        setStoreBrandMobileBannerUrl('');
      }
      setStoreBrandWhatsappVip(store.whatsappVipUrl || '');
      setStoreBrandInstagram(store.instagramUrl || '');
      setStoreBrandDomain(store.dominioCustomizado || '');
      setStoreMlAffiliateTag(store.mlAffiliateTag || store.shopeeSecret || '');
      setStoreMlMattTool(store.mlMattTool || '');
      setStoreShopeeAffiliateId(store.shopeeAffiliateId || store.shopeeAppId || '');
      setStoreShopeeAppId(store.shopeeAppId || '');
      setStoreShopeeSecret(
        store.shopeeSecret && !store.shopeeSecret.includes('|') ? store.shopeeSecret : ''
      );
    }
  }, [store.id, store.slug]);

  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [uploadingMascote, setUploadingMascote] = useState(false);
  const [uploadingMobileBanner, setUploadingMobileBanner] = useState(false);
  const [isSavingBrand, setIsSavingBrand] = useState(false);

  // Upload do Logo da Loja
  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingLogo(true);
    try {
      toast.info('Otimizando e enviando logotipo...');
      const url = await uploadStoreImage(file, 'logos', store.slug);
      setStoreBrandLogoUrl(url);
      await updateStoreBranding(store.slug, { logoUrl: url });
      if (onSaved) onSaved({ logoUrl: url });
      toast.success('Logotipo enviado e salvo com sucesso!');
    } catch (err: any) {
      console.error('[LojistaStoreSettings] Falha no upload do logo:', err);
      toast.error(`Erro ao subir logotipo: ${err?.message || 'Tente novamente'}`);
    } finally {
      setUploadingLogo(false);
      e.target.value = '';
    }
  };

  // Upload do Banner Hero / Imagem Destaque (Desktop)
  const handleMascoteUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingMascote(true);
    try {
      toast.info('Otimizando e enviando imagem do Banner Hero (Desktop)...');
      const url = await uploadStoreImage(file, 'banners', store.slug);
      setStoreBrandMascoteUrl(url);
      toast.success('Banner Hero (Desktop) enviado com sucesso!');
    } catch (err: any) {
      console.error('[LojistaStoreSettings] Falha no upload do banner hero:', err);
      toast.error(`Erro ao subir imagem: ${err?.message || 'Tente novamente'}`);
    } finally {
      setUploadingMascote(false);
      e.target.value = '';
    }
  };

  // Upload do Banner Hero (Mobile)
  const handleMobileBannerUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingMobileBanner(true);
    try {
      toast.info('Otimizando e enviando imagem do Banner Hero (Mobile)...');
      const url = await uploadStoreImage(file, 'banners', `${store.slug}-mobile`);
      setStoreBrandMobileBannerUrl(url);
      toast.success('Banner Hero (Mobile) enviado com sucesso!');
    } catch (err: any) {
      console.error('[LojistaStoreSettings] Falha no upload do banner mobile:', err);
      toast.error(`Erro ao subir banner mobile: ${err?.message || 'Tente novamente'}`);
    } finally {
      setUploadingMobileBanner(false);
      e.target.value = '';
    }
  };

  // Salvar Personalização
  const handleSaveStoreBrand = async (e: FormEvent) => {
    e.preventDefault();
    if (!store?.slug) return;

    setIsSavingBrand(true);
    try {
      const updates: Partial<LojaAfiliado> = {
        nomeLoja: storeBrandName.trim(),
        subtitulo: storeBrandSubtitle.trim(),
        corPrimaria: storeBrandPrimaryColor,
        corDestaque: storeBrandAccentColor,
        logoUrl: storeBrandLogoUrl.trim(),
        heroMascoteUrl: storeBrandMascoteUrl.trim(),
        whatsappVipUrl: storeBrandWhatsappVip.trim(),
        instagramUrl: storeBrandInstagram.trim(),
        dominioCustomizado: permissions.customDomain ? storeBrandDomain.trim() : undefined,
        mlAffiliateTag: storeMlAffiliateTag.trim(),
        mlMattTool: storeMlMattTool.trim(),
        shopeeAffiliateId: storeShopeeAffiliateId.trim(),
        shopeeAppId: storeShopeeAppId.trim() || storeShopeeAffiliateId.trim(),
        shopeeSecret: storeShopeeSecret.trim() || undefined,
      };

      if (typeof window !== 'undefined' && store.slug) {
        try {
          if (storeBrandMobileBannerUrl.trim()) {
            localStorage.setItem(`clarice:banner_mobile:${store.slug}`, storeBrandMobileBannerUrl.trim());
          } else {
            localStorage.removeItem(`clarice:banner_mobile:${store.slug}`);
          }
        } catch {
          // ignore
        }
      }

      const ok = await updateStoreBranding(store.slug, updates);
      if (ok) {
        toast.success('Identidade visual da sua vitrine atualizada com sucesso!');
        onSaved?.(updates);
      } else {
        toast.error('Não foi possível salvar as alterações no momento. Tente novamente.');
      }
    } catch (err: any) {
      toast.error(`Erro ao salvar: ${err?.message || 'Falha inesperada'}`);
    } finally {
      setIsSavingBrand(false);
    }
  };

  // Extração automática de matt_word e matt_tool a partir de 1 link
  const handleExtractMlCode = async (rawUrl?: string) => {
    const urlToTest = (rawUrl || extractUrlInput).trim();
    if (!urlToTest) {
      toast.error('Cole um link de afiliado do Mercado Livre para extrair.');
      return;
    }

    const direct = extractMlAffiliateParams(urlToTest);
    if (direct.matt_word) {
      setStoreMlAffiliateTag(direct.matt_word);
      if (direct.matt_tool) setStoreMlMattTool(direct.matt_tool);
      setExtractUrlInput('');
      toast.success(
        direct.matt_tool
          ? `ML Extraído com Sucesso! Tag: ${direct.matt_word} • Tool: ${direct.matt_tool}`
          : `Tag ML Extraída com Sucesso: ${direct.matt_word}`
      );
      return;
    }

    setIsExtractingMl(true);
    try {
      const res = await resolveMlAffiliateLinkServerFn({ data: { url: urlToTest } });
      if (res.success && res.mattWord && res.mattTool) {
        setStoreMlAffiliateTag(res.mattWord);
        setStoreMlMattTool(res.mattTool);
        setExtractUrlInput('');
        toast.success(`ML Extraído com Sucesso! Tag: ${res.mattWord} • Tool: ${res.mattTool}`);
      } else {
        toast.error(res.error || 'Falha ao extrair códigos do link.');
      }
    } catch (err: any) {
      toast.error(err?.message || 'Erro ao conectar ao servidor para extrair o link.');
    } finally {
      setIsExtractingMl(false);
    }
  };

  return (
    <div className={cn('rounded-3xl border border-slate-800 bg-[#0F172A] p-4 sm:p-6 shadow-xl max-w-3xl space-y-6 overflow-x-hidden w-full max-w-full', className)}>
      <div className="border-b border-slate-800 pb-4">
        <h2 className="font-black text-white text-base sm:text-lg flex items-center gap-2">
          <Palette className="h-5 w-5 text-[#FFE600]" />
          Personalização da Minha Vitrine
        </h2>
        <p className="text-xs text-slate-400 mt-1">
          Configure as cores, logotipo, banner destaque e canais de atendimento exclusivos da sua loja.
        </p>
      </div>

      <form onSubmit={handleSaveStoreBrand} className="space-y-4">
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Nome da Loja
            </label>
            <input
              type="text"
              required
              value={storeBrandName}
              onChange={(e) => setStoreBrandName(e.target.value)}
              className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs text-white outline-none focus:ring-2 focus:ring-[#FFE600]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Slug Exclusivo da URL
            </label>
            <input
              type="text"
              disabled
              value={store.slug}
              className="w-full rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 text-xs text-slate-500 cursor-not-allowed"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-300 mb-1">
            Subtítulo / Chamada da Loja
          </label>
          <input
            type="text"
            value={storeBrandSubtitle}
            onChange={(e) => setStoreBrandSubtitle(e.target.value)}
            placeholder="Ex: Ofertas garimpadas todos os dias com desconto real"
            className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs text-white outline-none focus:ring-2 focus:ring-[#FFE600]"
          />
        </div>

        {/* Cores */}
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Cor Primária (Fundo/Header)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={storeBrandPrimaryColor}
                onChange={(e) => setStoreBrandPrimaryColor(e.target.value)}
                className="h-9 w-9 rounded-lg border border-slate-800 bg-transparent cursor-pointer"
              />
              <input
                type="text"
                value={storeBrandPrimaryColor}
                onChange={(e) => setStoreBrandPrimaryColor(e.target.value)}
                className="flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-white font-mono"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Cor de Destaque (Botões/Selos)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={storeBrandAccentColor}
                onChange={(e) => setStoreBrandAccentColor(e.target.value)}
                className="h-9 w-9 rounded-lg border border-slate-800 bg-transparent cursor-pointer"
              />
              <input
                type="text"
                value={storeBrandAccentColor}
                onChange={(e) => setStoreBrandAccentColor(e.target.value)}
                className="flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-white font-mono"
              />
            </div>
          </div>
        </div>

        {/* Logo & Banner Hero */}
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-semibold text-slate-300">
                Logo da Loja (Ícone)
              </label>
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-[#FFE600] rounded-lg text-[11px] font-bold cursor-pointer border border-slate-700 transition">
                {uploadingLogo ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5" />
                )}
                <span>{uploadingLogo ? 'Enviando...' : '📤 Subir Logo'}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/jpg"
                  className="hidden"
                  disabled={uploadingLogo}
                  onChange={handleLogoUpload}
                />
              </label>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="url"
                value={storeBrandLogoUrl}
                onChange={(e) => setStoreBrandLogoUrl(e.target.value)}
                placeholder="https://... ou suba seu logo ao lado"
                className="flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs text-white outline-none focus:ring-2 focus:ring-[#FFE600]"
              />
              {storeBrandLogoUrl && (
                <div className="h-10 w-10 shrink-0 rounded-full overflow-hidden border border-slate-700 bg-slate-900 flex items-center justify-center p-0.5">
                  <img
                    src={storeBrandLogoUrl}
                    alt="Logo"
                    className="h-full w-full object-cover rounded-full"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                </div>
              )}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <div>
                <label className="block text-xs font-semibold text-slate-300">
                  Banner Hero (Desktop)
                </label>
                <p className="text-[10px] text-slate-400">
                  Exibido no topo da vitrine em telas grandes (1200×628).
                </p>
              </div>
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-[#FFE600] rounded-xl text-[11px] font-bold cursor-pointer border border-slate-700 transition shrink-0">
                {uploadingMascote ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5" />
                )}
                <span>{uploadingMascote ? 'Enviando...' : '📤 Subir Desktop'}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/jpg"
                  className="hidden"
                  disabled={uploadingMascote}
                  onChange={handleMascoteUpload}
                />
              </label>
            </div>
            <input
              type="url"
              value={storeBrandMascoteUrl}
              onChange={(e) => setStoreBrandMascoteUrl(e.target.value)}
              placeholder="https://... ou clique em 'Subir Desktop'"
              className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs text-white outline-none focus:ring-2 focus:ring-[#FFE600]"
            />
            {storeBrandMascoteUrl && (
              <div className="mt-2.5 rounded-2xl border border-slate-800 bg-slate-950/80 p-2.5">
                <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1.5 px-1">
                  <span className="font-semibold text-slate-300">Prévia Banner Desktop:</span>
                  <button
                    type="button"
                    onClick={() => setStoreBrandMascoteUrl('')}
                    className="text-red-400 hover:text-red-300 underline text-[10px]"
                  >
                    Remover
                  </button>
                </div>
                <div className="h-32 sm:h-40 w-full rounded-xl overflow-hidden bg-slate-900 flex items-center justify-center border border-slate-800/80 p-1">
                  <img
                    src={storeBrandMascoteUrl}
                    alt="Prévia do Banner Hero Desktop"
                    className="h-full w-full object-contain"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Banner Hero (Mobile) */}
        <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <label className="block text-xs font-semibold text-slate-300">
                Banner Hero (Mobile) — Opcional
              </label>
              <p className="text-[10px] text-slate-400">
                Se não informado, o Banner Desktop será exibido de forma responsiva no celular.
              </p>
            </div>
            <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-[#FFE600] rounded-xl text-[11px] font-bold cursor-pointer border border-slate-700 transition shrink-0">
              {uploadingMobileBanner ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              <span>{uploadingMobileBanner ? 'Enviando...' : '📱 Subir Mobile'}</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/jpg"
                className="hidden"
                disabled={uploadingMobileBanner}
                onChange={handleMobileBannerUpload}
              />
            </label>
          </div>
          <input
            type="url"
            value={storeBrandMobileBannerUrl}
            onChange={(e) => setStoreBrandMobileBannerUrl(e.target.value)}
            placeholder="https://... (opcional para celular)"
            className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs text-white outline-none focus:ring-2 focus:ring-[#FFE600]"
          />
          {(storeBrandMobileBannerUrl || storeBrandMascoteUrl) && (
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-2.5">
              <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1.5 px-1">
                <span className="font-semibold text-slate-300">
                  Prévia Mobile ({storeBrandMobileBannerUrl ? 'Personalizado' : 'Usando Desktop'}):
                </span>
                {storeBrandMobileBannerUrl && (
                  <button
                    type="button"
                    onClick={() => setStoreBrandMobileBannerUrl('')}
                    className="text-red-400 hover:text-red-300 underline text-[10px]"
                  >
                    Limpar Mobile
                  </button>
                )}
              </div>
              <div className="mx-auto max-w-[260px] h-28 rounded-xl overflow-hidden bg-slate-950 flex items-center justify-center border border-slate-800 p-1">
                <img
                  src={storeBrandMobileBannerUrl || storeBrandMascoteUrl}
                  alt="Prévia do Banner Hero Mobile"
                  className="h-full w-full object-contain"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Prévia ao Compartilhar no WhatsApp & Redes Sociais */}
        <div className="rounded-2xl border border-slate-800 bg-[#0B1220] p-4 sm:p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-lg">💬</span>
              <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                Prévia ao Compartilhar no WhatsApp
              </h3>
            </div>
            <span className="self-start sm:self-auto text-[10px] text-emerald-400 font-semibold bg-emerald-950/60 border border-emerald-800/60 px-2.5 py-0.5 rounded-full">
              White-Label Ativo
            </span>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            É exatamente assim que seus contatos verão o card da sua loja ao receberem o link no WhatsApp, Instagram ou Facebook:
          </p>

          {/* WhatsApp Bubble Preview */}
          <div className="max-w-md rounded-2xl overflow-hidden border border-slate-700/80 bg-[#1F2C34] shadow-xl">
            {/* Imagem de Prévia */}
            <div className="relative aspect-[1.91/1] w-full bg-slate-900 overflow-hidden flex items-center justify-center">
              <img
                src={
                  storeBrandMascoteUrl ||
                  storeBrandLogoUrl ||
                  `https://clariceachadinhos.vercel.app/api/og?loja=${encodeURIComponent(store.slug)}`
                }
                alt="Prévia de Compartilhamento"
                className="w-full h-full object-cover"
                onError={(e) => {
                  e.currentTarget.src = `https://clariceachadinhos.vercel.app/api/og?loja=${encodeURIComponent(store.slug)}`;
                }}
              />
              <div className="absolute bottom-2 right-2 bg-black/75 backdrop-blur-xs text-white text-[10px] font-mono px-2 py-0.5 rounded-md">
                1200 x 630
              </div>
            </div>

            {/* Metadados WhatsApp */}
            <div className="p-3.5 bg-[#1F2C34] space-y-1">
              <p className="text-[10px] uppercase font-bold text-[#8696A0] tracking-wider truncate">
                clariceachadinhos.vercel.app
              </p>
              <h4 className="text-xs font-bold text-[#E9EDEF] leading-snug line-clamp-1">
                {storeBrandName.trim() || store.nomeLoja} — Achadinhos e Ofertas Selecionadas
              </h4>
              <p className="text-[11px] text-[#8696A0] leading-snug line-clamp-2">
                Confira as melhores ofertas selecionadas por {storeBrandName.trim() || store.nomeLoja} no Mercado Livre e Shopee com compra garantida.
              </p>
            </div>
          </div>
        </div>

        {/* Canais */}
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Link do Grupo VIP WhatsApp
            </label>
            <input
              type="url"
              value={storeBrandWhatsappVip}
              onChange={(e) => setStoreBrandWhatsappVip(e.target.value)}
              placeholder="https://chat.whatsapp.com/..."
              className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs text-white outline-none focus:ring-2 focus:ring-[#FFE600]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Link do Instagram
            </label>
            <input
              type="url"
              value={storeBrandInstagram}
              onChange={(e) => setStoreBrandInstagram(e.target.value)}
              placeholder="https://instagram.com/..."
              className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs text-white outline-none focus:ring-2 focus:ring-[#FFE600]"
            />
          </div>
        </div>

        {/* Domínio Customizado (CNAME) — Travado pelo PlanGate */}
        <div>
          <PlanGate
            allowed={permissions.customDomain}
            requiredPlan="Advanced"
            featureName="Domínio Próprio Customizado (CNAME)"
            onUpgrade={onUpgrade}
          >
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Domínio Customizado Próprio
              </label>
              <input
                type="text"
                value={storeBrandDomain}
                onChange={(e) => setStoreBrandDomain(e.target.value)}
                placeholder="Ex: achadinhos.meudominio.com.br"
                className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs text-white outline-none focus:ring-2 focus:ring-[#FFE600]"
              />
              <p className="mt-1 text-[11px] text-slate-400">
                Permite apontar um CNAME próprio (ex: ofertas.seusite.com.br) diretamente para sua vitrine.
              </p>
            </div>
          </PlanGate>
        </div>

        {/* ========================================================================= */}
        {/* CARD DESTACADO: CREDENCIAIS PERMANENTES DE AFILIADO                      */}
        {/* ========================================================================= */}
        <div className="rounded-2xl border-2 border-emerald-500/30 bg-emerald-950/15 p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-400">
                <LinkIcon className="h-4 w-4" />
              </div>
              <div>
                <h3 className="font-bold text-white text-xs sm:text-sm flex items-center gap-2">
                  🔗 Credenciais Permanentes de Afiliado (Comissões Automáticas)
                </h3>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  Configure uma única vez. Seus links de produtos colarão ou injetarão suas tags automaticamente.
                </p>
              </div>
            </div>
            {storeMlAffiliateTag && storeMlMattTool && (
              <span className="shrink-0 inline-flex items-center gap-1 rounded-full bg-emerald-500/20 border border-emerald-500/40 px-2.5 py-1 text-[11px] font-black text-emerald-400">
                ✅ ML Completo (Tag + Tool)
              </span>
            )}
          </div>

          {/* Extrator Automático de 1 Link ML */}
          <div className="rounded-xl border border-dashed border-amber-500/40 bg-amber-500/5 p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <label className="block text-xs font-bold text-amber-300">
                Colar 1 link de afiliado do Mercado Livre para preencher sua tag automaticamente
              </label>
              {storeMlAffiliateTag && storeMlMattTool ? (
                <span className="text-[10px] font-bold text-emerald-400">
                  Tag: {storeMlAffiliateTag} • Tool: {storeMlMattTool}
                </span>
              ) : (
                <span className="text-[10px] text-amber-300/80">
                  Tag + Tool Obrigatórios
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-300">
              Cole qualquer link gerado pela opção &quot;Compartilhar e Ganhar&quot; do app do Mercado Livre. O sistema extrai sua Tag e Tool instantaneamente.
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="url"
                name="ml_extract_url"
                autoComplete="off"
                value={extractUrlInput}
                onChange={(e) => setExtractUrlInput(e.target.value)}
                onPaste={(e) => {
                  const text = e.clipboardData.getData('text');
                  if (text && (text.includes('mercadolivre') || text.includes('meli.la'))) {
                    setTimeout(() => handleExtractMlCode(text), 100);
                  }
                }}
                placeholder="Ex: https://mercadolivre.com/sec/... ou meli.la/..."
                className="flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 min-h-[40px] text-xs text-white placeholder-slate-500 outline-none focus:ring-2 focus:ring-[#FFE600]"
              />
              <button
                type="button"
                onClick={() => handleExtractMlCode()}
                disabled={isExtractingMl || !extractUrlInput.trim()}
                className="rounded-xl bg-[#FFE600] px-4 py-2.5 min-h-[40px] text-xs font-black text-slate-950 hover:bg-yellow-400 disabled:opacity-50 shrink-0 transition active:scale-95 flex items-center justify-center gap-1.5"
              >
                {isExtractingMl ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Extraindo...</span>
                  </>
                ) : (
                  <span>Extrair Códigos</span>
                )}
              </button>
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Tag Social ML (matt_word)
              </label>
              <input
                type="text"
                name="store_ml_affiliate_tag"
                autoComplete="off"
                data-lpignore="true"
                value={storeMlAffiliateTag}
                onChange={(e) => setStoreMlAffiliateTag(e.target.value)}
                placeholder="Ex: tatianemirianbernardoconcei"
                className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-white outline-none focus:ring-2 focus:ring-[#FFE600]"
              />
              <p className="mt-1 text-[10px] text-slate-400">
                Injeta <code className="text-[#FFE600]">matt_word</code>
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Tool ML (matt_tool)
              </label>
              <input
                type="text"
                name="store_ml_matt_tool"
                autoComplete="off"
                data-lpignore="true"
                value={storeMlMattTool}
                onChange={(e) => setStoreMlMattTool(e.target.value)}
                placeholder="Ex: 51555285"
                className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-white outline-none focus:ring-2 focus:ring-[#FFE600]"
              />
              <p className="mt-1 text-[10px] text-slate-400">
                Injeta <code className="text-[#FFE600]">matt_tool</code>
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                ID de Afiliado Shopee
              </label>
              <input
                type="text"
                name="store_shopee_affiliate_id"
                autoComplete="off"
                data-lpignore="true"
                value={storeShopeeAffiliateId}
                onChange={(e) => setStoreShopeeAffiliateId(e.target.value)}
                placeholder="Ex: 18318420060"
                className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-white outline-none focus:ring-2 focus:ring-[#FFE600]"
              />
              <p className="mt-1 text-[10px] text-slate-400">
                Injeta <code className="text-[#FFE600]">af_siteid</code>
              </p>
            </div>
          </div>

          {/* Shopee Open API Opcional */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 space-y-2.5">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#FFE600]" />
              <h4 className="text-xs font-bold text-white">
                Shopee Affiliate Open API (GraphQL)
              </h4>
            </div>
            <p className="text-[11px] text-slate-400">
              Opcional: preencha para puxar preços da Shopee 100% no automático apenas com o link.
            </p>
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  App ID Shopee Open API
                </label>
                <input
                  type="text"
                  name="store_shopee_open_app_id"
                  autoComplete="off"
                  data-lpignore="true"
                  value={storeShopeeAppId}
                  onChange={(e) => setStoreShopeeAppId(e.target.value)}
                  placeholder="Ex: 18364201389"
                  className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-white outline-none focus:ring-2 focus:ring-[#FFE600]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  Secret Shopee Open API
                </label>
                <div className="relative">
                  <input
                    type={showShopeeSecret ? 'text' : 'password'}
                    name="store_shopee_open_secret"
                    autoComplete="new-password"
                    data-lpignore="true"
                    value={storeShopeeSecret}
                    onChange={(e) => setStoreShopeeSecret(e.target.value)}
                    placeholder="••••••••••••••••••••••••••••••••"
                    className="w-full rounded-xl border border-slate-800 bg-slate-950 pl-3 pr-9 py-2 text-xs text-white outline-none focus:ring-2 focus:ring-[#FFE600]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowShopeeSecret(!showShopeeSecret)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                    title={showShopeeSecret ? 'Ocultar secret' : 'Ver secret'}
                  >
                    {showShopeeSecret ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <button
          type="submit"
          disabled={isSavingBrand}
          className="w-full rounded-2xl bg-[#FFE600] py-3 text-xs sm:text-sm font-black text-slate-950 shadow-lg shadow-yellow-500/20 hover:bg-yellow-400 active:scale-[0.98] transition disabled:opacity-50"
        >
          {isSavingBrand ? 'Salvando...' : 'Salvar Alterações da Minha Loja'}
        </button>
      </form>
    </div>
  );
}
