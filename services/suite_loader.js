const path = require('path');
const fs = require('fs');
const { addLog } = require('./logger');

// Cache providers and manifest
let manifestData = null;
const loadedModules = new Map();

// Registro estático para forzar a bundlers serverless (Vercel @vercel/nft) a incluir los raspadores
const STATIC_PROVIDERS = {
  latanime: () => require('../pluggin-latino-main/providers/latanime'),
  katanime: () => require('../pluggin-latino-main/providers/katanime'),
  animejl: () => require('../pluggin-latino-main/providers/animejl'),
  monoschinos: () => require('../pluggin-latino-main/providers/monoschinos'),
  henaojara: () => require('../pluggin-latino-main/providers/henaojara'),
  animeav1: () => require('../pluggin-latino-main/providers/animeav1'),
  lacartoons: () => require('../pluggin-latino-main/providers/lacartoons'),
  doramasyt: () => require('../pluggin-latino-main/providers/doramasyt'),
  doramasflix: () => require('../pluggin-latino-main/providers/doramasflix'),
  mundodonghua: () => require('../pluggin-latino-main/providers/mundodonghua'),
  moviebox: () => require('../pluggin-latino-main/providers/moviebox'),
  pelispanda: () => require('../pluggin-latino-main/providers/pelispanda'),
  pelishax: () => require('../pluggin-latino-main/providers/pelishax'),
  allcalidad: () => require('../pluggin-latino-main/providers/allcalidad'),
  pelispedia: () => require('../pluggin-latino-main/providers/pelispedia'),
  seriesmetro: () => require('../pluggin-latino-main/providers/seriesmetro'),
  jkanime: () => require('../pluggin-latino-main/providers/jkanime'),
  tioanime: () => require('../pluggin-latino-main/providers/tioanime'),
  reydonghua: () => require('../pluggin-latino-main/providers/reydonghua'),
  donghualife: () => require('../pluggin-latino-main/providers/donghualife')
};

function getManifest() {
  if (!manifestData) {
    try {
      manifestData = require('../pluggin-latino-main/manifest.json');
    } catch (_) {
      const manifestPath = path.join(__dirname, '..', 'pluggin-latino-main', 'manifest.json');
      if (fs.existsSync(manifestPath)) {
        manifestData = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      } else {
        manifestData = { scrapers: [] };
      }
    }
  }
  return manifestData;
}

function getProviderModule(scraper) {
  if (loadedModules.has(scraper.id)) {
    return loadedModules.get(scraper.id);
  }

  // 1. Carga estática si está en el registro (óptimo para Vercel)
  if (STATIC_PROVIDERS[scraper.id]) {
    try {
      const mod = STATIC_PROVIDERS[scraper.id]();
      loadedModules.set(scraper.id, mod);
      return mod;
    } catch (err) {
      console.error(`[Suite] Error cargando raspador estático ${scraper.id}:`, err.message);
    }
  }

  // 2. Carga dinámica de respaldo
  try {
    const fullPath = path.join(__dirname, '..', 'pluggin-latino-main', scraper.filename);
    if (fs.existsSync(fullPath)) {
      const mod = require(fullPath);
      loadedModules.set(scraper.id, mod);
      return mod;
    }
  } catch (err) {
    console.error(`[Suite] Error cargando raspador ${scraper.id}:`, err.message);
  }
  return null;
}

function normalizeQuality(q) {
  if (!q) return '1080p';
  const str = String(q).toLowerCase();
  if (str.includes('4k') || str.includes('2160')) return '4k';
  if (str.includes('1080')) return '1080p';
  if (str.includes('720')) return '720p';
  if (str.includes('480')) return '480p';
  if (str.includes('360')) return '360p';
  return '1080p';
}

function extractServer(nameOrTitle) {
  if (!nameOrTitle) return 'Directo';
  const match = nameOrTitle.match(/\(([^)]+)\)/);
  if (match) return match[1].trim();
  const servers = ['Vimeos', 'VOE', 'StreamWish', 'VidHide', 'Okru', 'Uqload', 'YourUpload', 'Sendvid', 'Pixeldrain', 'Mp4Upload', 'Mp4', 'Filemoon', 'Vidmoly'];
  for (const s of servers) {
    if (new RegExp(s, 'i').test(nameOrTitle)) return s;
  }
  return 'Directo';
}

function formatTacitTitle(item, provName) {
  const q = normalizeQuality(item.quality).toUpperCase();
  const srv = extractServer(item.name || item.title);
  const lang = item.language || '🇲🇽 Latino';
  const cleanLang = lang.includes('Latino') ? '🇲🇽 ES' : (lang.includes('Castellano') ? '🇪🇸 ES' : '🌐 Multi');
  return `🎬 ${q} · ${srv}\n${cleanLang}\n⚡ ${provName}`;
}

async function runProviderSafe(scraper, tmdbId, mediaType, season, episode, timeoutMs = 7000) {
  const mod = getProviderModule(scraper);
  if (!mod || typeof mod.getStreams !== 'function') return [];
  const t0 = Date.now();

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      resolve([]);
    }, timeoutMs);

    const sNum = season ? parseInt(season, 10) : undefined;
    const eNum = episode ? parseInt(episode, 10) : undefined;

    mod.getStreams(tmdbId, mediaType, sNum, eNum)
      .then((rawStreams) => {
        clearTimeout(timer);
        if (!Array.isArray(rawStreams)) return resolve([]);

        const mapped = [];
        for (const s of rawStreams) {
          if (!s || !s.url) continue;
          if (s.infoHash || s.url.startsWith('magnet:')) continue; // 100% libre de Torrents
          const urlLower = s.url.toLowerCase();

          // Descartar imágenes falsas (ej. favicon.png de Mp4Upload)
          if (/\.(png|jpg|jpeg|webp|gif|ico|svg)(\?.*)?$/i.test(urlLower)) continue;

          // Descartar CDNs con bloqueo 403 o fragmentos falsos de imagen (careercoachingtips, zilla-networks, vibuxer, minochinos)
          if (urlLower.includes('careercoachingtips') || urlLower.includes('zilla-networks') || urlLower.includes('vibuxer') || urlLower.includes('minochinos')) continue;

          // ========================================================
          // PAUSA TEMPORAL DE SERVIDORES (Comentar/descomentar para reactivar)
          // ========================================================
          const SERVIDORES_PAUSADOS = ['streamwish', 'vidhide'];
          if (SERVIDORES_PAUSADOS.some(p => urlLower.includes(p))) continue;

          const qKey = normalizeQuality(s.quality);
          const srv = extractServer(s.name || s.title);
          const isVoe = srv.toLowerCase() === 'voe' || urlLower.includes('voe');

          // Descartar VOE en Danimados porque el IP-lock causa error de reproducción inmediato
          if (scraper.id === 'danimados' && isVoe) continue;

          const srvLabel = isVoe ? 'VOE ⚠️ (Puede fallar)' : srv;
          const lang = s.language || '🇲🇽 Latino';
          const cleanLang = lang.includes('Latino') ? '🇲🇽 Español Latino' : (lang.includes('Castellano') ? '🇪🇸 Castellano' : '🌐 Multi Audio');
          const codec = qKey === '4k' ? 'HEVC · HDR' : 'H.264 · SDR';
          const directSizeLine = s.size ? `\n📦 ${s.size}` : '';
          const reqHeaders = (s.headers && Object.keys(s.headers).length > 0) ? s.headers : null;

          mapped.push({
            provider: scraper.id,
            server: isVoe ? 'VOE' : srv,
            serverTier: isVoe ? 2 : 1,
            isDirect: true,
            qualityKey: qKey,
            seeders: 999,
            name: 'TACIT STR · WEB',
            title: `🎬 ${qKey.toUpperCase()} · ${codec} · ${srvLabel}\n${cleanLang}\n⚡ ${scraper.name}${directSizeLine}`,
            url: s.url,
            headers: reqHeaders || undefined,
            behaviorHints: reqHeaders ? {
              proxyHeaders: {
                request: reqHeaders
              },
              notWebReady: true
            } : undefined
          });
        }
        const elapsed = Date.now() - t0;
        if (mapped.length > 0) {
          addLog('success', scraper.name || scraper.id, `Encontrados ${mapped.length} streams en ${elapsed}ms`, mapped.map(x => ({ server: x.server, quality: x.qualityKey })));
        } else {
          addLog('warn', scraper.name || scraper.id, `Sin resultados en ${elapsed}ms`);
        }
        resolve(mapped);
      })
      .catch((err) => {
        clearTimeout(timer);
        addLog('error', scraper.name || scraper.id, `Error: ${err.message}`);
        resolve([]);
      });
  });
}

const TORRENT_SCRAPERS = new Set(['4khdhub', 'uhdmovies', 'hdhub4u', 'showbox', 'videasy', 'vidfast', 'vidlink']);
const BUILTIN_PROVIDERS = new Set(['cinecalidad', 'cuevana', 'seriesflix', 'hackstore', 'pelisplus', 'tioanime', 'lamovie', 'lacartoons']);
const TOP_PROVIDERS_SET = new Set(['pelispanda', 'pelishax', 'allcalidad', 'mundodonghua', 'doramasflix']);

/**
 * Ejecuta la suite de raspadores según la configuración del usuario
 */
async function fetchSuiteStreams(tmdbId, mediaType, season, episode, isAnime, userConfig = {}) {
  const manifest = getManifest();
  const allScrapers = manifest.scrapers || [];

  // Normalizar tipo de medio para el manifest (Stremio usa 'series', manifest usa 'tv')
  const manifestType = (mediaType === 'series' || mediaType === 'tv') ? 'tv' : 'movie';

  // Proveedores seleccionados por el usuario
  const userProviders = manifestType === 'tv'
    ? (userConfig.providers?.series || null)
    : (userConfig.providers?.movie || null);

  const targetScrapers = allScrapers.filter((s) => {
    // 1. Filtrar por tipo soportado
    if (!s.supportedTypes || !s.supportedTypes.includes(manifestType)) return false;

    // 2. Torrents suspendidos: omitir scrapers exclusivos de torrent
    if (TORRENT_SCRAPERS.has(s.id)) {
      return false;
    }

    // 3. Omitir si ya se ejecuta de forma nativa optimizada en buildWebTasks
    if (BUILTIN_PROVIDERS.has(s.id)) {
      return false;
    }

    // 4. Si el usuario especificó lista de proveedores (incluso si seleccionó 0 []), filtrar estrictamente
    if (Array.isArray(userProviders)) {
      return userProviders.includes(s.id);
    }

    // 5. Fallback si no hay lista configurada: solo fuentes TOP para máxima velocidad y evitar caídas
    if (isAnime) {
      return ['animeflv', 'mundodonghua'].includes(s.id);
    }
    return TOP_PROVIDERS_SET.has(s.id);
  });

  // Priorizar según el orden exacto definido por el usuario (o fuentes TOP de respaldo)
  if (Array.isArray(userProviders) && userProviders.length > 0) {
    targetScrapers.sort((a, b) => {
      const idxA = userProviders.indexOf(a.id);
      const idxB = userProviders.indexOf(b.id);
      return (idxA >= 0 ? idxA : 999) - (idxB >= 0 ? idxB : 999);
    });
  } else {
    targetScrapers.sort((a, b) => {
      const aTop = TOP_PROVIDERS_SET.has(a.id) ? 1 : 0;
      const bTop = TOP_PROVIDERS_SET.has(b.id) ? 1 : 0;
      return bTop - aTop;
    });
  }

  const MAX_SUITE_CONCURRENCY = 12;
  const scrapersToRun = targetScrapers.slice(0, MAX_SUITE_CONCURRENCY);

  addLog('info', 'Suite', `Consultando ${scrapersToRun.length} raspadores prioritarios para ${manifestType} TMDB:${tmdbId}...`);

  const tasks = scrapersToRun.map((scraper) => {
    return runProviderSafe(scraper, tmdbId, manifestType, season, episode, 7000);
  });

  const settled = await Promise.allSettled(tasks);
  const results = [];
  for (const r of settled) {
    if (r.status === 'fulfilled' && Array.isArray(r.value)) {
      results.push(...r.value);
    }
  }

  return results;
}

module.exports = {
  getManifest,
  fetchSuiteStreams,
  normalizeQuality
};
