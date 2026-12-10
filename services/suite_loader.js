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
  hdfilme: () => require('./providers/hdfilme'),
  pelis182: () => require('./providers/pelis182'),
  cinecalidad: () => require('./providers/cinecalidad'),
  cuevana: () => require('./providers/cuevana'),
  lamovie: () => require('./providers/lamovie'),
  hackstore: () => require('./providers/hackstore'),
  repelishd: () => require('./providers/repelishd'),
  seriesflix: () => require('./providers/seriesflix'),
  pelisplus: () => require('./providers/pelisplus'),
  lacartoons: () => require('./providers/lacartoons'),
  danimados: () => require('./providers/danimados'),
  tioanime: () => require('./providers/tioanime')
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

function isInvalidStreamUrl(urlLower) {
  if (!urlLower || !/^https?:\/\//.test(urlLower) || /\s/.test(urlLower)) return true;
  if (/^https?:\/\/[^/]+\/?$/.test(urlLower)) return true;
  if (/\.(png|jpg|jpeg|webp|gif|ico|svg|css|js)(\?.*)?$/i.test(urlLower)) return true;
  if (urlLower.includes('careercoachingtips') || urlLower.includes('zilla-networks') || urlLower.includes('minochinos') || urlLower.includes('cfglobalcdn.com/secip/')) return true;
  if (/(?:streamtape|strtape|stape|filemoon|voe|streamwish|vidhide|mixdrop|uqload|mp4upload|ok\.ru)[^/]*\/(?:e|v|embed|embed-[^/]+|videoembed)\b/i.test(urlLower)) return true;
  return false;
}

function invokeUnifiedProvider(mod, scraperId, tmdbId, mediaType, sNum, eNum, media, userConfig) {
  if (scraperId === 'repelishd' && media && typeof mod.getStreams === 'function') {
    return Promise.resolve(mod.getStreams(media, sNum || null, eNum || null, userConfig || {}));
  }
  if (typeof mod.getStreams === 'function') {
    return Promise.resolve(mod.getStreams(tmdbId, mediaType, sNum, eNum));
  }
  const fnKey = Object.keys(mod).find(k => /^get[A-Za-z0-9]+Streams$/.test(k) && typeof mod[k] === 'function');
  if (fnKey && media) {
    return Promise.resolve(mod[fnKey](media, sNum || null, eNum || null, userConfig || {}));
  }
  return Promise.resolve([]);
}

async function runProviderSafe(scraper, tmdbId, mediaType, season, episode, timeoutMs = 12000, media = null, userConfig = {}) {
  const label = scraper.name || scraper.id;
  const mod = getProviderModule(scraper);
  if (!mod) {
    addLog('warn', label, 'Módulo no disponible');
    return [];
  }
  const t0 = Date.now();
  const sNum = season ? parseInt(season, 10) : undefined;
  const eNum = episode ? parseInt(episode, 10) : undefined;

  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        addLog('warn', label, `Sin resultados (timeout ${timeoutMs}ms)`);
      }
      resolve([]);
    }, timeoutMs);

    invokeUnifiedProvider(mod, scraper.id, tmdbId, mediaType, sNum, eNum, media, userConfig)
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

          // Descartar recursos falsos (imágenes, CSS/JS, portadas raíz y páginas /e/ sin resolver)
          if (isInvalidStreamUrl(urlLower)) continue;

          // ========================================================
          // PAUSA TEMPORAL DE SERVIDORES (Sin servidor proxy dedicado)
          // - fastream / dropload (dropcdn): Tienen IP-Lock estricto (403 Forbidden cuando
          //   Stremio reproduce desde una IP residencial diferente a Render).
          // ========================================================
          const SERVIDORES_PAUSADOS = ['fastream', 'dropload', 'dropcdn', 'dr0pstream', 'superplayer', 'supercdn', 'doodstream', 'dood.', 'nupload.my', 'ibra.lat', 'waaw.to', 'hqq.tv', 'hqq.to', 'cfglobalcdn.com'];
          const srvLower = String(s.server || s.name || s.title || '').toLowerCase();
          if (SERVIDORES_PAUSADOS.some(p => urlLower.includes(p) || srvLower.includes(p))) {
            pausedSkipped++;
            continue;
          }

          const isVoe = srvLower.includes('voe') || isVoeServerUrl(urlLower);

          // Si el módulo ya devolvió un objeto formateado por formatter.js (p. ej. cinecalidad, cuevana, repelishd)
          if (s.qualityKey && s.provider && s.behaviorHints) {
            mapped.push(s);
            continue;
          }

          const srv = extractServer(s.name || s.title);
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
const TOP_PROVIDERS_SET = new Set(['pelis182', 'repelishd', 'pelispanda', 'cinecalidad', 'cuevana', 'lamovie', 'serieslan', 'hackstore', 'pelishax']);

/**
 * Ejecuta de forma unificada todos los raspadores de services/providers según la configuración del usuario,
 * recolectando resultados conforme terminan para devolver parciales sin perder enlaces si vence el límite global.
 */
async function fetchSuiteStreams(tmdbId, mediaType, season, episode, isAnime, userConfig = {}, media = null, opts = {}) {
  const manifest = getManifest();
  const allScrapers = manifest.scrapers || [];
  const isVercel = Boolean(opts.isVercel || process.env.VERCEL === '1');
  const providerTimeoutMs = Number(opts.providerTimeoutMs) || (isVercel ? 10500 : 11000);
  const globalTimeoutMs = Number(opts.globalTimeoutMs) || (isVercel ? 10500 : 12000);

  // Normalizar tipo de medio para el manifest (Stremio usa 'series', manifest usa 'tv')
  const manifestType = (mediaType === 'series' || mediaType === 'tv') ? 'tv' : 'movie';

  // Proveedores seleccionados por el usuario
  const userProviders = manifestType === 'tv'
    ? (userConfig.providers?.series || null)
    : (userConfig.providers?.movie || null);

  const targetScrapers = allScrapers.filter((s) => {
    // 1. Filtrar por tipo soportado (movie / tv)
    if (!s.supportedTypes || !s.supportedTypes.includes(manifestType)) return false;

    // 2. Torrents suspendidos: omitir scrapers exclusivos de torrent
    if (TORRENT_SCRAPERS.has(s.id)) {
      return false;
    }

    // 3. Si el usuario especificó lista de proveedores (incluso si seleccionó 0 []), filtrar estrictamente
    if (Array.isArray(userProviders)) {
      return userProviders.includes(s.id);
    }

    // 4. Fallback si no hay lista configurada: solo fuentes TOP para máxima velocidad y evitar caídas
    if (isAnime) {
      return ['tioanime', 'monoschinos', 'mundodonghua'].includes(s.id);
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

  const MAX_UNIFIED_CONCURRENCY = 14;
  const scrapersToRun = targetScrapers.slice(0, MAX_UNIFIED_CONCURRENCY);
  if (scrapersToRun.length === 0) return [];

  addLog('info', 'Proveedores', `Consultando ${scrapersToRun.length} fuentes activas en paralelo (${manifestType})...`);

  const results = [];
  let remaining = scrapersToRun.length;

  return new Promise((resolve) => {
    let resolved = false;
    const finish = (timedOut = false) => {
      if (resolved) return;
      resolved = true;
      clearTimeout(globalTimer);
      if (timedOut) {
        addLog('warn', 'Proveedores', `Límite global (${globalTimeoutMs}ms) alcanzado; entregando ${results.length} stream(s) parciales`);
      }
      resolve(results.slice());
    };

    const globalTimer = setTimeout(() => finish(true), globalTimeoutMs);

    for (const scraper of scrapersToRun) {
      runProviderSafe(scraper, tmdbId, manifestType, season, episode, providerTimeoutMs, media, userConfig)
        .then((providerStreams) => {
          if (!resolved && Array.isArray(providerStreams) && providerStreams.length > 0) {
            results.push(...providerStreams);
          }
        })
        .catch(() => {})
        .finally(() => {
          remaining--;
          if (remaining <= 0) finish(false);
        });
    }
  });
}

module.exports = {
  getManifest,
  fetchSuiteStreams,
  normalizeQuality
};
