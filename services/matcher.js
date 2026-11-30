const { cleanTitle } = require('./tmdb');

/**
 * Sistema Universal de Comparación y Clasificación de Candidatos (Score & Ranking)
 * Evalúa candidatos en memoria (0.01ms) asignando puntajes matemáticos por:
 * 1. Coincidencia exacta de título limpio (Español y Original en inglés)
 * 2. Discriminador de Año estricto (Evita confundir remakes, reestrenos y adaptaciones)
 * 3. Coincidencia de tipo (Película vs Serie)
 * 
 * @param {Array<object>} candidates - Lista de resultados devueltos por la web
 * @param {object} media - Objeto con metadata { title, originalTitle, year, cleanTitle, cleanOriginalTitle }
 * @param {boolean} isSeries - true si es serie, false si es película
 * @returns {Array<object>} Lista de candidatos ordenados de mayor a menor puntuación
 */
function rankCandidates(candidates, media, isSeries = false) {
  if (!Array.isArray(candidates) || candidates.length === 0) return [];

  const targetClean = media.cleanTitle || cleanTitle(media.title || '');
  const targetOriginalClean = media.cleanOriginalTitle || cleanTitle(media.originalTitle || '');
  const targetYear = media.year ? parseInt(media.year, 10) : null;

  const scored = candidates.map(item => {
    let score = 0;
    const rawTitle = item.title || item.name || '';
    const cleanCandidate = cleanTitle(rawTitle);
    const itemHref = (item.href || item.url || item.slug || '').toLowerCase();

    // 1. Coincidencia de tipo en URL/slug
    if (isSeries) {
      if (itemHref.includes('/serie/') || itemHref.includes('/tv/') || itemHref.includes('/series/')) {
        score += 25;
      } else if (itemHref.includes('/pelicula/') || itemHref.includes('/movie/')) {
        score -= 35; // Penalizar fuertemente si se busca serie y la URL dice película
      }
    } else {
      if (itemHref.includes('/pelicula/') || itemHref.includes('/movie/') || itemHref.includes('/ver-pelicula/')) {
        score += 25;
      } else if (itemHref.includes('/serie/') || itemHref.includes('/tv/')) {
        score -= 35;
      }
    }

    // 2. Coincidencia de Título
    if (cleanCandidate === targetClean || cleanCandidate === targetOriginalClean) {
      score += 60; // Coincidencia exacta de nombre
    } else if (cleanCandidate.startsWith(targetClean) || targetClean.startsWith(cleanCandidate)) {
      score += 35;
    } else if (cleanCandidate.includes(targetClean) || targetClean.includes(cleanCandidate)) {
      score += 20;
    } else if (targetOriginalClean && (cleanCandidate.includes(targetOriginalClean) || targetOriginalClean.includes(cleanCandidate))) {
      score += 15;
    }

    // 3. Discriminador de Año (El juez definitivo para remakes)
    // Intentar extraer el año del item (o del texto del título si viene como (2005))
    let itemYear = item.year ? parseInt(item.year, 10) : null;
    if (!itemYear) {
      const yearMatch = rawTitle.match(/\b(19\d\d|20\d\d)\b/) || itemHref.match(/-(19\d\d|20\d\d)(?:-|\/|$)/);
      if (yearMatch) itemYear = parseInt(yearMatch[1], 10);
    }

    if (targetYear && itemYear) {
      const yearDiff = Math.abs(itemYear - targetYear);
      if (yearDiff === 0) {
        score += 50; // ¡Año exacto!
      } else if (yearDiff === 1) {
        score += 30; // Margen de 1 año (común entre estreno en cine y digital)
      } else if (yearDiff >= 3) {
        score -= 60; // Penalización severa por remake (ej. Avatar 2005 vs 2024 = 19 años de diferencia)
      }
    }

    return {
      item,
      score,
      diagnostics: {
        rawTitle,
        cleanCandidate,
        itemYear,
        targetYear,
        score
      }
    };
  });

  // Ordenar de mayor a menor puntuación
  scored.sort((a, b) => b.score - a.score);

  return scored.map(s => s.item);
}

module.exports = {
  rankCandidates
};
