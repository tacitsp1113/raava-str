const { cleanTitle } = require('./tmdb');

/**
 * Extrae de forma universal la temporada y el episodio a partir de textos o URLs
 * Soporta todas las variantes de los webmasters:
 * - "1x13", "1X13"
 * - "S1-E13", "s1-e13", "s1e13", "S01E13"
 * - "T1 E13", "t1-e13", "T1E13"
 * - "Temporada 1 Episodio 13", "Capitulo 13"
 * - URLs tipo: ".../avatar-1x13/", ".../tmdb-284833-s1-e13/", ".../temporada-1-episodio-13"
 * 
 * @param {string} text - Texto del elemento HTML (ej. "S1-E13 Episodio 13")
 * @param {string} href - Enlace URL opcional (ej. "https://.../s1-e13/")
 * @returns {{ season: number, episode: number } | null}
 */
function parseSeasonEpisode(text = '', href = '') {
  const combined = `${text} ${href}`;

  // 1. Patrón S01-E13, s1e13, S1 E13, S1-E13
  const sPattern = combined.match(/\bS(\d{1,2})\s*[-xXEe_\s]\s*E?(\d{1,3})\b/i);
  if (sPattern) {
    return { season: parseInt(sPattern[1], 10), episode: parseInt(sPattern[2], 10) };
  }

  // 2. Patrón clásico 1x13, 01x13
  const xPattern = combined.match(/\b(\d{1,2})\s*[xX]\s*(\d{1,3})\b/);
  if (xPattern) {
    return { season: parseInt(xPattern[1], 10), episode: parseInt(xPattern[2], 10) };
  }

  // 3. Patrón T1E13, T1-E13, t1e13
  const tPattern = combined.match(/\bT(\d{1,2})\s*[-xXEe_\s]\s*E?(\d{1,3})\b/i);
  if (tPattern) {
    return { season: parseInt(tPattern[1], 10), episode: parseInt(tPattern[2], 10) };
  }

  // 4. Patrón largo: "Temporada 1 ... Episodio 13" o "season 1 ... episode 13"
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
 * Sistema Universal de Comparación y Clasificación de Candidatos (Score & Ranking)
 * Evalúa candidatos en memoria (0.01ms) asignando puntajes matemáticos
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
        score -= 35;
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
      score += 60;
    } else if (cleanCandidate.startsWith(targetClean) || targetClean.startsWith(cleanCandidate)) {
      score += 35;
    } else if (cleanCandidate.includes(targetClean) || targetClean.includes(cleanCandidate)) {
      score += 20;
    } else if (targetOriginalClean && (cleanCandidate.includes(targetOriginalClean) || targetOriginalClean.includes(cleanCandidate))) {
      score += 15;
    }

    // 3. Discriminador de Año estricto (Evita confundir remakes)
    let itemYear = item.year ? parseInt(item.year, 10) : null;
    if (!itemYear) {
      const yearMatch = rawTitle.match(/\b(19\d\d|20\d\d)\b/) || itemHref.match(/-(19\d\d|20\d\d)(?:-|\/|$)/);
      if (yearMatch) itemYear = parseInt(yearMatch[1], 10);
    }

    if (targetYear && itemYear) {
      const yearDiff = Math.abs(itemYear - targetYear);
      if (yearDiff === 0) {
        score += 50;
      } else if (yearDiff === 1) {
        score += 30;
      } else if (yearDiff >= 3) {
        score -= 60; // Penalización severa por remake (ej. Avatar 2005 vs 2024)
      }
    }

    return { item, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.map(s => s.item);
}

/**
 * Genera una lista ordenada de variantes de búsqueda seguras para los buscadores web.
 * Evita fallos comunes en WordPress y APIs cuando los títulos tienen dos puntos, guiones o subtítulos largos.
 * 
 * @param {object} media - Objeto media ({ title, originalTitle, cleanTitle })
 * @returns {Array<string>} Lista de consultas ordenadas por prioridad
 */
function extractSearchQueries(media) {
  const queries = [];
  const add = (q) => {
    if (!q || typeof q !== 'string') return;
    const trimmed = q.trim();
    if (trimmed.length >= 2 && !queries.includes(trimmed)) {
      queries.push(trimmed);
    }
  };

  const title = media.title || '';
  const origTitle = media.originalTitle || '';

  // 1. Título completo
  add(title);
  if (origTitle && origTitle !== title) {
    add(origTitle);
  }

  // 2. Si tiene separadores tipo ':' o '-', extraer la parte principal
  if (title.includes(':')) {
    const parts = title.split(':');
    add(parts[0]);
    if (parts[1]) add(parts[1]);
  } else if (title.includes(' - ')) {
    const parts = title.split(' - ');
    add(parts[0]);
  }

  if (origTitle && origTitle.includes(':')) {
    const parts = origTitle.split(':');
    add(parts[0]);
  }

  // 3. Título limpio
  if (media.cleanTitle && media.cleanTitle !== title.toLowerCase()) {
    add(media.cleanTitle);
  }

  return queries;
}

module.exports = {
  rankCandidates,
  parseSeasonEpisode,
  matchEpisode,
  extractSearchQueries
};
