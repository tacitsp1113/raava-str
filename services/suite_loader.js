const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { addLog } = require('./logger');
const { buildStreamObject } = require('./formatter');
const { isVoeServerUrl } = require('./extractors/voe');

// Acelera el reto ALTCHA (PBKDF2-SHA256) en los scrapers de la suite usando OpenSSL nativo
if (typeof global.__crypto_pbkdf2_hex !== 'function') {
  global.__crypto_pbkdf2_hex = function(passwordHex, saltHex, iterations, keyBits, hashAlg = 'SHA256') {
    const digest = String(hashAlg || 'SHA256').toLowerCase().replace('-', '');
    const keyLen = Math.max(1, Math.floor((Number(keyBits) || 256) / 8));
    return crypto
      .pbkdf2Sync(Buffer.from(String(passwordHex), 'hex'), Buffer.from(String(saltHex), 'hex'), Number(iterations) || 1000, keyLen, digest)
      .toString('hex');
  };
}

// Cache providers and manifest
let manifestData = null;
const loadedModules = new Map();

// Registro estático para forzar a bundlers serverless (Vercel @vercel/nft) a incluir los raspadores
const STATIC_PROVIDERS = {
  latanime: () => require('./providers/latanime'),
  katanime: () => require('./providers/katanime'),
  animejl: () => require('./providers/animejl'),
  monoschinos: () => require('./providers/monoschinos'),
  henaojara: () => require('./providers/henaojara'),
  animeav1: () => require('./providers/animeav1'),
  doramasyt: () => require('./providers/doramasyt'),
  doramasflix: () => require('./providers/doramasflix'),
  mundodonghua: () => require('./providers/mundodonghua'),
  moviebox: () => require('./providers/moviebox'),
  pelispanda: () => require('./providers/pelispanda'),
  pelishax: () => require('./providers/pelishax'),
  allcalidad: () => require('./providers/allcalidad'),
  allpeliculasse: () => require('./providers/allpeliculasse'),
  pelispedia: () => require('./providers/pelispedia'),
  seriesmetro: () => require('./providers/seriesmetro'),
  jkanime: () => require('./providers/jkanime'),
  reydonghua: () => require('./providers/reydonghua'),
  donghualife: () => require('./providers/donghualife'),
  peliserieshoy: () => require('./providers/peliserieshoy'),
  pelisgo: () => require('./providers/pelisgo'),
  tioplus: () => require('./providers/tioplus'),
  entrepeliculasyseries: () => require('./providers/entrepeliculasyseries'),
  peliculasflix: () => require('./providers/peliculasflix'),
  rcn: () => require('./providers/rcn'),
  vitaminagg: () => require('./providers/vitaminagg'),
  vimeus: () => require('./providers/vimeus'),
  homecine: () => require('./providers/homecine'),
  areshd: () => require('./providers/areshd'),
  plutotv: () => require('./providers/plutotv'),
  gnula: () => require('./providers/gnula'),
  unlimplay: () => require('./providers/unlimplay'),
  cinehdplus: () => require('./providers/cinehdplus'),
  serieslan: () => require('./providers/serieslan'),
  filmpalast: () => require('./providers/filmpalast'),
  hdfilme: () => require('./providers/hdfilme'),
  pelis182: () => require('./providers/pelis182')
};

function getManifest() {
  if (!manifestData) {
    try {
      manifestData = require('./providers/manifest.json');
    } catch (_) {
      const manifestPath = path.join(__dirname, 'providers', 'manifest.json');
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
    const fileName = path.basename(scraper.filename || `${scraper.id}.js`);
    const fullPath = path.join(__dirname, 'providers', fileName);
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
  const servers = ['Vimeos', 'Paulinito', 'VOE', 'StreamWish', 'VidHide', 'Okru', 'Uqload', 'YourUpload', 'Sendvid', 'Pixeldrain', 'Mp4Upload', 'Mp4', 'Filemoon', 'Vidmoly'];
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

async function runProviderSafe(scraper, tmdbId, mediaType, season, episode, timeoutMs = 11000) {
  const label = scraper.name || scraper.id;
  const mod = getProviderModule(scraper);
  if (!mod || typeof mod.getStreams !== 'function') {
    addLog('warn', label, 'Módulo no disponible');
    return [];
  }
  const t0 = Date.now();

  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        addLog('warn', label, `Sin resultados (timeout ${timeoutMs}ms)`);
      }
      resolve([]);
    }, timeoutMs);

    const sNum = season ? parseInt(season, 10) : undefined;
    const eNum = episode ? parseInt(episode, 10) : undefined;

    mod.getStreams(tmdbId, mediaType, sNum, eNum)
      .then((rawStreams) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        if (!Array.isArray(rawStreams)) {
          addLog('warn', label, `Sin resultados en ${Date.now() - t0}ms`);
          return resolve([]);
        }

        const mapped = [];
        let pausedSkipped = 0;
        for (const s of rawStreams) {
          if (!s || !s.url) continue;
          if (s.infoHash || s.url.startsWith('magnet:')) continue; // 100% libre de Torrents
          const urlLower = s.url.toLowerCase();

          // Descartar imágenes falsas (ej. favicon.png de Mp4Upload)
          if (/\.(png|jpg|jpeg|webp|gif|ico|svg)(\?.*)?$/i.test(urlLower)) continue;

          // Descartar CDNs con bloqueo 403 o fragmentos falsos de imagen (careercoachingtips, zilla-networks, vibuxer, minochinos)
          if (urlLower.includes('careercoachingtips') || urlLower.includes('zilla-networks') || urlLower.includes('vibuxer') || urlLower.includes('minochinos')) continue;

          // ========================================================
          // PAUSA TEMPORAL DE SERVIDORES (Sin servidor proxy dedicado)
          // - streamwish / vidhide: Desactivados por lentitud y bloqueos de dominio.
          // - fastream / dropload (dropcdn): Tienen IP-Lock estricto (403 Forbidden cuando
          //   Stremio reproduce desde una IP residencial diferente a Render).
          // NOTA PARA EL FUTURO (Oracle Cloud Free Tier / VPS):
          // Con proxy HLS re-streamer en Oracle Cloud (10 TB gratis), descomentar para reactivar.
          // ========================================================
          const SERVIDORES_PAUSADOS = ['fastream', 'dropload', 'dropcdn', 'dr0pstream', 'superplayer', 'supercdn', 'doodstream', 'dood.', 'nupload.my', 'ibra.lat'];
          if (SERVIDORES_PAUSADOS.some(p => urlLower.includes(p))) {
            pausedSkipped++;
            continue;
          }

          const qKey = normalizeQuality(s.quality);
          const srv = extractServer(s.name || s.title);
          const isVoe = srv.toLowerCase() === 'voe' || isVoeServerUrl(urlLower);

          // Descartar VOE en Danimados porque el IP-lock causa error de reproducción inmediato
          if (scraper.id === 'danimados' && isVoe) continue;

          const reqHeaders = (s.headers && Object.keys(s.headers).length > 0) ? s.headers : null;

          const streamObj = buildStreamObject({
            provider: scraper.name || scraper.id,
            serverName: srv,
            url: s.url,
            quality: s.quality || '1080p',
            language: s.language || 'latino',
            headers: reqHeaders,
            serverTier: isVoe ? 2 : 1,
            size: s.size,
            season: sNum || null,
            episode: eNum || null,
            subtitles: Array.isArray(s.subtitles) ? s.subtitles : []
          });

          mapped.push(streamObj);
        }
        const elapsed = Date.now() - t0;
        if (mapped.length > 0) {
          addLog('success', label, `Encontrados ${mapped.length} streams en ${elapsed}ms`, mapped.map(x => ({ server: x.server, quality: x.qualityKey })));
        } else if (pausedSkipped > 0) {
          addLog('warn', label, `Sin resultados (${pausedSkipped} enlaces en servidores pausados/IP-lock) en ${elapsed}ms`);
        } else {
          addLog('warn', label, `Sin resultados en ${elapsed}ms`);
        }
        resolve(mapped);
      })
      .catch((err) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        addLog('error', label, `Error: ${err.message}`);
        resolve([]);
      });
  });
}

const TORRENT_SCRAPERS = new Set(['4khdhub', 'uhdmovies', 'hdhub4u', 'showbox', 'videasy', 'vidfast', 'vidlink']);
const BUILTIN_PROVIDERS = new Set(['cinecalidad', 'cuevana', 'seriesflix', 'hackstore', 'pelisplus', 'tioanime', 'lamovie', 'lacartoons', 'repelishd']);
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
    return runProviderSafe(scraper, tmdbId, manifestType, season, episode, 11000);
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
