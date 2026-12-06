const FUENTE = 'SeriesLan';
const PLAYER_BASE = 'https://player.serieslan.live';
const SITE_BASE = 'https://serieslan.live';
const TMDB_KEY = '439c478a771f35c05022f9feabcca01c';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

const RELOJ = typeof setTimeout === 'function';
const PRESUPUESTO = RELOJ ? 32000 : 22000;
const CIERRE = RELOJ ? 40000 : 32000;
const TELE = typeof __plugin_sleep !== 'function' && typeof __cheerio_load === 'function';
let inicio = Date.now();

function esperar(ms) {
  return RELOJ ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();
}

function restante() {
  return PRESUPUESTO - (Date.now() - inicio);
}

function conLimite(promesa, ms, valor) {
  let listo = false;
  const fin = Date.now() + ms;
  const trabajo = Promise.resolve(promesa).then(
    (v) => { listo = true; return v; },
    () => { listo = true; return valor; }
  );
  if (!RELOJ) return trabajo;
  const espera = (async () => {
    while (!listo && Date.now() < fin) {
      await esperar(Math.max(1, Math.min(250, fin - Date.now())));
    }
    return valor;
  })();
  return Promise.race([trabajo, espera]);
}

async function traer(url, opciones) {
  const o = opciones || {};
  const cabeceras = Object.assign({ 'User-Agent': UA }, o.headers || {});
  if (typeof __native_fetch === 'function') {
    const reqHdrs = {};
    for (const k of Object.keys(cabeceras)) reqHdrs[k] = String(cabeceras[k]);
    const body = o.body === undefined || o.body === null ? null : String(o.body);
    const d = JSON.parse(await __native_fetch(
      url,
      String(o.method || 'GET').toUpperCase(),
      JSON.stringify(reqHdrs),
      body === null ? 'none' : 'text',
      body || '',
      o.redirect !== 'manual'
    ));
    const resHdrs = d.headers || {};
    const status = d.status || 0;
    const raw = String(d.body || '');
    return {
      ok: status >= 200 && status < 300,
      status,
      url: d.url || url,
      headers: {
        get(n) {
          const b = String(n || '').toLowerCase();
          for (const k of Object.keys(resHdrs)) {
            if (k.toLowerCase() === b) return resHdrs[k];
          }
          return null;
        }
      },
      async text() { return raw; },
      async json() { return JSON.parse(raw); }
    };
  }
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl && RELOJ ? setTimeout(() => ctrl.abort(), o.timeoutMs || 8500) : null;
  try {
    return await fetch(url, Object.assign(
      { headers: cabeceras, redirect: o.redirect || 'follow' },
      o.method ? { method: o.method } : {},
      o.body ? { body: o.body } : {},
      ctrl ? { signal: ctrl.signal } : {}
    ));
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function resolverTmdbId(tmdbId, mediaType) {
  const id = String(tmdbId || '').trim();
  const tipo = mediaType === 'movie' ? 'movie' : 'tv';
  if (!/^tt\d+$/.test(id)) return { id, tipo };
  const r = await conLimite(traer(`https://api.themoviedb.org/3/find/${id}?api_key=${TMDB_KEY}&external_source=imdb_id&language=es-MX`, { timeoutMs: 6500 }), 6500, null);
  if (!r || !r.ok) return null;
  try {
    const f = await r.json();
    const lista = tipo === 'movie' ? f.movie_results : f.tv_results;
    if (!lista || !lista[0]) return null;
    return { id: String(lista[0].id), tipo };
  } catch (_) {
    return null;
  }
}

function extraerEmbedVimeos(html) {
  const m = String(html || '').match(/https?:\/\/vimeos\.net\/embed-[a-z0-9]+\.html/i);
  return m ? m[0] : null;
}

async function probarStreamVivo(url, headers) {
  if (!url || !/^https?:\/\//i.test(url)) return { ok: false, calidad: '' };
  try {
    const hdrs = Object.assign({ 'User-Agent': UA }, headers || {});
    const r = await conLimite(traer(url, { headers: hdrs, timeoutMs: 6500 }), 6500, null);
    if (!r || !r.ok) return { ok: false, calidad: '' };
    const txt = await conLimite(r.text(), 2500, '');
    if (!txt || !/#EXT/i.test(txt) || /<html|<!DOCTYPE|403 Forbidden/i.test(txt)) return { ok: false, calidad: '' };
    let cal = '';
    const resList = [...txt.matchAll(/RESOLUTION=\d+x(\d+)/g)].map((x) => parseInt(x[1], 10));
    if (resList.length) {
      const maxH = Math.max(...resList);
      cal = maxH >= 2160 ? '4k' : maxH >= 1080 ? '1080p' : maxH >= 720 ? '720p' : '480p';
    }
    return { ok: true, calidad: cal };
  } catch (_) {
    return { ok: false, calidad: '' };
  }
}

async function resolverVimeos(embedUrl) {
  if (!embedUrl) return null;
  const r1 = await conLimite(traer(embedUrl, { headers: { Referer: `${PLAYER_BASE}/` }, timeoutMs: 7500 }), 7500, null);
  if (!r1 || !r1.ok) return null;
  let html = await conLimite(r1.text(), 2500, '');
  if (!html) return null;

  if (/id=["']playback["']/i.test(html) && /pg_challenge/i.test(html)) {
    const pares = [];
    for (const tag of html.matchAll(/<input\b[^>]*>/gi)) {
      const nm = tag[0].match(/\bname=["']([^"']+)["']/i);
      if (!nm) continue;
      const vm = tag[0].match(/\bvalue=["']([^"']*)["']/i);
      pares.push(`${encodeURIComponent(nm[1])}=${encodeURIComponent(vm ? vm[1] : '')}`);
    }
    if (pares.length) {
      const cookie = r1.headers && typeof r1.headers.get === 'function' ? (r1.headers.get('set-cookie') || '') : '';
      const hdrsPost = {
        Referer: embedUrl,
        Origin: 'https://vimeos.net',
        'Content-Type': 'application/x-www-form-urlencoded'
      };
      if (cookie) hdrsPost.Cookie = cookie.split(',').map((c) => c.split(';')[0].trim()).join('; ');
      const r2 = await conLimite(traer(embedUrl, { method: 'POST', headers: hdrsPost, body: pares.join('&'), timeoutMs: 7500 }), 7500, null);
      if (!r2 || !r2.ok) return null;
      html = await conLimite(r2.text(), 2500, '');
    }
  }

  const credMatch = String(html).match(/XVSPlaybackGuard\.create\(\s*\{[\s\S]*?"credential"\s*:\s*"([0-9a-f]{64})"/i);
  const urlMatch = String(html).match(/XVSPlaybackGuard\.create\(\s*\{[\s\S]*?"url"\s*:\s*"([^"]+\.m3u8[^"]*)"/i)
    || String(html).match(/["'](https?:\/\/[^"'\s\\]+\.m3u8[^"'\s\\]*)["']/i);
  if (!urlMatch || !urlMatch[1]) return null;

  const streamUrl = urlMatch[1].replace(/\\\//g, '/');
  const headers = {
    'User-Agent': UA,
    Referer: 'https://vimeos.net/',
    Origin: 'https://vimeos.net'
  };
  if (credMatch && credMatch[1]) headers['X-XVS-Playback'] = credMatch[1];

  const vivo = await probarStreamVivo(streamUrl, headers);
  if (!vivo.ok) return null;

  return {
    url: streamUrl,
    calidad: vivo.calidad || '1080p',
    headers
  };
}

function tarjeta(info) {
  const srv = 'Vimeos';
  const cal = info.calidad || '1080p';
  const calUpper = cal.toUpperCase();
  const langLabel = '🇲🇽 Español Latino';
  const s = {
    name: `⚡ ${FUENTE} · ${srv}`,
    title: `🎬 ${calUpper} · ${srv}\n${langLabel}\n⚡ ${FUENTE}`,
    url: info.url,
    quality: cal,
    language: langLabel,
    headers: info.headers,
    provider: FUENTE
  };
  if (TELE) {
    s.size = calUpper;
    s.quality = s.name;
  }
  return s;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  inicio = Date.now();
  try {
    const ref = await resolverTmdbId(tmdbId, mediaType);
    if (!ref || !ref.id || restante() < 5000) return [];
    const s = Number(season) || 1;
    const e = Number(episode) || 1;
    const playerUrl = ref.tipo === 'movie'
      ? `${PLAYER_BASE}/e/movie/${encodeURIComponent(ref.id)}`
      : `${PLAYER_BASE}/e/tv/${encodeURIComponent(ref.id)}/${s}/${e}`;

    const rp = await conLimite(traer(playerUrl, { headers: { Referer: `${SITE_BASE}/` }, timeoutMs: 8000 }), 8000, null);
    if (!rp || !rp.ok) return [];
    const html = await conLimite(rp.text(), 2500, '');
    const embedVimeos = extraerEmbedVimeos(html);
    if (!embedVimeos) return [];

    const stream = await resolverVimeos(embedVimeos);
    if (!stream) return [];
    return [tarjeta(stream)];
  } catch (_) {
    return [];
  }
}

function limitar(buscador) {
  return (...argumentos) => {
    const estado = { listo: false };
    const trabajo = Promise.resolve()
      .then(() => buscador(...argumentos))
      .catch(() => [])
      .finally(() => { estado.listo = true; });
    if (!RELOJ) return trabajo;
    const tope = (async () => {
      const fin = Date.now() + CIERRE;
      while (!estado.listo && Date.now() < fin) {
        await esperar(Math.max(1, Math.min(250, fin - Date.now())));
      }
      return [];
    })();
    return Promise.race([trabajo, tope]);
  };
}

module.exports = { getStreams: limitar(getStreams) };
