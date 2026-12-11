const axios = require('axios');
const { cleanTitle } = require('./tmdb');
const { resolveEmbed } = require('./extractors');
const { buildStreamObject } = require('./formatter');

const TMDB_KEY = process.env.TMDB_KEY || '15d2ea6d0dc1d476efbca3eba2b9bbfb';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const richCache = new Map();

const ROMANOS = { ii: 2, iii: 3, iv: 4, v: 5, vi: 6 };
const RELLENO = new Set(['ver', 'online', 'gratis', 'latino', 'castellano', 'subtitulado', 'espanol', 'audio', 'hd', 'full', 'completa', 'pelicula', 'serie']);
const VACIAS = new Set(['the', 'and', 'of', 'a', 'el', 'la', 'los', 'las', 'de', 'del', 'y', 'en', 'un', 'una']);

/**
 * Fetches extended TMDB metadata (es-MX + en-US + alternative_titles + season episode counts)
 * cached in memory across all anime/dorama/donghua providers.
 */
async function getRichTmdbDetails(tmdbId, mediaType = 'tv') {
  const tipo = mediaType === 'movie' ? 'movie' : 'tv';
  let id = String(tmdbId || '').trim().replace(/^tmdb:/i, '');
  if (!id) return null;

  const cacheKey = `${tipo}:${id}`;
  if (richCache.has(cacheKey)) return richCache.get(cacheKey);

  try {
    if (/^tt\d+$/i.test(id)) {
      const f = await axios.get(`https://api.themoviedb.org/3/find/${id}?api_key=${TMDB_KEY}&external_source=imdb_id`, { timeout: 6000 });
      const resArr = tipo === 'movie' ? f.data?.movie_results : f.data?.tv_results;
      if (!resArr || !resArr[0]) return null;
      id = String(resArr[0].id);
    }

    const base = `https://api.themoviedb.org/3/${tipo}/${id}?api_key=${TMDB_KEY}`;
    const [esRes, enRes] = await Promise.all([
      axios.get(`${base}&language=es-MX&append_to_response=external_ids,alternative_titles`, { timeout: 6000 }).catch(() => null),
      axios.get(`${base}&language=en-US`, { timeout: 6000 }).catch(() => null)
    ]);

    const a = esRes?.data || {};
    const b = enRes?.data || {};
    if (!a.id && !b.id) return null;

    const details = {
      id: String(a.id || b.id || id),
      type: tipo,
      titulo: a.title || a.name || b.title || b.name || '',
      ingles: b.title || b.name || '',
      original: a.original_title || a.original_name || b.original_title || b.original_name || '',
      anio: String(a.release_date || a.first_air_date || b.release_date || b.first_air_date || '').slice(0, 4),
      imdb: a.external_ids?.imdb_id || a.imdb_id || b.imdb_id || '',
      alternos: (a.alternative_titles?.results || a.alternative_titles?.titles || []).map((x) => ({
        pais: x.iso_3166_1 || '',
        titulo: x.title || ''
      })),
      temporadas: (a.seasons || b.seasons || []).map((x) => ({
        numero: Number(x.season_number),
        episodios: Number(x.episode_count) || 0
      }))
    };

    if (richCache.size >= 300) {
      const firstKey = richCache.keys().next().value;
      if (firstKey !== undefined) richCache.delete(firstKey);
    }
    richCache.set(cacheKey, details);
    return details;
  } catch (_) {
    return null;
  }
}

function isLatinChars(t) {
  const s = String(t || '').trim();
  if (!s) return false;
  return s.replace(/[^\u0000-\u024f]/g, '').length >= s.length * 0.8;
}

function getAnimeQueries(datos) {
  const alternos = datos.alternos || [];
  const orden = [
    ...alternos.filter((x) => ['JP', 'CN', 'KR'].includes(x.pais)).map((x) => x.titulo),
    datos.original,
    datos.ingles,
    datos.titulo,
    ...alternos.filter((x) => ['US', 'GB', 'MX', 'ES'].includes(x.pais)).map((x) => x.titulo)
  ];
  const seen = new Set();
  return orden.filter((t) => {
    const n = cleanTitle(t);
    if (!n || !isLatinChars(t) || seen.has(n)) return false;
    seen.add(n);
    return true;
  }).slice(0, 4);
}

function getAllTitleCandidates(datos) {
  const seen = new Set();
  return [datos.titulo, datos.ingles, datos.original].filter((t) => {
    const n = cleanTitle(t);
    if (!n || seen.has(n)) return false;
    seen.add(n);
    return true;
  });
}

function stripNoise(t) {
  const n = cleanTitle(String(t || '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' '));
  const clean = n.split(' ').filter((p) => !RELLENO.has(p)).join(' ');
  return clean || n;
}

function similarity(a, b) {
  const x = stripNoise(a);
  const y = stripNoise(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  const contains = ` ${long} `.includes(` ${short} `) ? 0.6 + (0.4 * short.length) / long.length : 0;
  const px = new Set(x.split(' ').filter((p) => !VACIAS.has(p)));
  const py = new Set(y.split(' ').filter((p) => !VACIAS.has(p)));
  let common = 0;
  for (const p of px) if (py.has(p)) common++;
  const words = px.size && py.size ? common / Math.max(px.size, py.size) : 0;
  return Math.max(contains, words);
}

function detectAudioLabel(text = '') {
  const s = cleanTitle(text);
  if (!s) return '';
  if (/latino|\blat\b|latam|mexic|\bmx\b|419|doblaje latino/.test(s)) return 'latino';
  if (/castellano|espana|\bcast\b|\besp\b|\bes es\b/.test(s)) return 'castellano';
  if (/subtitulad|\bvose\b|\bsub\b|\bsubs\b|\bvo\b|japones|ingles|english|original/.test(s)) return 'subtitulado';
  return '';
}

function detectAnimeSeason(name) {
  const s = cleanTitle(name);
  const m =
    s.match(/(?:season|temporada|part|parte|cour)\s*(\d+)/) ||
    s.match(/\b(\d+)(?:st|nd|rd|th)\s+season/) ||
    s.match(/\s(\d{1,2})$/);
  if (m) return Number(m[1]);
  const r = s.match(/\b(ii|iii|iv|v|vi)$/);
  return r ? ROMANOS[r[1]] : 1;
}

function stripAnimeBase(name) {
  return cleanTitle(name)
    .replace(/\b(?:audio\s+)?(?:latino|castellano|doblaje|sub\s+espanol|espanol)\b/g, ' ')
    .replace(/(?:season|temporada|part|parte|cour)\s*\d+/g, ' ')
    .replace(/\b\d+(?:st|nd|rd|th)\s+season/g, ' ')
    .replace(/\s\d{1,2}$/, ' ')
    .replace(/\b(?:ii|iii|iv|v|vi)$/, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getAbsoluteEpisode(datos, season, episode) {
  if (season <= 1) return episode;
  const prev = (datos.temporadas || []).filter((t) => t.numero >= 1 && t.numero < season);
  if (prev.length < season - 1) return 0;
  return prev.reduce((sum, t) => sum + t.episodios, 0) + episode;
}

async function selectAnimeGroups(searchFn, datos, tipo, season, episode) {
  const absEp = tipo === 'tv' ? getAbsoluteEpisode(datos, season, episode) : 1;
  const bestByAudio = {};

  for (const q of getAnimeQueries(datos)) {
    const results = await searchFn(q).catch(() => []);
    for (const r of results || []) {
      if (!r || !r.url || !r.nombre) continue;
      const audio = r.audio || detectAudioLabel(r.nombre) || 'subtitulado';
      const noDub = cleanTitle(r.nombre)
        .replace(/\b(?:audio\s+)?(?:latino|castellano|doblaje|sub\s+espanol|espanol)\b/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const exact = [q, datos.titulo, datos.ingles].some((t) => t && cleanTitle(t) === noDub);
      const pts = exact
        ? 1
        : Math.max(
            similarity(stripAnimeBase(r.nombre), q),
            similarity(stripAnimeBase(r.nombre), datos.titulo),
            similarity(stripAnimeBase(r.nombre), datos.ingles)
          );
      if (pts < 0.8) continue;

      const itsSeason = exact ? 1 : detectAnimeSeason(r.nombre);
      let epNumber = 0;
      let bonus = 0;
      if (tipo === 'movie') {
        epNumber = 1;
        bonus = /pelicula|movie|film/.test(cleanTitle(r.nombre)) ? 0.1 : 0;
      } else if (itsSeason === season) {
        epNumber = episode;
        bonus = 0.2;
      } else if (itsSeason === 1 && season > 1 && absEp) {
        epNumber = absEp;
      }
      if (!epNumber) continue;

      const total = pts + bonus;
      const group = bestByAudio[audio] || (bestByAudio[audio] = []);
      if (!group.some((x) => x.url === r.url)) {
        group.push({ url: r.url, audio, numero: epNumber, total });
      }
    }
    const sub = bestByAudio.subtitulado;
    if (sub && sub.some((x) => x.total >= 1.2) && bestByAudio.latino) break;
  }

  return Object.values(bestByAudio).map((group) => group.sort((a, b) => b.total - a.total).slice(0, 3));
}

function decodeBase64Safe(str) {
  try {
    return Buffer.from(String(str || '').replace(/\s+/g, ''), 'base64').toString('utf8');
  } catch (_) {
    return '';
  }
}

function decodeHtmlEntities(str = '') {
  return String(str)
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function stripTags(html = '') {
  return decodeHtmlEntities(String(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

function toAbsoluteUrl(url, base) {
  try {
    return new URL(url, base).href;
  } catch (_) {
    return '';
  }
}

async function resolveAndFormatLinks(links, { providerId, season, episode, allowOkRu = false, allowVoe = true, maxStreams = 6 }) {
  const seenUrls = new Set();
  const resolvedList = await Promise.all(
    links.slice(0, 12).map(async (item) => {
      if (!item || !item.url) return null;
      const lang = item.audio || 'subtitulado';
      if (item.directo) {
        return {
          serverName: item.servidor || 'Directo',
          url: item.url,
          quality: item.calidad || '720p',
          language: lang,
          headers: item.headers || { 'User-Agent': USER_AGENT },
          serverTier: 1
        };
      }
      const res = await resolveEmbed(item.url, {
        referer: item.referer || '',
        allowOkRu,
        allowVoe,
        timeoutMs: 7500
      });
      if (!res || !res.url) return null;
      return { ...res, language: lang };
    })
  );

  const out = [];
  for (const r of resolvedList) {
    if (!r || !r.url || seenUrls.has(r.url)) continue;
    seenUrls.add(r.url);
    out.push(
      buildStreamObject({
        provider: providerId,
        serverName: r.serverName,
        url: r.url,
        quality: r.quality || '720p',
        language: r.language,
        season,
        episode,
        headers: r.headers,
        serverTier: r.serverTier || 1,
        subtitles: r.subtitles || []
      })
    );
    if (out.length >= maxStreams) break;
  }
  return out;
}

async function runAnimeSiteFlow(site, tmdbId, mediaType, season, episode) {
  try {
    const tipo = mediaType === 'movie' ? 'movie' : 'tv';
    const datos = await getRichTmdbDetails(tmdbId, tipo);
    if (!datos) return [];

    const sNum = tipo === 'tv' ? Number(season) || 1 : null;
    const eNum = tipo === 'tv' ? Number(episode) || 1 : null;
    const groups = await selectAnimeGroups(site.buscar, datos, tipo, sNum || 1, eNum || 1);
    if (!groups.length) return [];

    const linkGroups = await Promise.all(
      groups.map(async (group) => {
        for (const cand of group) {
          const page = await site.episodio(cand.url, cand.numero).catch(() => null);
          if (!page) continue;
          const found = await site.enlaces(page).catch(() => []);
          if (found && found.length) {
            return found.map((e) => ({
              referer: page,
              ...e,
              audio: e.audio || cand.audio
            }));
          }
        }
        return [];
      })
    );

    const flatLinks = [].concat(...linkGroups);
    if (!flatLinks.length) return [];

    return await resolveAndFormatLinks(flatLinks, {
      providerId: site.providerId,
      season: sNum,
      episode: eNum,
      allowOkRu: Boolean(site.allowOkRu),
      allowVoe: site.allowVoe !== false,
      maxStreams: site.maxStreams || 6
    });
  } catch (_) {
    return [];
  }
}

module.exports = {
  USER_AGENT,
  getRichTmdbDetails,
  getAnimeQueries,
  getAllTitleCandidates,
  similarity,
  detectAudioLabel,
  decodeBase64Safe,
  decodeHtmlEntities,
  stripTags,
  toAbsoluteUrl,
  resolveAndFormatLinks,
  runAnimeSiteFlow
};
