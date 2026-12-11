const axios = require('axios');
const { USER_AGENT, stripTags, toAbsoluteUrl, runAnimeSiteFlow } = require('../anime_helper');

const BASE = 'https://seriesdonghua.com';

async function fetchPage(url, referer = `${BASE}/`) {
  try {
    const res = await axios.get(url, {
      headers: { 'User-Agent': USER_AGENT, Referer: referer },
      timeout: 5500
    });
    const setCookie = res.headers?.['set-cookie'];
    const cookies = Array.isArray(setCookie) ? setCookie.map((c) => c.split(';')[0]).join('; ') : '';
    return { html: typeof res.data === 'string' ? res.data : '', cookies };
  } catch (_) {
    return { html: '', cookies: '' };
  }
}

async function buscar(consulta) {
  const { html } = await fetchPage(`${BASE}/buscar.php?s=${encodeURIComponent(consulta)}`);
  if (!html) return [];
  const lista = [];
  const patron = /<article[^>]*class=["'][^"']*donghua-card[^"']*["'][^>]*>[\s\S]*?<a[^>]+href=["']([^"']+)["'][^>]*title=["']([^"']+)["']/gi;
  let m;
  while ((m = patron.exec(html))) {
    const nombre = stripTags(m[2]).replace(/^Ver\s+/i, '').replace(/\s+Sub\s+Espa[ñn]ol$/i, '').trim();
    const url = toAbsoluteUrl(m[1], BASE);
    if (nombre && url) lista.push({ nombre, url });
  }
  return lista;
}

async function episodio(url, numero) {
  const { html } = await fetchPage(url);
  if (!html) return null;

  const movieMatch = Number(numero) === 1 && html.match(/href=["']([^"']*-pelicula\/?)["']/i);
  if (movieMatch) return toAbsoluteUrl(movieMatch[1], BASE);

  const epMatch = html.match(new RegExp(`href=["']([^"']*-episodio-${Number(numero)}\\/?)["']`, 'i'));
  return epMatch ? toAbsoluteUrl(epMatch[1], BASE) : null;
}

async function enlaces(pagina) {
  const { html, cookies } = await fetchPage(pagina);
  if (!html) return [];
  const token = (html.match(/<meta[^>]+name=["']csrf-token["'][^>]+content=["']([^"']+)["']/i) || [])[1] || '';
  if (!token) return [];

  const pares = [];
  const vistos = new Set();
  const btnRegex = /data-video-id=["'](\d+)["'][\s\S]{0,120}?data-server-index=["'](\d+)["']/gi;
  let m;
  while ((m = btnRegex.exec(html))) {
    const key = `${m[1]}:${m[2]}`;
    if (!vistos.has(key)) {
      vistos.add(key);
      pares.push({ video_id: Number(m[1]), server_index: Number(m[2]) });
    }
  }
  if (!pares.length) return [];

  const urls = await Promise.all(
    pares.slice(0, 6).map(async (par) => {
      try {
        const res = await axios.post(`${BASE}/api/player/get-server`, par, {
          headers: {
            'User-Agent': USER_AGENT,
            'Content-Type': 'application/json',
            'X-CSRF-TOKEN': token,
            'X-Requested-With': 'XMLHttpRequest',
            Origin: BASE,
            Referer: pagina,
            ...(cookies ? { Cookie: cookies } : {})
          },
          timeout: 5000
        });
        return res.data?.success && res.data?.embed_url ? res.data.embed_url : '';
      } catch (_) {
        return '';
      }
    })
  );

  return urls.filter((u) => /^https?:\/\//i.test(u) && !/rumble\.com/i.test(u)).map((url) => ({ url, referer: pagina }));
}

async function getStreams(tmdbId, mediaType, season, episode) {
  return runAnimeSiteFlow(
    { providerId: 'reydonghua', buscar, episodio, enlaces, allowOkRu: true },
    tmdbId,
    mediaType,
    season,
    episode
  );
}

module.exports = { getStreams };
