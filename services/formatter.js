/**
 * Formateador Universal de Streams para Stremio
 * Estandariza códec, bandera de idioma, calidad y badges en todas las fuentes
 */

function formatLanguage(lang = '') {
  const l = (lang || '').toLowerCase();
  if (l.includes('deu') || l.includes('ger') || l.includes('alem')) return '🇩🇪 Deutsch';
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
  if (q.includes('360')) return '360p';
  return '1080p';
}

/**
 * Updates a stream's qualityKey and title header badge to match an inspected real quality.
 */
function updateStreamQualityBadge(stream, realQuality) {
  if (!stream || !realQuality) return stream;
  const qKey = normalizeQuality(realQuality);
  const qBadge = qKey.toUpperCase();
  const codec = qKey === '4k' ? 'HEVC · HDR' : 'H.264 · SDR';
  stream.qualityKey = qKey;

  if (stream.title) {
    const lines = String(stream.title).split('\n');
    const srvMatch = lines[0].match(/·\s*(?:HEVC\s*·\s*HDR|H\.264\s*·\s*SDR)\s*·\s*(.+)$/i);
    if (srvMatch) {
      lines[0] = `🎬 ${qBadge} · ${codec} · ${srvMatch[1].trim()}`;
    } else {
      lines[0] = lines[0].replace(/\b(?:4K|2160P|1080P|720P|480P|360P)\b/i, qBadge);
    }
    stream.title = lines.join('\n');
  }
  return stream;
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

const PROVIDER_ACRONYMS = {
  pelispanda: 'PP',
  cinecalidad: 'CC',
  cuevana: 'CV',
  hackstore: 'HS',
  repelishd: 'RH',
  seriesflix: 'SF',
  pelispedia: 'PD',
  seriesmetro: 'SM',
  allcalidad: 'AC',
  pelishax: 'PH',
  lamovie: 'LM',
  pelisplus: 'PL',
  lacartoons: 'LC',
  tioanime: 'TA',
  allpeliculasse: 'AP',
  doramasflix: 'DF',
  doramasyt: 'DY',
  mundodonghua: 'MD',
  reydonghua: 'RD',
  donghualife: 'DL',
  jkanime: 'JK',
  latanime: 'LA',
  katanime: 'KA',
  animejl: 'AJ',
  monoschinos: 'MC',
  henaojara: 'HJ',
  animeav1: 'AV',
  moviebox: 'MB',
  serieslan: 'SL',
  filmpalast: 'FP',
  hdfilme: 'HF',
  pelis182: 'P8'
};

function getProviderAcronym(providerId = '') {
  const p = (providerId || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return PROVIDER_ACRONYMS[p] || p.slice(0, 2).toUpperCase();
}

/**
 * Añade acrónimos de proveedores secundarios que también encontraron el mismo stream exacto
 * Formato: "⚡ PelisPanda · CC · CV · HS · T1E1"
 */
function appendProviderAcronyms(stream, extraProviders = []) {
  if (!stream || !extraProviders || extraProviders.length === 0) return stream;

  const currentAcronym = getProviderAcronym(stream.provider);
  const acronyms = extraProviders
    .map(p => getProviderAcronym(p))
    .filter(Boolean)
    .filter((v, i, a) => a.indexOf(v) === i && v !== currentAcronym);

  if (acronyms.length === 0) return stream;

  const extraStr = acronyms.join(' · ');
  const lines = (stream.title || '').split('\n');
  if (lines.length >= 3) {
    const epMatch = lines[2].match(/(·\s*T\d+.*)$/);
    if (epMatch) {
      lines[2] = lines[2].replace(epMatch[1], `· ${extraStr} ${epMatch[1]}`);
    } else {
      lines[2] = `${lines[2]} · ${extraStr}`;
    }
    lines[2] = lines[2].replace(/\s+/g, ' ').trim();
    stream.title = lines.join('\n');
  } else {
    stream.title = `${stream.title} · ${extraStr}`;
  }
  return stream;
}

module.exports = {
  buildStreamObject,
  normalizeQuality,
  updateStreamQualityBadge,
  formatLanguage,
  getProviderAcronym,
  appendProviderAcronyms,
  PROVIDER_ACRONYMS
};
