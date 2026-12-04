#!/usr/bin/env node
/**
 * Clarice Achadinhos — Auditoria Automática da Plataforma (100% local, zero IA/tokens)
 *
 * Verifica:
 *  a) Disponibilidade Web (Vercel): /, /?loja=clarice, /admin, /criar-loja
 *  b) Banco de Dados (Supabase): lojas_afiliados + produtos_clarice (paginado)
 *  c) Saúde das Automações: log de 2h + tarefa \ClariceAchadinhos-Publicar2h
 *  d) Modo --full: npx tsc --noEmit e npm test -- --run
 *
 * Saídas:
 *  - scripts/logs/auditoria-plataforma.log (histórico)
 *  - scripts/logs/ultimo-diagnostico.json (resumo da última varredura)
 *  - Exit code 1 + BalloonTip discreto no Windows se houver qualquer item CRÍTICO
 */

import fs from 'node:fs';
import path from 'node:path';
import { execSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const LOG_DIR = path.join(__dirname, 'logs');
const AUDIT_LOG_FILE = path.join(LOG_DIR, 'auditoria-plataforma.log');
const LATEST_JSON_FILE = path.join(LOG_DIR, 'ultimo-diagnostico.json');
const PUBLISH_LOG_FILE = path.join(LOG_DIR, 'publicar-achadinhos-2h.log');

const BASE_URL = (process.env.CLARICE_PUBLIC_URL || 'https://clariceachadinhos.vercel.app').replace(/\/+$/, '');
const VALID_CATEGORIES = new Set([
  'Infantil & Bebês',
  'Casa & Cozinha',
  'Eletroportáteis',
  'Eletrônicos',
  'Ferramentas',
  'Beleza & Saúde',
]);

function loadEnvFiles() {
  for (const fileName of ['.env.local', '.env']) {
    const envPath = path.join(ROOT_DIR, fileName);
    if (!fs.existsSync(envPath)) continue;
    const content = fs.readFileSync(envPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  }
}

function parseArgs(argv) {
  return {
    full: argv.includes('--full'),
    noNotify: argv.includes('--no-notify'),
  };
}

function normalizeTitle(title) {
  return String(title || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasAffiliateTag(url) {
  const u = String(url || '').trim();
  if (!u) return false;
  if (/^https?:\/\/(?:meli\.la|mercadolivre\.com\/sec|shope\.ee|s\.shopee\.com\.br|shp\.ee)\//i.test(u)) {
    return true;
  }
  return /[?&](?:matt_word|matt_tool|tag)=/i.test(u);
}

async function checkWebAvailability() {
  const routes = [
    { path: '/', label: 'Vitrine Raiz (/)' },
    { path: '/?loja=clarice', label: 'Vitrine Clarice (/?loja=clarice)' },
    { path: '/admin', label: 'Painel Admin (/admin)' },
    { path: '/criar-loja', label: 'Cadastro de Loja (/criar-loja)' },
  ];

  const checks = [];
  for (const route of routes) {
    const targetUrl = `${BASE_URL}${route.path}`;
    const startedAt = Date.now();
    try {
      const res = await fetch(targetUrl, {
        headers: { 'User-Agent': 'ClariceAuditoriaBot/1.0' },
        signal: AbortSignal.timeout(12000),
      });
      const elapsedMs = Date.now() - startedAt;
      const html = await res.text();
      const hasValidHtml =
        res.status === 200 &&
        html.length > 500 &&
        /<html/i.test(html) &&
        !/Application error|502 Bad Gateway|DEPLOYMENT_NOT_FOUND/i.test(html);

      let status = 'OK';
      let detail = `HTTP ${res.status} (${elapsedMs}ms, ${html.length} bytes)`;
      if (res.status !== 200 || !hasValidHtml) {
        status = 'CRÍTICO';
        detail = `Falha HTTP ${res.status} ou conteúdo inválido (${elapsedMs}ms)`;
      } else if (elapsedMs > 5000) {
        status = 'ALERTA';
        detail = `HTTP 200 lento (${elapsedMs}ms)`;
      }

      checks.push({
        area: 'Web',
        name: route.label,
        url: targetUrl,
        status,
        detail,
        httpStatus: res.status,
        elapsedMs,
      });
    } catch (err) {
      checks.push({
        area: 'Web',
        name: route.label,
        url: targetUrl,
        status: 'CRÍTICO',
        detail: `Erro de conexão: ${err.message}`,
        httpStatus: 0,
        elapsedMs: Date.now() - startedAt,
      });
    }
  }

  return checks;
}

async function fetchAllClariceProducts(supabase) {
  const pageSize = 1000;
  let from = 0;
  const all = [];

  while (true) {
    const { data, error } = await supabase
      .from('produtos_clarice')
      .select('id, mlb_id, title, current_price, affiliate_url, category, status, active, loja_slug')
      .or('loja_slug.eq.clarice,loja_slug.is.null')
      .range(from, from + pageSize - 1);

    if (error) {
      throw new Error(error.message);
    }

    const batch = data || [];
    all.push(...batch);
    if (batch.length < pageSize) break;
    from += pageSize;
  }

  return all;
}

async function checkDatabaseHealth() {
  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const checks = [];

  if (!supabaseUrl || !serviceKey) {
    checks.push({
      area: 'Supabase',
      name: 'Credenciais de Banco',
      status: 'CRÍTICO',
      detail: 'VITE_SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY ausente no .env.local',
    });
    return { checks, summary: null };
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false },
  });

  // 1. Verificar loja clarice em lojas_afiliados
  let storeSummary = null;
  try {
    const { data: store, error: storeErr } = await supabase
      .from('lojas_afiliados')
      .select('slug, nome_loja, status_assinatura, shopee_secret')
      .eq('slug', 'clarice')
      .maybeSingle();

    if (storeErr || !store) {
      checks.push({
        area: 'Supabase',
        name: 'Loja Clarice (lojas_afiliados)',
        status: 'CRÍTICO',
        detail: storeErr ? storeErr.message : 'Registro slug="clarice" não encontrado',
      });
    } else {
      const secretParts = String(store.shopee_secret || '').split('|');
      const mattWord = String(secretParts[0] || '').trim();
      const hasClariceWord = mattWord === 'clarice-achadinhos';
      storeSummary = {
        slug: store.slug,
        statusAssinatura: store.status_assinatura,
        mattWordConfigured: Boolean(mattWord),
      };
      checks.push({
        area: 'Supabase',
        name: 'Loja Clarice (lojas_afiliados)',
        status: hasClariceWord ? 'OK' : 'ALERTA',
        detail: hasClariceWord
          ? `Loja ativa (${store.status_assinatura}), matt_word=clarice-achadinhos`
          : `Loja encontrada, mas matt_word="${mattWord || 'vazio'}" (esperado: clarice-achadinhos)`,
      });
    }
  } catch (err) {
    checks.push({
      area: 'Supabase',
      name: 'Loja Clarice (lojas_afiliados)',
      status: 'CRÍTICO',
      detail: `Exceção ao consultar lojas_afiliados: ${err.message}`,
    });
  }

  // 2. Verificar catálogo produtos_clarice
  let catalogSummary = null;
  try {
    const rows = await fetchAllClariceProducts(supabase);
    const activeRows = rows.filter((r) => r.status === 'ativo' && r.active !== false);
    const inactiveRows = rows.filter((r) => !(r.status === 'ativo' && r.active !== false));

    let untaggedCount = 0;
    let invalidPriceCount = 0;
    let invalidCategoryCount = 0;
    let duplicateActiveMlb = 0;
    let duplicateActiveTitles = 0;

    const seenMlb = new Set();
    const seenTitle = new Set();

    for (const r of activeRows) {
      if (!hasAffiliateTag(r.affiliate_url)) untaggedCount++;
      if (!(Number(r.current_price) > 0)) invalidPriceCount++;
      if (!VALID_CATEGORIES.has(String(r.category || ''))) invalidCategoryCount++;

      const mlb = String(r.mlb_id || '').toUpperCase().trim();
      if (mlb) {
        if (seenMlb.has(mlb)) duplicateActiveMlb++;
        else seenMlb.add(mlb);
      }

      const normTitle = normalizeTitle(r.title);
      if (normTitle) {
        if (seenTitle.has(normTitle)) duplicateActiveTitles++;
        else seenTitle.add(normTitle);
      }
    }

    catalogSummary = {
      total: rows.length,
      ativos: activeRows.length,
      inativos: inactiveRows.length,
      semTagAfiliado: untaggedCount,
      precoInvalido: invalidPriceCount,
      categoriaInvalida: invalidCategoryCount,
      duplicadosMlb: duplicateActiveMlb,
      duplicadosTitulo: duplicateActiveTitles,
    };

    checks.push({
      area: 'Supabase',
      name: 'Catálogo Ativo (produtos_clarice)',
      status: activeRows.length === 0 ? 'CRÍTICO' : 'OK',
      detail: `${rows.length} totais (${activeRows.length} ativos / ${inactiveRows.length} inativos)`,
    });

    const qualityIssues = [];
    if (untaggedCount > 0) qualityIssues.push(`${untaggedCount} sem tag de afiliado`);
    if (invalidPriceCount > 0) qualityIssues.push(`${invalidPriceCount} com preço <= 0`);
    if (invalidCategoryCount > 0) qualityIssues.push(`${invalidCategoryCount} em categoria fora da vitrine`);
    if (duplicateActiveMlb > 0) qualityIssues.push(`${duplicateActiveMlb} MLB duplicados ativos`);
    if (duplicateActiveTitles > 0) qualityIssues.push(`${duplicateActiveTitles} títulos duplicados ativos`);

    checks.push({
      area: 'Supabase',
      name: 'Integridade dos Produtos Ativos',
      status:
        invalidPriceCount > 0
          ? 'CRÍTICO'
          : qualityIssues.length > 0
          ? 'ALERTA'
          : 'OK',
      detail:
        qualityIssues.length > 0
          ? qualityIssues.join(' | ')
          : 'Todos os produtos ativos com tag, preço > 0, categoria válida e sem duplicados',
    });
  } catch (err) {
    checks.push({
      area: 'Supabase',
      name: 'Catálogo (produtos_clarice)',
      status: 'CRÍTICO',
      detail: `Erro ao consultar produtos_clarice: ${err.message}`,
    });
  }

  return { checks, summary: { store: storeSummary, catalog: catalogSummary } };
}

function checkAutomationHealth() {
  const checks = [];
  let lastRunIso = null;
  let lastSummaryLine = null;
  let taskState = 'DESCONHECIDO';

  // 1. Verificar log publicar-achadinhos-2h.log
  if (!fs.existsSync(PUBLISH_LOG_FILE)) {
    checks.push({
      area: 'Automação',
      name: 'Log do Ciclo de 2h',
      status: 'CRÍTICO',
      detail: 'Arquivo scripts/logs/publicar-achadinhos-2h.log não encontrado',
    });
  } else {
    const content = fs.readFileSync(PUBLISH_LOG_FILE, 'utf8');
    const lines = content.split(/\r?\n/).filter(Boolean);
    const tail = lines.slice(-60);

    for (let i = lines.length - 1; i >= 0; i--) {
      const m = lines[i].match(/^\[(\d{4}-\d{2}-\d{2}T[\d:.]+Z)\]/);
      if (m && !lastRunIso) lastRunIso = m[1];
      if (!lastSummaryLine && lines[i].includes('Resumo do ciclo')) {
        lastSummaryLine = lines[i];
      }
      if (lastRunIso && lastSummaryLine) break;
    }

    const recentErrors = tail.filter((l) => l.includes('[ERROR]'));
    const hoursSinceLastRun = lastRunIso
      ? (Date.now() - new Date(lastRunIso).getTime()) / (1000 * 60 * 60)
      : Number.POSITIVE_INFINITY;

    let logStatus = 'OK';
    let logDetail = `Última execução há ${hoursSinceLastRun.toFixed(1)}h (${lastRunIso || 'N/A'})`;
    if (hoursSinceLastRun > 4) {
      logStatus = 'CRÍTICO';
      logDetail = `Ciclo de 2h atrasado há ${hoursSinceLastRun.toFixed(1)}h (> 4h sem rodar)`;
    } else if (recentErrors.length > 0) {
      logStatus = 'ALERTA';
      logDetail = `${recentErrors.length} erro(s) recente(s) no log | ${logDetail}`;
    }

    checks.push({
      area: 'Automação',
      name: 'Ciclo Automático de 2h (Log)',
      status: logStatus,
      detail: logDetail,
    });
  }

  // 2. Verificar tarefa agendada no Windows Task Scheduler
  try {
    const out = execSync('schtasks /query /TN "\\ClariceAchadinhos-Publicar2h" /fo LIST', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stateMatch = out.match(/(?:Status|Estado):\s*(.+)/i);
    taskState = stateMatch ? stateMatch[1].trim() : 'Ativa';
    const isDisabled = /disabled|desativad/i.test(taskState);

    checks.push({
      area: 'Automação',
      name: 'Task Scheduler (\\ClariceAchadinhos-Publicar2h)',
      status: isDisabled ? 'CRÍTICO' : 'OK',
      detail: `Estado no Windows: ${taskState}`,
    });
  } catch (err) {
    checks.push({
      area: 'Automação',
      name: 'Task Scheduler (\\ClariceAchadinhos-Publicar2h)',
      status: 'CRÍTICO',
      detail: 'Tarefa agendada não encontrada ou inacessível no Windows',
    });
  }

  return {
    checks,
    automation: {
      lastRunIso,
      lastSummaryLine,
      taskState,
    },
  };
}

function runFullCodeChecks() {
  const checks = [];

  // 1. TypeScript check (npx tsc --noEmit)
  const tsc = spawnSync('npx', ['tsc', '--noEmit'], {
    cwd: ROOT_DIR,
    shell: true,
    encoding: 'utf8',
  });
  const tscErrors = ((tsc.stdout || '') + (tsc.stderr || ''))
    .split(/\r?\n/)
    .filter((l) => /error TS\d+:/.test(l)).length;

  checks.push({
    area: 'Código',
    name: 'TypeScript (npx tsc --noEmit)',
    status: tsc.status === 0 ? 'OK' : 'ALERTA',
    detail: tsc.status === 0 ? '0 erros de tipagem' : `${tscErrors} erro(s) de tipagem detectado(s)`,
  });

  // 2. Vitest (npm test -- --run)
  const testRun = spawnSync('npm', ['test', '--', '--run'], {
    cwd: ROOT_DIR,
    shell: true,
    encoding: 'utf8',
  });
  const testOutput = (testRun.stdout || '') + (testRun.stderr || '');
  const summaryMatch = testOutput.match(/Tests\s+([^\r\n]+)/);

  checks.push({
    area: 'Código',
    name: 'Testes Automatizados (npm test -- --run)',
    status: testRun.status === 0 ? 'OK' : 'CRÍTICO',
    detail:
      testRun.status === 0
        ? `Aprovado (${summaryMatch ? summaryMatch[1].trim() : 'exit 0'})`
        : `Falha nos testes (exit ${testRun.status})`,
  });

  return checks;
}

function sendWindowsBalloonAlert(criticalItems) {
  if (process.platform !== 'win32' || criticalItems.length === 0) return;
  try {
    const summaryText = criticalItems
      .slice(0, 2)
      .map((c) => `${c.name}: ${c.detail}`)
      .join(' | ')
      .replace(/['"`$]/g, ' ');

    const psScript = [
      'Add-Type -AssemblyName System.Windows.Forms',
      '$n = New-Object System.Windows.Forms.NotifyIcon',
      '$n.Icon = [System.Drawing.SystemIcons]::Warning',
      '$n.BalloonTipIcon = [System.Windows.Forms.ToolTipIcon]::Error',
      '$n.BalloonTipTitle = "Clarice Achadinhos - Alerta Critico"',
      `$n.BalloonTipText = "${summaryText.slice(0, 220)}"`,
      '$n.Visible = $true',
      '$n.ShowBalloonTip(7000)',
      'Start-Sleep -Milliseconds 1500',
      '$n.Dispose()',
    ].join('; ');

    spawnSync('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', psScript], {
      stdio: 'ignore',
      timeout: 10000,
    });
  } catch {
    // Nunca falhar o script por conta de notificação visual
  }
}

function persistReport(report) {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  fs.writeFileSync(LATEST_JSON_FILE, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  const logLines = [
    `[${report.timestamp}] [AUDITORIA] StatusGeral=${report.overallStatus} | OK=${report.counts.ok} | ALERTA=${report.counts.alert} | CRITICO=${report.counts.critical}`,
    ...report.checks.map(
      (c) => `[${report.timestamp}] [${c.status}] [${c.area}] ${c.name}: ${c.detail}`
    ),
  ];
  fs.appendFileSync(AUDIT_LOG_FILE, `${logLines.join('\n')}\n`, 'utf8');
}

async function main() {
  loadEnvFiles();
  const args = parseArgs(process.argv.slice(2));
  const timestamp = new Date().toISOString();

  const webChecks = await checkWebAvailability();
  const dbResult = await checkDatabaseHealth();
  const autoResult = checkAutomationHealth();
  const codeChecks = args.full ? runFullCodeChecks() : [];

  const allChecks = [...webChecks, ...dbResult.checks, ...autoResult.checks, ...codeChecks];
  const counts = {
    ok: allChecks.filter((c) => c.status === 'OK').length,
    alert: allChecks.filter((c) => c.status === 'ALERTA').length,
    critical: allChecks.filter((c) => c.status === 'CRÍTICO').length,
  };

  const overallStatus =
    counts.critical > 0 ? 'CRÍTICO' : counts.alert > 0 ? 'ALERTA' : 'OK';

  const report = {
    timestamp,
    mode: args.full ? 'full' : 'quick',
    overallStatus,
    counts,
    summary: {
      database: dbResult.summary,
      automation: autoResult.automation,
    },
    checks: allChecks,
  };

  persistReport(report);

  console.log('===============================================================');
  console.log(`  AUDITORIA CLARICE ACHADINHOS (${report.mode.toUpperCase()}) — ${timestamp}`);
  console.log(`  STATUS GERAL: ${overallStatus} (OK=${counts.ok}, ALERTA=${counts.alert}, CRÍTICO=${counts.critical})`);
  console.log('===============================================================');
  for (const c of allChecks) {
    console.log(`[${c.status.padEnd(7)}] [${c.area}] ${c.name} -> ${c.detail}`);
  }
  console.log(`\nLog salvo em: ${AUDIT_LOG_FILE}`);
  console.log(`Resumo JSON: ${LATEST_JSON_FILE}`);

  if (counts.critical > 0) {
    if (!args.noNotify) {
      sendWindowsBalloonAlert(allChecks.filter((c) => c.status === 'CRÍTICO'));
    }
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`[CRÍTICO] Falha fatal na auditoria: ${err.message}`);
  process.exit(1);
});
