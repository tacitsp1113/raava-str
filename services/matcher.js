const { cleanTitle } = require('./tmdb');

const STOPWORDS = new Set([
  'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'de', 'del', 'en', 'y', 'o', 'a', 'con', 'por', 'para', 'sin',
  'the', 'of', 'and', 'or', 'in', 'on', 'at', 'to', 'an', 'for', 'with', 'by'
]);

const WEB_NOISE_WORDS = new Set([
  'ver', 'online', 'gratis', 'hd', 'full', 'latino', 'castellano', 'espanol', 'subtitulado', 'sub', 'vose', 'audio',
  'pelicula', 'peliculas', 'serie', 'series', 'temporada', 'episodio', 'capitulo',
  'repelishd', 'cuevana', 'cinecalidad', 'pelisplus', 'seriesflix', 'hackstore', 'lamovie'
]);

const ROMAN_SEQUELS = new Set(['ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x']);
const SEQUEL_WORD_MAP = {
  dos: '2', two: '2', ii: '2',
  tres: '3', three: '3', iii: '3',
  cuatro: '4', four: '4', iv: '4',
  cinco: '5', five: '5', v: '5',
  seis: '6', six: '6', vi: '6'
};

/**
 * Normaliza palabras numéricas de secuela (ej. "Parte dos" / "Part Two" -> "2")
 */
function canonicalizeSequels(cleanedStr) {
  if (!cleanedStr || typeof cleanedStr !== 'string') return '';
  let out = cleanedStr.replace(/\b(?:parte|part)\s+(dos|two|tres|three|cuatro|four|cinco|five|seis|six|ii|iii|iv|v|vi|[2-9])\b/g, '$1');
  return out
    .split(' ')
    .filter(Boolean)
    .map(t => SEQUEL_WORD_MAP[t] || t)
    .join(' ');
}

/**
 * Extrae de forma universal la temporada y el episodio a partir de textos o URLs
 */
function parseSeasonEpisode(text = '', href = '') {
  const combined = `${text} ${href}`;

  const sPattern = combined.match(/\bS(\d{1,2})\s*[-xXEe_\s]\s*E?(\d{1,3})\b/i);
  if (sPattern) {
    return { season: parseInt(sPattern[1], 10), episode: parseInt(sPattern[2], 10) };
  }

  const xPattern = combined.match(/\b(\d{1,2})\s*[xX]\s*(\d{1,3})\b/);
  if (xPattern) {
    return { season: parseInt(xPattern[1], 10), episode: parseInt(xPattern[2], 10) };
  }

  const tPattern = combined.match(/\bT(\d{1,2})\s*[-xXEe_\s]\s*E?(\d{1,3})\b/i);
  if (tPattern) {
    return { season: parseInt(tPattern[1], 10), episode: parseInt(tPattern[2], 10) };
  }

  const longPattern = combined.match(/(?:temporada|season)\s*(\d{1,2})[\s\S]*?(?:episodio|capitulo|episode)\s*(\d{1,3})/i);
  if (longPattern) {
    return { season: parseInt(longPattern[1], 10), episode: parseInt(longPattern[2], 10) };
  }

  return null;
}

/**
 * Comprueba si un elemento de serie coincide con la temporada y episodio solicitados
 */
function matchEpisode(text = '', href = '', targetSeason, targetEpisode) {
  const parsed = parseSeasonEpisode(text, href);
  if (!parsed) return false;
  return parsed.season === parseInt(targetSeason, 10) && parsed.episode === parseInt(targetEpisode, 10);
}

/**
 * Extrae un año de 4 dígitos desde múltiples formatos de APIs/HTML
 */
function parseYearValue(val) {
  if (!val) return null;
  if (Array.isArray(val)) {
    for (const v of val) {
      const parsed = parseYearValue(v);
      if (parsed) return parsed;
    }
    return null;
  }
  const m = String(val).match(/\b(19\d\d|20\d\d)\b/);
  return m ? parseInt(m[1], 10) : null;
}

/**
 * Normaliza un título eliminando ruido web y años entre paréntesis para comparar tokens
 */
function stripTitleNoise(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/\(\s*(?:19\d\d|20\d\d)\s*\)/g, ' ')
    .replace(/\[\s*(?:19\d\d|20\d\d)\s*\]/g, ' ')
    .replace(/\b(?:ver|online|gratis|latino|castellano|subtitulado|vose|hd)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getSignificantTokens(cleanedStr) {
  if (!cleanedStr) return [];
  const all = cleanedStr.split(' ').filter(Boolean);
  const sig = all.filter(t => !STOPWORDS.has(t) && !WEB_NOISE_WORDS.has(t));
  return sig.length > 0 ? sig : all;
}

function getSequelTokens(cleanedStr) {
  if (!cleanedStr) return [];
  return cleanedStr
    .split(' ')
    .filter(t => /^\d+$/.test(t) || ROMAN_SEQUELS.has(t));
}

/**
 * Determina el tipo explícito del candidato ('series' | 'movie' | null)
 */
function detectItemType(item, itemHref) {
  const rawType = String(item.type || item.post_type || item.info?.type || '').toLowerCase();
  if (rawType === 'tv' || rawType === 'tvshows' || rawType === 'tvshow' || rawType === 'serie' || rawType === 'series' || rawType === 'animes' || rawType === 'anime') {
    return 'series';
  }
  if (rawType === 'movie' || rawType === 'movies' || rawType === 'pelicula' || rawType === 'peliculas') {
    return 'movie';
  }

  if (item.isSeries === true) return 'series';
  if (item.isSeries === false && itemHref && !itemHref.includes('-temporada-')) return 'movie';

  if (
    itemHref.includes('/serie/') ||
    itemHref.includes('/series/') ||
    itemHref.includes('/ver-serie/') ||
    itemHref.includes('/series-online/') ||
    itemHref.includes('/tv/') ||
    itemHref.includes('-temporada-') ||
    itemHref.includes('/anime/')
  ) {
    return 'series';
  }

  if (
    itemHref.includes('/pelicula/') ||
    itemHref.includes('/peliculas/') ||
    itemHref.includes('/ver-pelicula/') ||
    itemHref.includes('/peliculas-online/') ||
    itemHref.includes('/movie/')
  ) {
    return 'movie';
  }

  return null;
}

/**
 * Evalúa qué tan bien coincide un título candidato con un título objetivo
 */
function scoreTitlePair(candCleaned, targetCleaned, candYear, targetYear, targetAllTokens) {
  if (!candCleaned || !targetCleaned) return -1;

  const candNorm = canonicalizeSequels(candCleaned);
  const targetNorm = canonicalizeSequels(targetCleaned);

  if (candNorm === targetNorm) {
    return 100;
  }

  const candTokens = getSignificantTokens(candNorm);
  const targetTokens = getSignificantTokens(targetNorm);
  if (candTokens.length === 0 || targetTokens.length === 0) return -1;

  // Verificar números de secuela o año dentro del título (ej. 2, 3, 2049, 2099, II)
  const candSeq = getSequelTokens(candNorm);
  const targetSeqSet = new Set(getSequelTokens(targetNorm));
  for (const num of candSeq) {
    if (targetSeqSet.has(num) || targetAllTokens.has(num)) continue;
    // Si el número coincide con el año de lanzamiento del candidato o del objetivo, no es secuela conflictiva
    if ((candYear && num === String(candYear)) || (targetYear && num === String(targetYear))) continue;
    return -1;
  }

  // También si el objetivo tiene un número de secuela explícito (ej. "Blade Runner 2049") y el candidato no lo trae
  for (const tNum of targetSeqSet) {
    if (!candSeq.includes(tNum) && tNum !== String(targetYear)) {
      return -1;
    }
  }

  const candSet = new Set(candTokens);
  const targetSet = new Set(targetTokens);

  let matchedTarget = 0;
  for (const t of targetTokens) {
    if (candSet.has(t)) matchedTarget++;
  }

  let matchedCand = 0;
  for (const c of candTokens) {
    if (targetSet.has(c)) matchedCand++;
  }

  const targetCov = matchedTarget / targetTokens.length;
  const candCov = matchedCand / candTokens.length;
  const exactYearMatch = Boolean(candYear && targetYear && Math.abs(candYear - targetYear) <= 1);

  if (targetCov < 0.75) {
    // Excepción controlada: títulos abreviados como "Avatar" (2005) para "Avatar: La leyenda de Aang" (2005)
    const isShortExactMatch = targetCov >= 0.45 && candCov === 1 && exactYearMatch && targetTokens.length <= 4;
    if (!isShortExactMatch) return -1;
  }

  if (candCov < 0.45 && !exactYearMatch) {
    return -1;
  }

  let score = Math.round(targetCov * 60 + candCov * 25);
  if (candCleaned.startsWith(targetCleaned) || targetCleaned.startsWith(candCleaned)) {
    score += 10;
  }
  return score;
}

/**
 * Sistema Universal de Comparación y Clasificación de Candidatos (Score & Ranking)
 * Filtra contradicciones de tipo, año y secuelas, y descarta candidatos por debajo del umbral.
 */
function rankCandidates(candidates, media, isSeries = false) {
  if (!Array.isArray(candidates) || candidates.length === 0) return [];

  const targetClean = canonicalizeSequels(media.cleanTitle || cleanTitle(media.title || ''));
  const targetOriginalClean = canonicalizeSequels(media.cleanOriginalTitle || cleanTitle(media.originalTitle || ''));
  const targetYear = media.year ? parseInt(media.year, 10) : null;

  const targetAllTokens = new Set([
    ...getSignificantTokens(targetClean),
    ...getSignificantTokens(targetOriginalClean)
  ]);

  const targetTitles = [targetClean, targetOriginalClean].filter(Boolean);
  const minTargetSigLen = targetTitles.length > 0
    ? Math.max(...targetTitles.map(t => getSignificantTokens(t).length))
    : 0;
  const targetSeqUnion = new Set(targetTitles.flatMap(t => getSequelTokens(t)));
  const scored = [];

  for (const item of candidates) {
    if (!item) continue;
    const itemHref = (item.href || item.url || item.link || item.slug || '').toLowerCase();

    // 1. Filtro estricto por tipo si el sitio lo especifica claramente
    const itemType = detectItemType(item, itemHref);
    if (isSeries && itemType === 'movie') continue;
    if (!isSeries && itemType === 'series') continue;

    // 2. Extracción unificada de año (soporta APIs con release_date/release/years y títulos con (YYYY))
    const rawTitle = item.title || item.name || '';
    const rawOriginalTitle = item.original_title || item.originalTitle || item.info?.original_title || '';

    let itemYear =
      parseYearValue(item.year) ||
      parseYearValue(item.release_date) ||
      parseYearValue(item.release) ||
      parseYearValue(item.info?.release) ||
      parseYearValue(item.years);

    if (!itemYear) {
      const parenMatch = rawTitle.match(/[\(\[]\s*(19\d\d|20\d\d)\s*[\)\]]/);
      const slugYearMatch = itemHref.match(/-(19\d\d|20\d\d)(?:-repelishd|\/|$)/);
      if (parenMatch) {
        itemYear = parseInt(parenMatch[1], 10);
      } else if (slugYearMatch) {
        const slugYr = slugYearMatch[1];
        const cleanedRaw = cleanTitle(rawTitle);
        // Solo usar el año del slug como año de estreno si no forma parte del propio título (ej. Blade Runner 2049, Wonder Woman 1984)
        if (!cleanedRaw.endsWith(` ${slugYr}`) && cleanedRaw !== slugYr && !targetAllTokens.has(slugYr)) {
          itemYear = parseInt(slugYr, 10);
        }
      }
    }

    // Descartar remakes / entregas de otra época cuando ambos años están presentes
    if (targetYear && itemYear) {
      const yearDiff = Math.abs(itemYear - targetYear);
      if (yearDiff >= 3) continue;
    }

    // 3. Evaluar similitud de título contra title y originalTitle
    const candTitles = [
      cleanTitle(stripTitleNoise(rawTitle)),
      cleanTitle(stripTitleNoise(rawOriginalTitle))
    ].filter(Boolean);

    let bestTitleScore = -1;
    for (const cTitle of candTitles) {
      for (const tTitle of targetTitles) {
        const s = scoreTitlePair(cTitle, tTitle, itemYear, targetYear, targetAllTokens);
        if (s > bestTitleScore) bestTitleScore = s;
      }
      // Soporte controlado para títulos híbridos ES/EN (ej. "Dune: Parte dos" vs "Duna: Parte dos" / "Dune: Part Two")
      if (bestTitleScore < 45 && targetTitles.length > 1) {
        const cNorm = canonicalizeSequels(cTitle);
        const cTokens = getSignificantTokens(cNorm);
        const cSeq = getSequelTokens(cNorm);
        const seqOk = cSeq.every(n => targetSeqUnion.has(n) || targetAllTokens.has(n) || (itemYear && n === String(itemYear)) || (targetYear && n === String(targetYear)))
          && [...targetSeqUnion].every(tNum => cSeq.includes(tNum) || tNum === String(targetYear));
        if (seqOk && cTokens.length >= Math.max(2, minTargetSigLen)) {
          const allInUnion = cTokens.every(tok => targetAllTokens.has(tok));
          if (allInUnion) {
            bestTitleScore = Math.max(bestTitleScore, 80);
          }
        }
      }
    }

    if (bestTitleScore < 45) continue;

    let totalScore = bestTitleScore;
    if ((isSeries && itemType === 'series') || (!isSeries && itemType === 'movie')) {
      totalScore += 20;
    }
    if (targetYear && itemYear) {
      const diff = Math.abs(itemYear - targetYear);
      if (diff === 0) totalScore += 50;
      else if (diff === 1) totalScore += 30;
      else if (diff === 2) totalScore += 5;
    }

    scored.push({ item, score: totalScore });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map(s => s.item);
}

/**
 * Genera una lista corta y ordenada de consultas seguras para los buscadores web.
 * Limpia separadores como ':' desde el inicio para evitar búsquedas fallidas redundantes.
 */
function extractSearchQueries(media) {
  const queries = [];
  const add = (q) => {
    if (!q || typeof q !== 'string') return;
    const trimmed = q.replace(/\s+/g, ' ').trim();
    if (trimmed.length >= 2 && !queries.some(x => x.toLowerCase() === trimmed.toLowerCase())) {
      queries.push(trimmed);
    }
  };

  const title = media.title || '';
  const origTitle = media.originalTitle || '';

  const stripSep = (s) => s.replace(/[:]/g, ' ').replace(/\s+-\s+/g, ' ').replace(/\s+/g, ' ').trim();

  // 1. Título completo sin separadores problemáticos (ej. "Blade Runner Black Lotus")
  add(stripSep(title));
  if (origTitle) {
    add(stripSep(origTitle));
  }

  // 2. Fallback al título principal antes de ':' o ' - ' (tanto traducido como original)
  if (title.includes(':')) {
    add(title.split(':')[0]);
  } else if (title.includes(' - ')) {
    add(title.split(' - ')[0]);
  }

  if (origTitle && origTitle.includes(':')) {
    add(origTitle.split(':')[0]);
  } else if (origTitle && origTitle.includes(' - ')) {
    add(origTitle.split(' - ')[0]);
  }

  // 3. Variante numérica compacta de secuela (ej. "Dune: Part Two" -> "Dune 2")
  const canonOrig = canonicalizeSequels(cleanTitle(origTitle));
  if (canonOrig && canonOrig !== cleanTitle(stripSep(origTitle))) {
    add(canonOrig);
  }

  return queries.slice(0, 5);
}

/**
 * Ejecuta búsquedas en orden y solo se detiene cuando encuentra candidatos aprobados por rankCandidates.
 */
async function searchAndMatch(media, isSeries, searchFn) {
  const queries = extractSearchQueries(media);
  for (const q of queries) {
    const rawResults = await searchFn(q);
    if (!Array.isArray(rawResults) || rawResults.length === 0) continue;
    const ranked = rankCandidates(rawResults, media, isSeries);
    if (ranked.length > 0) return ranked;
  }
  return [];
}

module.exports = {
  rankCandidates,
  parseSeasonEpisode,
  matchEpisode,
  extractSearchQueries,
  searchAndMatch
};
