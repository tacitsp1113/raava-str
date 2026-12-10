const { addonBuilder } = require('stremio-addon-sdk');
const { getMediaDetails } = require('./services/tmdb');
const { fetchSuiteStreams } = require('./services/suite_loader');
const { getSeriesFlixStreams } = require('./services/providers/seriesflix');
const { getLaMovieStreams } = require('./services/providers/lamovie');
const { getLACartoonsStreams } = require('./services/providers/lacartoons');
const { getCinecalidadStreams } = require('./services/providers/cinecalidad');
const { getCuevanaStreams } = require('./services/providers/cuevana');
const { getPelisplusStreams } = require('./services/providers/pelisplus');
const { getHackstoreStreams } = require('./services/providers/hackstore');
const { getTioanimeStreams } = require('./services/providers/tioanime');
const { getStreams: getRepelisHDStreams } = require('./services/providers/repelishd');
const { appendProviderAcronyms, updateStreamQualityBadge } = require('./services/formatter');
const { addLog } = require('./services/logger');
const { isVoeServerUrl } = require('./services/extractors/voe');
const { inspectHlsMaster, isStreamRelayLockedUrl, fetchLeafTiktokPlaylist } = require('./services/extractors/validator');

const DEFAULT_RENDER_TOP = [
  'pelis182',
  'repelishd',
  'moviebox',
  'pelispanda',
  'cinecalidad',
  'cuevana',
  'lamovie',
  'serieslan',
  'hackstore',
  'seriesflix',
  'lacartoons',
  'tioanime'
];

const DEFAULT_VERCEL_TOP = [
  'latanime',
  'katanime',
  'animejl',
  'monoschinos',
  'henaojara',
  'animeav1',
  'lacartoons',
  'doramasyt',
  'doramasflix',
  'mundodonghua',
  'pelispanda',
  'moviebox'
];

const IS_VERCEL_ENV = process.env.VERCEL === '1';
const DEFAULT_ACTIVE_12 = IS_VERCEL_ENV ? DEFAULT_VERCEL_TOP : DEFAULT_RENDER_TOP;

const TOP_PROVIDERS = [
  ...DEFAULT_RENDER_TOP,
  ...DEFAULT_VERCEL_TOP
];

const MAX_ACTIVE_PROVIDERS = 14;

const DEFAULT_CONFIG = {
  mode: 'scrapers',
  providers: {
    movie: [...DEFAULT_ACTIVE_12],
    series: [...DEFAULT_ACTIVE_12]
  },
  qualities: ['4k', '1080p', '720p'],
  filtrarMuertos: true,
  maxLatino: null,             // null = sin límite extra por idioma
  maxAleman: null,             // null = sin límite extra por idioma
  maxWebStreamsPerProvider: 6, // Límite por sitio (permite múltiples calidades)
  maxTotalWebStreams: 25       // Límite total web combinado
};

// Enlaces 100% en vivo: sin caché de streams para evitar tokens HLS caducados
function getCachedStreams(key) {
  return null;
}

function setCachedStreams(key, data) {
  // Desactivado intencionalmente para garantizar enlaces frescos en cada reproducción
}

const TORRENT_SCRAPERS_SET = new Set(['4khdhub', 'uhdmovies', 'hdhub4u', 'showbox', 'videasy', 'vidfast', 'vidlink']);

function capProvidersList(list, isVercel = false) {
  const isVercelEffective = Boolean(isVercel || IS_VERCEL_ENV);
  const defaultList = isVercelEffective ? DEFAULT_VERCEL_TOP : DEFAULT_RENDER_TOP;
  if (!Array.isArray(list) || list.length === 0) return [...defaultList];

  // 1. Descartar scrapers de torrents, dominios caídos y obsoletos
  const DEAD_OR_TORRENTS = new Set([
    '4khdhub', 'uhdmovies', 'hdhub4u', 'showbox', 'videasy', 'vidfast', 'vidlink',
    'cuevana3', 'cuevana8', 'cuevanabiz',
    'areadocumental', 'documaniatv', 'sololatino', 'embed69',
    'peliculasflix', 'pelisgo'
  ]);
  const cleaned = list.filter(p => p && !DEAD_OR_TORRENTS.has(p));

  // Si tras filtrar quedó vacía, recurrir a los recomendados
  if (cleaned.length === 0) return [...defaultList];

  // 2. Preservar estrictamente el orden de selección del usuario (deduplicando)
  const unique = [...new Set(cleaned)];
  return unique.slice(0, MAX_ACTIVE_PROVIDERS);
}

function parseConfig(raw, isVercel = false) {
  const isVercelEffective = Boolean(isVercel || IS_VERCEL_ENV);
  const defaultList = isVercelEffective ? DEFAULT_VERCEL_TOP : DEFAULT_RENDER_TOP;
  const fallback = {
    ...DEFAULT_CONFIG,
    providers: {
      movie: [...defaultList],
      series: [...defaultList]
    }
  };
  if (!raw || typeof raw !== 'string' || raw === 'manifest.json') return fallback;
  try {
    let parsed;
    try {
      const decoded = Buffer.from(raw, 'base64').toString('utf8');
      parsed = JSON.parse(decoded);
    } catch (_) {
      parsed = JSON.parse(decodeURIComponent(raw));
    }
    const cfg = { ...fallback, ...parsed };
    const normQuota = (v) => {
      if (v === null || v === undefined || v === '') return null;
      const n = parseInt(v, 10);
      return Number.isFinite(n) && n >= 0 ? Math.min(25, n) : null;
    };
    cfg.maxLatino = normQuota(parsed.maxLatino);
    cfg.maxAleman = normQuota(parsed.maxAleman);

    if (Array.isArray(cfg.providers)) {
      const capped = capProvidersList(cfg.providers, isVercelEffective);
      cfg.providers = {
        movie: [...capped],
        series: [...capped]
      };
    } else if (!cfg.providers || typeof cfg.providers !== 'object') {
      cfg.providers = {
        movie: [...defaultList],
        series: [...defaultList]
      };
    } else {
      cfg.providers = {
        movie: capProvidersList(cfg.providers.movie, isVercelEffective),
        series: capProvidersList(cfg.providers.series, isVercelEffective)
      };
    }

    return cfg;
  } catch (_) {
    return fallback;
  }
}

const manifest = {
  id: 'org.tacit.str',
  version: '1.0.0',
  name: 'TACIT STR',
  description: 'Películas, series y anime en Español Latino. Streaming Web Directo HTTPS.',
  logo: 'https://raava-str-1.onrender.com/logo.png',
  background: 'https://images.unsplash.com/photo-1579783900882-c0d3dad7b119?auto=format&fit=crop&w=1920&q=80',
  resources: ['stream'],
  types: ['movie', 'series'],
  idPrefixes: ['tt', 'tmdb'],
  catalogs: [],
  behaviorHints: {
    configurable: true,
    configurationRequired: false
  }
};

/**
 * Endpoint principal de resolución de streams para Stremio
 */
async function resolveStreams(type, id, rawConfig, isVercel = false, relayBaseUrl = null) {
  const reqStart = Date.now();
  const isVercelEffective = Boolean(isVercel || process.env.VERCEL === '1');
  const config = parseConfig(rawConfig, isVercelEffective);
  const provKey = JSON.stringify(config.providers || {});
  const cacheKey = `${provKey}:${config.maxLatino}:${config.maxAleman}:${config.maxTotalWebStreams}:${type}:${id}`;

  const cached = getCachedStreams(cacheKey);
  if (cached) {
    console.log(`[TACIT Cache] Instant HIT for ${id}`);
    return cached;
  }

  const isSeries = type === 'series';
  const activeList = isSeries ? config.providers?.series : config.providers?.movie;
  console.log(`[TACIT Request] Resolving streams for type=${type}, id=${id} | Active: ${Array.isArray(activeList) ? activeList.join(', ') : 'default'}`);

  try {
    let imdbId = id;
    let season = null;
    let episode = null;

    if (isSeries && id.includes(':')) {
      const parts = id.split(':');
      imdbId = parts[0];
      season = parts[1];
      episode = parts[2];
    }

    const effectiveType = type === 'anime' ? (season && episode ? 'series' : 'movie') : type;
    const media = await getMediaDetails(effectiveType, imdbId);
    if (!media || !media.title) {
      console.warn(`[TACIT] No metadata resolved for ${id}`);
      return { streams: [] };
    }

    addLog('info', 'Stremio', `Petición: "${media.title}" (${isSeries ? 'T' + season + ' · E' + episode : 'Película'}) [ID: ${id}]`);

    const isAnime = Boolean(
      (media.genres && (media.genres.includes('Animación') || media.genres.includes('Animation'))) &&
      (media.country === 'JP' || media.originalLanguage === 'ja')
    );

    addLog('info', 'Scrapers', `Buscando en paralelo para "${media.title}"...`);
    const collectedStreams = [];

    // Ejecutar simultáneamente los proveedores locales probados y la suite externa
    const parallelTasks = [];

    // A. Raspadores directos probados (HackStore, CineCalidad, Cuevana, PelisPlus, SeriesFlix, TioAnime)
    parallelTasks.push(...buildWebTasks(media, season, episode, isSeries, isAnime, config));

    // B. Suite de raspadores adicionales
    if (media.tmdbId) {
      parallelTasks.push(
        taskWithTimeout(
          fetchSuiteStreams(
            media.tmdbId,
            isSeries ? 'series' : 'movie',
            season,
            episode,
            isAnime,
            config
          ),
          13000
        )
      );
    }

    const settled = await Promise.allSettled(parallelTasks);
    for (const res of settled) {
      if (res.status === 'fulfilled' && Array.isArray(res.value)) {
        collectedStreams.push(...res.value);
      }
    }

    await enrichRealStreamQualities(collectedStreams, { isVercel: isVercelEffective, relayBaseUrl });
    const finalStreams = processAndFilterStreams(collectedStreams, config, isSeries, isVercelEffective);
    const totalMs = Date.now() - reqStart;

    const logDetails = finalStreams.length > 0
      ? finalStreams.map(f => {
          const lines = (f.title || '').split('\n');
          return {
            header: lines[0] || f.name,
            audio: lines[1] || 'Latino',
            fuente: lines[2] || f.provider
          };
        })
      : {
          motivo: collectedStreams.length > 0
            ? 'Todos los streams recibidos fueron filtrados por calidad o servidor pausado (IP-lock)'
            : 'Ningún proveedor activo encontró streams válidos para este título',
          tiempoTotalMs: totalMs,
          streamsCrudos: collectedStreams.length,
          tmdbId: media.tmdbId || null,
          proveedoresActivos: Array.isArray(activeList) ? activeList : []
        };

    addLog(
      finalStreams.length > 0 ? 'success' : 'warn',
      'TACIT',
      `Finalizado en ${totalMs}ms: entregando ${finalStreams.length} stream(s) para "${media.title}"`,
      logDetails
    );

    const result = { streams: finalStreams };
    if (finalStreams.length > 0) {
      setCachedStreams(cacheKey, result);
    }
    return result;
  } catch (error) {
    addLog('error', 'TACIT', `Error procesando stream para ${id}: ${error.message}`);
    return { streams: [] };
  }
}

function taskWithTimeout(taskPromise, ms = 12000) {
  return Promise.race([
    taskPromise,
    new Promise(resolve => setTimeout(() => resolve([]), ms))
  ]);
}

function runNativeTask(label, media, isSeries, season, episode, fetcher, timeoutMs = 12000) {
  let finished = false;
  const t0 = Date.now();
  const suffix = isSeries ? `(T${season}E${episode})` : '';
  addLog('info', label, `Buscando "${media.title}" ${suffix}...`);

  const work = Promise.resolve()
    .then(() => fetcher())
    .then((s) => {
      if (finished) return [];
      finished = true;
      const list = Array.isArray(s) ? s : [];
      const elapsed = Date.now() - t0;
      if (list.length > 0) {
        addLog('success', label, `Encontrados ${list.length} streams en ${elapsed}ms`, list.map(x => ({ server: x.server || 'Directo', quality: x.qualityKey || '1080p' })));
      } else {
        addLog('warn', label, `Sin resultados en ${elapsed}ms`);
      }
      return list;
    })
    .catch((e) => {
      if (finished) return [];
      finished = true;
      addLog('error', label, `Error: ${e.message}`);
      return [];
    });

  const timeout = new Promise((resolve) => {
    setTimeout(() => {
      if (!finished) {
        finished = true;
        addLog('warn', label, `Sin resultados (timeout ${timeoutMs}ms)`);
      }
      resolve([]);
    }, timeoutMs);
  });

  return Promise.race([work, timeout]);
}

/**
 * Genera las tareas de consulta para proveedores web externos
 */
function buildWebTasks(media, season, episode, isSeries, isAnime, config) {
  const providerTasks = [];
  const activeProviders = isSeries
    ? (config.providers?.series || DEFAULT_CONFIG.providers.series)
    : (config.providers?.movie || DEFAULT_CONFIG.providers.movie);

  const shouldRun = (prov) => Array.isArray(activeProviders) && activeProviders.includes(prov);
  const TASK_TIMEOUT = 12000;

  if (shouldRun('cinecalidad')) {
    providerTasks.push(runNativeTask('CineCalidad', media, isSeries, season, episode, () => getCinecalidadStreams(media, season, episode, config), TASK_TIMEOUT));
  }
  if (shouldRun('cuevana')) {
    providerTasks.push(runNativeTask('Cuevana', media, isSeries, season, episode, () => getCuevanaStreams(media, season, episode, config), TASK_TIMEOUT));
  }
  if (isSeries && shouldRun('seriesflix')) {
    providerTasks.push(runNativeTask('SeriesFlix', media, isSeries, season, episode, () => getSeriesFlixStreams(media, season, episode, config), TASK_TIMEOUT));
  }
  if (shouldRun('hackstore')) {
    providerTasks.push(runNativeTask('Hackstore', media, isSeries, season, episode, () => getHackstoreStreams(media, season, episode, config), TASK_TIMEOUT));
  }
  if (shouldRun('pelisplus')) {
    providerTasks.push(runNativeTask('PelisPlus', media, isSeries, season, episode, () => getPelisplusStreams(media, season, episode, config), TASK_TIMEOUT));
  }
  if (shouldRun('tioanime')) {
    providerTasks.push(runNativeTask('TioAnime', media, isSeries, season, episode || 1, () => getTioanimeStreams(media, season, episode, config), TASK_TIMEOUT));
  }
  if (shouldRun('lamovie')) {
    providerTasks.push(runNativeTask('LaMovie', media, isSeries, season, episode, () => getLaMovieStreams(media, season, episode, config), TASK_TIMEOUT));
  }
  if (shouldRun('repelishd')) {
    providerTasks.push(runNativeTask('RepelisHD', media, isSeries, season, episode, () => getRepelisHDStreams(media, season, episode, config), TASK_TIMEOUT));
  }
  if (isSeries && shouldRun('lacartoons')) {
    providerTasks.push(runNativeTask('LACartoons', media, isSeries, season, episode, () => getLACartoonsStreams(media, season, episode, config), TASK_TIMEOUT));
  }

  return providerTasks;
}

/**
 * Verifica en paralelo la resolución real (#EXT-X-STREAM-INF RESOLUTION) de todos los streams HLS (.m3u8),
 * desdobla playlists multi-calidad en tarjetas independientes y prepara listas hls4 (tiktokcdn.com).
 */
async function enrichRealStreamQualities(streams, opts = {}) {
  if (!Array.isArray(streams) || streams.length === 0) return;
  const PAUSED_RE = /fastream|dropload|dropcdn|dr0pstream|superplayer|supercdn|doodstream|dood\./i;
  const { isVercel = false, relayBaseUrl = null } = opts;

  const perStreamResults = await Promise.all(streams.map(async (s) => {
    if (!s || !s.url || !s.url.includes('.m3u8')) return [s];
    if (PAUSED_RE.test(s.url) || PAUSED_RE.test(s.server || '')) return [s];

    const hdrs = s.headers || s.behaviorHints?.proxyHeaders?.request || {};
    const info = await inspectHlsMaster(s.url, hdrs, 1600);

    let cards;
    if (info && Array.isArray(info.variants) && info.variants.length >= 2) {
      cards = info.variants.map((v) => {
        const clone = { ...s, url: v.url };
        updateStreamQualityBadge(clone, v.quality);
        return clone;
      });
    } else {
      if (info && info.quality) {
        updateStreamQualityBadge(s, info.quality);
      }
      cards = [s];
    }

    if (!cards.some((c) => isStreamRelayLockedUrl(c.url))) {
      return cards;
    }

    // For playnixes/peytonepre hls4 masters, resolve down to the tiktokcdn.com leaf playlist
    if (isVercel) return [];

    const relayed = await Promise.all(cards.map(async (card) => {
      if (!isStreamRelayLockedUrl(card.url)) return card;
      const leafUrl = (cards.length === 1 && info && info.singleUrl) ? info.singleUrl : card.url;
      const relay = await fetchLeafTiktokPlaylist(leafUrl, hdrs, 2400);
      if (!relay) return null;
      if (relayBaseUrl) {
        card.url = `${relayBaseUrl}/hls/${relay.id}.m3u8`;
        card.behaviorHints = { notWebReady: true };
        delete card.headers;
      }
      return card;
    }));

    return relayed.filter(Boolean);
  }));

  streams.splice(0, streams.length, ...perStreamResults.flat().filter(Boolean));
}

/**
 * Filtra, ordena y limita streams directos web de forma uniforme
 */
function processAndFilterStreams(rawStreams, config, isSeries = false, isVercel = false) {
  if (!Array.isArray(rawStreams) || rawStreams.length === 0) return [];

  // A. Filtro por calidad permitida y descarte de CDNs rotas
  const allowedQualities = config.qualities || ['4k', '1080p', '720p', '480p'];
  let streams = rawStreams.filter(s => {
    if (!s || !s.url) return false;
    const urlLower = s.url.toLowerCase();

    // Descartar imágenes falsas (ej. favicon.png) y CDNs con bloqueo 403 / trampas de imágenes (careercoachingtips, zilla-networks, vibuxer, minochinos)
    if (/\.(png|jpg|jpeg|webp|gif|ico|svg)(\?.*)?$/i.test(urlLower) ||
        urlLower.includes('careercoachingtips') ||
        urlLower.includes('zilla-networks') ||
        urlLower.includes('vibuxer') ||
        urlLower.includes('minochinos')) {
      return false;
    }

    // ========================================================
    // PAUSA TEMPORAL DE SERVIDORES (Sin servidor proxy dedicado)
    // - streamwish / vidhide: Desactivados por lentitud extrema y caídas de dominio.
    // - fastream / dropload (dropcdn): Tienen IP-Lock estricto (error HTTP 403 cuando
    //   el cliente en teléfono/TV reproduce desde una IP diferente a Render).
    // NOTA PARA EL FUTURO (Oracle Cloud Free Tier / VPS con 10 TB de ancho de banda):
    // Cuando se configure un proxy HLS re-streamer en Oracle, basta con vaciar
    // este arreglo o comentar los servidores para reactivarlos al 100%.
    // ========================================================
    const SERVIDORES_PAUSADOS = ['fastream', 'dropload', 'dropcdn', 'dr0pstream', 'superplayer', 'supercdn', 'doodstream', 'dood.', 'nupload.my', 'ibra.lat'];
    const srvName = (s.server || '').toLowerCase();
    const titleLower = (s.title || '').toLowerCase();
    if (SERVIDORES_PAUSADOS.some(p => srvName.includes(p) || urlLower.includes(p) || titleLower.includes(p))) {
      return false; // Pausado temporalmente
    }

    const q = (s.qualityKey || '1080p').toLowerCase();
    return allowedQualities.includes(q);
  });

  // B. Jerarquía Universal de Ordenamiento:
  // 1. Idioma: Latino / Multi / Dual primero, Castellano puro segundo, Subtitulado al final
  // 2. Calidad: 4K > 1080p > 720p > 480p
  // 3. Prioridad de proveedores definida por el usuario (PelisPanda #1, CineCalidad #2, etc.)
  const providerList = isSeries ? config.providers?.series : config.providers?.movie;
  const getProvRank = (p) => {
    if (!providerList || !Array.isArray(providerList)) return 999;
    const idx = providerList.indexOf(p);
    return idx === -1 ? 999 : idx;
  };

  const isGermanStream = (s) => {
    const text = `${s.language || ''} ${s.audio || ''} ${s.title || ''}`.toLowerCase();
    return text.includes('deutsch') || /\bger\b|aleman|alemán/.test(text);
  };

  const getLangRank = (s) => {
    const text = `${s.language || ''} ${s.audio || ''} ${s.title || ''}`.toLowerCase();
    if (text.includes('lat') || text.includes('mex') || text.includes('dual') || text.includes('multi')) return 3;
    if (isGermanStream(s) || text.includes('cast') || text.includes('esp')) return 2;
    return 1;
  };

  const qRank = (q) => {
    if (q === '4k') return 4;
    if (q === '1080p') return 3;
    if (q === '720p') return 2;
    return 1;
  };

  streams.sort((a, b) => {
    // 1. Idioma
    const diffLang = getLangRank(b) - getLangRank(a);
    if (diffLang !== 0) return diffLang;

    // 2. Calidad más alta primero
    const diffQ = qRank(b.qualityKey) - qRank(a.qualityKey);
    if (diffQ !== 0) return diffQ;

    // 3. Prioridad de proveedores configurada por el usuario
    const rankA = getProvRank(a.provider);
    const rankB = getProvRank(b.provider);
    if (rankA !== rankB) return rankA - rankB;

    return 0;
  });

  // C. Deduplicación inteligente por archivo/URL y Fusión de siglas
  function extractStreamKey(url) {
    if (!url) return '';
    try {
      const u = new URL(url);
      return u.pathname || url.split('?')[0];
    } catch (_) {
      return url.split('?')[0];
    }
  }

  const urlMap = new Map();
  for (const s of streams) {
    if (!s.url) continue;
    const key = extractStreamKey(s.url);
    if (!urlMap.has(key)) {
      urlMap.set(key, { primary: s, extraProviders: [] });
    } else {
      const entry = urlMap.get(key);
      if (s.provider && s.provider !== entry.primary.provider) {
        entry.extraProviders.push(s.provider);
      }
    }
  }

  const deduplicatedStreams = [];
  for (const { primary, extraProviders } of urlMap.values()) {
    deduplicatedStreams.push(appendProviderAcronyms(primary, extraProviders));
  }
  streams = deduplicatedStreams;

  // D. Límites numéricos: por proveedor, por idioma (Latino / Alemán) y total combinado
  const maxPerProvider = Math.max(1, parseInt(config.maxWebStreamsPerProvider, 10) || 6);
  const maxTotalWeb = Math.max(1, parseInt(config.maxTotalWebStreams, 10) || 25);
  const maxLat = (config.maxLatino !== null && config.maxLatino !== undefined && Number.isFinite(Number(config.maxLatino)))
    ? Math.max(0, parseInt(config.maxLatino, 10))
    : null;
  const maxDe = (config.maxAleman !== null && config.maxAleman !== undefined && Number.isFinite(Number(config.maxAleman)))
    ? Math.max(0, parseInt(config.maxAleman, 10))
    : null;

  const providerCounts = {};
  const finalStreams = [];
  let totalCount = 0;
  let latCount = 0;
  let deCount = 0;

  for (const s of streams) {
    s.name = isVercel ? 'TACIT ANIME' : 'TACIT CINEMA';

    // Advertencia en la tarjeta para servidores inestables (VOE)
    const isVoe = (s.server || '').toLowerCase() === 'voe' ||
                  isVoeServerUrl(s.url) ||
                  (s.title && s.title.toUpperCase().includes('VOE'));
    if (isVoe && s.title && !s.title.includes('⚠️')) {
      s.title = s.title.replace(/\bVOE\b/g, 'VOE ⚠️ (Puede fallar)');
    }

    const german = isGermanStream(s);
    if (german && maxDe !== null && deCount >= maxDe) continue;
    if (!german && maxLat !== null && latCount >= maxLat) continue;

    const prov = s.provider || 'web_other';
    providerCounts[prov] = (providerCounts[prov] || 0);

    if (totalCount < maxTotalWeb && providerCounts[prov] < maxPerProvider) {
      finalStreams.push(s);
      providerCounts[prov]++;
      totalCount++;
      if (german) deCount++;
      else latCount++;
    }
  }

  return finalStreams;
}

const builder = new addonBuilder(manifest);
builder.defineStreamHandler(async ({ type, id, config }) => {
  return resolveStreams(type, id, config);
});

module.exports = {
  manifest,
  addonInterface: builder.getInterface(),
  resolveStreams,
  parseConfig,
  DEFAULT_CONFIG
};
