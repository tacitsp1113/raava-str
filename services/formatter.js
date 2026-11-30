/**
 * Formateador Universal de Streams para Stremio
 * Estandariza códec, bandera de idioma, calidad y badges en todas las fuentes
 */

function formatLanguage(lang = '') {
  const l = (lang || '').toLowerCase();
  if (l.includes('lat') || l.includes('mex') || l.includes('dual')) return '🇲🇽 Español Latino';
  if (l.includes('cast') || l.includes('esp')) return '🇪🇸 Castellano';
  if (l.includes('sub') || l.includes('vose') || l.includes('eng') || l.includes('ing')) return '🌐 Subtitulado';
  return '🇲🇽 Español Latino';
}

function normalizeQuality(rawQuality = '') {
  const q = String(rawQuality || '').toLowerCase();
  if (q.includes('4k') || q.includes('2160')) return '4k';
  if (q.includes('1080')) return '1080p';
  if (q.includes('720')) return '720p';
  if (q.includes('480') || q.includes('sd')) return '480p';
  return '1080p';
}

/**
 * Genera el objeto Stream con el estándar visual de TACIT STR
 */
function buildStreamObject({
  provider,
  serverName,
  url,
  quality = '1080p',
  language = 'latino',
  season = null,
  episode = null,
  headers = null,
  subtitles = [],
  serverTier = null,
  size = null
}) {
  const qualityKey = normalizeQuality(quality);
  const qBadge = qualityKey.toUpperCase();
  const codec = qualityKey === '4k' ? 'HEVC · HDR' : 'H.264 · SDR';
  const cleanLang = formatLanguage(language);
  const provTag = provider.charAt(0).toUpperCase() + provider.slice(1);
  const epTag = (season && episode) ? ` · T${season}E${episode}` : '';
  const sizeTag = size ? `\n📦 ${size}` : '';

  const isVoe = serverName && serverName.toLowerCase().includes('voe');
  const tier = serverTier !== null ? serverTier : (isVoe ? 2 : 1);
  const srvLabel = isVoe ? `${serverName} ⚠️ (Puede fallar)` : serverName;

  const line1 = `🎬 ${qBadge} · ${codec} · ${srvLabel}`;
  const line2 = cleanLang;
  const line3 = `⚡ ${provTag}${epTag}${sizeTag}`;

  const reqHeaders = (headers && Object.keys(headers).length > 0) ? headers : null;

  return {
    provider,
    server: serverName,
    serverTier: tier,
    isDirect: true,
    qualityKey,
    seeders: 999,
    name: 'TACIT STR · WEB',
    title: `${line1}\n${line2}\n${line3}`,
    url,
    headers: reqHeaders || undefined,
    subtitles: (subtitles || []).map(s => ({
      id: s.lang || s.id || 'sub',
      url: s.url,
      lang: (s.lang === 'spa' || s.lang === 'es') ? 'Spanish' : 'English'
    })),
    behaviorHints: reqHeaders ? {
      proxyHeaders: {
        request: reqHeaders
      },
      notWebReady: true
    } : undefined
  };
}

module.exports = {
  buildStreamObject,
  normalizeQuality,
  formatLanguage
};
