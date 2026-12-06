const FUENTE = 'PelisForte';
const BASE = 'https://www2.pelisforte.se';
const TMDB_KEY = '439c478a771f35c05022f9feabcca01c';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

const RELOJ = typeof setTimeout === 'function';
const PRESUPUESTO = RELOJ ? 38000 : 24000;
const CIERRE = RELOJ ? 46000 : 36000;
const TELE = typeof __plugin_sleep !== 'function' && typeof __cheerio_load === 'function';
let inicio = Date.now();

function esperar(ms) {
  return RELOJ ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();
}

function transcurrido() {
  return Date.now() - inicio;
}

function restante() {
  return PRESUPUESTO - transcurrido();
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
  const timer = ctrl && RELOJ ? setTimeout(() => ctrl.abort(), o.timeoutMs || 9000) : null;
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

async function pedirTexto(url, headers, timeoutMs) {
  const r = await conLimite(traer(url, { headers: headers || {}, timeoutMs: timeoutMs || 8500 }), timeoutMs || 8500, null);
  if (!r || !r.ok) return '';
  return await conLimite(r.text(), 3000, '');
}

async function pedirJson(url, headers, timeoutMs) {
  const r = await conLimite(traer(url, { headers: headers || {}, timeoutMs: timeoutMs || 7500 }), timeoutMs || 7500, null);
  if (!r || !r.ok) return null;
  try { return await conLimite(r.json(), 2500, null); } catch (_) { return null; }
}

function decodificarHtml(s) {
  return String(s || '')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizar(t) {
  return String(t || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SEQUEL_MAP = {
  dos: '2', two: '2', ii: '2',
  tres: '3', three: '3', iii: '3',
  cuatro: '4', four: '4', iv: '4',
  cinco: '5', five: '5', v: '5',
  seis: '6', six: '6', vi: '6'
};
const VACIAS = new Set(['the', 'and', 'of', 'a', 'an', 'el', 'la', 'los', 'las', 'de', 'del', 'y', 'en', 'un', 'una', 'ver', 'online', 'gratis', 'hd', 'latino']);

function canonSecuela(s) {
  return normalizar(s)
    .replace(/\b(?:parte|part)\s+(dos|two|tres|three|cuatro|four|cinco|five|seis|six|ii|iii|iv|v|vi|[2-9])\b/g, '$1')
    .split(' ')
    .filter(Boolean)
    .map((t) => SEQUEL_MAP[t] || t)
    .join(' ');
}

function tokensSig(s) {
  const all = canonSecuela(s).split(' ').filter(Boolean);
  const sig = all.filter((t) => !VACIAS.has(t));
  return sig.length ? sig : all;
}

function tokensNum(s) {
  return canonSecuela(s).split(' ').filter((t) => /^\d+$/.test(t));
}

function puntajeTitulo(candTitle, candYear, targets, targetYear) {
  const cNorm = canonSecuela(candTitle);
  const cToks = tokensSig(candTitle);
  const cNums = tokensNum(candTitle);
  if (!cToks.length) return -1;

  if (targetYear && candYear && Math.abs(candYear - targetYear) >= 3) return -1;

  const targetUnion = new Set();
  const targetNumUnion = new Set();
  let maxTargetLen = 0;
  for (const t of targets) {
    for (const tok of tokensSig(t)) targetUnion.add(tok);
    for (const num of tokensNum(t)) targetNumUnion.add(num);
    maxTargetLen = Math.max(maxTargetLen, tokensSig(t).length);
  }

  let best = -1;
  for (const t of targets) {
    const tNorm = canonSecuela(t);
    if (!tNorm) continue;
    if (cNorm === tNorm) {
      best = 100;
      break;
    }
    const tToks = tokensSig(t);
    const tNums = tokensNum(t);
    const numConflict = cNums.some((n) => !targetNumUnion.has(n) && n !== String(candYear || '') && n !== String(targetYear || ''))
      || tNums.some((n) => !cNums.includes(n) && n !== String(targetYear || ''));
    if (numConflict) continue;

    const cSet = new Set(cToks);
    const tSet = new Set(tToks);
    let mT = 0;
    for (const x of tToks) if (cSet.has(x)) mT++;
    let mC = 0;
    for (const x of cToks) if (tSet.has(x)) mC++;

    const covT = mT / tToks.length;
    const covC = mC / cToks.length;
    const sameYear = Boolean(candYear && targetYear && Math.abs(candYear - targetYear) <= 1);
    if (covT >= 0.75 && (covC >= 0.45 || sameYear)) {
      best = Math.max(best, Math.round(covT * 60 + covC * 25));
    }
  }

  if (best < 45 && targets.length > 1 && cToks.length >= Math.max(2, maxTargetLen)) {
    const numConflict = cNums.some((n) => !targetNumUnion.has(n) && n !== String(candYear || '') && n !== String(targetYear || ''))
      || [...targetNumUnion].some((n) => !cNums.includes(n) && n !== String(targetYear || ''));
    if (!numConflict && cToks.every((tok) => targetUnion.has(tok))) {
      best = 80;
    }
  }

  if (best < 45) return -1;
  if (targetYear && candYear) {
    const diff = Math.abs(candYear - targetYear);
    if (diff === 0) best += 50;
    else if (diff === 1) best += 30;
  }
  return best;
}

async function datosTmdb(tmdbId, mediaType) {
  let id = String(tmdbId || '').trim();
  const tipo = mediaType === 'movie' ? 'movie' : 'tv';
  if (/^tt\d+$/.test(id)) {
    const f = await pedirJson(`https://api.themoviedb.org/3/find/${id}?api_key=${TMDB_KEY}&external_source=imdb_id&language=es-MX`);
    const lista = f && (tipo === 'movie' ? f.movie_results : f.tv_results);
    if (!lista || !lista[0]) return null;
    id = String(lista[0].id);
  }
  const d = await pedirJson(`https://api.themoviedb.org/3/${tipo}/${id}?api_key=${TMDB_KEY}&language=es-MX`);
  if (!d) return null;
  const title = d.title || d.name || '';
  const orig = d.original_title || d.original_name || '';
  const fecha = d.release_date || d.first_air_date || '';
  const year = fecha ? parseInt(fecha.slice(0, 4), 10) : null;
  return { title, orig, year, tipo };
}

function parsearBusqueda(html, tipo) {
  const resultados = [];
  const vistos = new Set();
  const articulos = String(html || '').match(/<article\b[\s\S]*?<\/article>/gi) || [];
  for (const art of articulos) {
    const hrefMatch = art.match(/href=["'](https?:\/\/[^"']*pelisforte[^"']*\/(pelicula|serie)\/[^"']+)["']/i)
      || art.match(/href=["'](\/(pelicula|serie)\/[^"']+)["']/i);
    if (!hrefMatch) continue;
    const rawHref = hrefMatch[1];
    const href = rawHref.startsWith('http') ? rawHref : `${BASE}${rawHref}`;
    if (vistos.has(href)) continue;
    const itemTipo = /\/serie\//i.test(href) ? 'tv' : 'movie';
    if (tipo !== itemTipo) continue;

    const titleMatch = art.match(/class=["'][^"']*Title[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/i)
      || art.match(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/i);
    const rawTitle = titleMatch ? decodificarHtml(titleMatch[1]) : '';
    const yearMatch = art.match(/class=["'][^"']*(?:Year|Date|year)[^"']*["'][^>]*>([^<]*\b(?:19\d\d|20\d\d)\b[^<]*)</i)
      || href.match(/-(19\d\d|20\d\d)-\d+\/?$/);
    const year = yearMatch ? parseInt((yearMatch[1].match(/\b(19\d\d|20\d\d)\b/) || [])[1] || yearMatch[1], 10) : null;
    if (!rawTitle) continue;
    vistos.add(href);
    resultados.push({ href, title: rawTitle, year });
  }
  return resultados;
}

async function buscarPagina(meta) {
  const targets = [meta.title, meta.orig].filter(Boolean);
  const queries = [];
  const addQ = (q) => {
    const limpio = String(q || '').replace(/[:]/g, ' ').replace(/\s+-\s+/g, ' ').replace(/\s+/g, ' ').trim();
    if (limpio.length >= 2 && !queries.some((x) => x.toLowerCase() === limpio.toLowerCase())) queries.push(limpio);
  };
  addQ(meta.title);
  addQ(meta.orig);
  if (meta.title && meta.title.includes(':')) addQ(meta.title.split(':')[0]);
  if (meta.orig && meta.orig.includes(':')) addQ(meta.orig.split(':')[0]);

  for (const q of queries.slice(0, 4)) {
    if (restante() < 5000) break;
    const html = await pedirTexto(`${BASE}/?s=${encodeURIComponent(q)}`, { Referer: `${BASE}/` }, 7500);
    if (!html) continue;
    const cands = parsearBusqueda(html, meta.tipo);
    const scored = [];
    for (const c of cands) {
      const score = puntajeTitulo(c.title, c.year, targets, meta.year);
      if (score >= 45) scored.push({ href: c.href, score });
    }
    scored.sort((a, b) => b.score - a.score);
    if (scored.length) return scored[0].href;
  }
  return null;
}

function encontrarEpisodio(html, season, episode) {
  const s = Number(season) || 1;
  const e = Number(episode) || 1;
  const links = String(html || '').matchAll(/href=["'](https?:\/\/[^"']*pelisforte[^"']*\/episodio\/[^"']+|\/episodio\/[^"']+)["']/gi);
  for (const m of links) {
    const raw = m[1];
    const href = raw.startsWith('http') ? raw : `${BASE}${raw}`;
    const numMatch = href.match(/-(\d+)x(\d+)\/?$/i) || href.match(/s(\d+)e(\d+)/i) || href.match(/temporada[-_]?(\d+)[-_]?episodio[-_]?(\d+)/i);
    if (numMatch && parseInt(numMatch[1], 10) === s && parseInt(numMatch[2], 10) === e) {
      return href;
    }
  }
  return null;
}

function esCastellano(texto) {
  return /castellano|espa[nñ]a|\bcast\b|\bes[-_]?es\b/i.test(String(texto || ''));
}

function detectarAudio(texto) {
  const t = String(texto || '');
  if (/subtitul|\bvose\b|\bsub\b/i.test(t)) return 'Subtitulado';
  return 'Latino';
}

function extraerOpciones(html) {
  const mapaTab = new Map();
  const tabMatches = String(html || '').matchAll(/<a[^>]+href=["']#(options-\d+)["'][^>]*>([\s\S]*?)<\/a>/gi);
  for (const m of tabMatches) {
    const id = m[1];
    const texto = decodificarHtml(m[2]);
    if (!mapaTab.has(id) && texto) mapaTab.set(id, texto);
  }

  const opciones = [];
  const vistos = new Set();
  const bloques = String(html || '').matchAll(/<div[^>]+id=["'](options-\d+)["'][^>]*>([\s\S]*?)<\/div>/gi);
  for (const b of bloques) {
    const optId = b[1];
    const label = mapaTab.get(optId) || '';
    // Excluir explícitamente Castellano según preferencia del usuario
    if (esCastellano(label)) continue;
    const srcMatch = b[2].match(/(?:data-src|src)=["'](https?:\/\/[^"']+)["']/i);
    if (!srcMatch) continue;
    const url = srcMatch[1].replace(/&amp;/g, '&');
    if (vistos.has(url)) continue;
    vistos.add(url);
    opciones.push({ url, label, audio: detectarAudio(label) });
  }

  if (!opciones.length) {
    const sueltos = String(html || '').matchAll(/https:\/\/mp4\.nu\/\?h=[A-Za-z0-9+/=_-]+/g);
    for (const s of sueltos) {
      if (vistos.has(s[0])) continue;
      vistos.add(s[0]);
      opciones.push({ url: s[0], label: '', audio: 'Latino' });
    }
  }
  return opciones;
}

function desempacar(payload, radix, count, symtab) {
  const abc = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const unbase = (s) => {
    let r = 0;
    for (let i = 0; i < s.length; i++) {
      const c = abc.indexOf(s[i]);
      if (c === -1) return NaN;
      r = r * radix + c;
    }
    return r;
  };
  return payload.replace(/\b([0-9a-zA-Z]+)\b/g, (m) => {
    const idx = unbase(m);
    return !isNaN(idx) && idx < count && symtab[idx] ? symtab[idx] : m;
  });
}

async function resolverMp4Nu(url, refererPagina) {
  const m = String(url || '').match(/mp4\.nu\/\?h=([A-Za-z0-9+/=_-]+)/i);
  if (!m) return url;
  const h = m[1];
  const r = await conLimite(traer(`https://mp4.nu/r.php?h=${h}`, {
    headers: { Referer: `https://mp4.nu/?h=${h}` },
    redirect: 'manual',
    timeoutMs: 6500
  }), 6500, null);
  if (!r) return null;
  const loc = r.headers && typeof r.headers.get === 'function' ? r.headers.get('location') : null;
  if (loc && /^https?:\/\//i.test(loc)) return loc;
  if (r.url && !/mp4\.nu/i.test(r.url)) return r.url;
  const html = await conLimite(r.text(), 2000, '');
  const metaRedir = String(html || '').match(/window\.location\.replace\(["']([^"']+)["']\)/i);
  if (metaRedir && /^https?:\/\//i.test(metaRedir[1])) return metaRedir[1];
  return null;
}

async function probarStreamVivo(url, headers) {
  if (!url || !/^https?:\/\//i.test(url)) return { ok: false, calidad: '' };
  try {
    const hdrs = Object.assign({ 'User-Agent': UA }, headers || {});
    if (/\.mp4(\?|#|$)/i.test(url)) {
      const rh = await conLimite(traer(url, { method: 'HEAD', headers: hdrs, timeoutMs: 4000 }), 4000, null);
      return { ok: Boolean(rh && rh.ok), calidad: '' };
    }
    const r = await conLimite(traer(url, { headers: hdrs, timeoutMs: 4500 }), 4500, null);
    if (!r || !r.ok) return { ok: false, calidad: '' };
    const ct = r.headers && typeof r.headers.get === 'function' ? String(r.headers.get('content-type') || '').toLowerCase() : '';
    if (ct.includes('video/')) return { ok: true, calidad: '' };
    const txt = await conLimite(r.text(), 2500, '');
    if (!txt || /<html|<!DOCTYPE|Website Access Blocked|403 Forbidden/i.test(txt)) return { ok: false, calidad: '' };
    if (/\.m3u8|\.txt|urlset/i.test(url) && !/#EXT/i.test(txt)) return { ok: false, calidad: '' };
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

const OKRU_CALIDAD = { ultra: '4k', full: '1080p', hd: '720p', sd: '480p', low: '360p', lowest: '240p', mobile: '144p' };

async function resolverOkRu(url, audio) {
  const embed = url.replace(/\/video\/(\d+)/, '/videoembed/$1');
  const html = await pedirTexto(embed, { Referer: `${BASE}/` }, 7500);
  if (!html) return null;
  const optMatch = html.match(/data-options="([^"]+)"/i);
  if (!optMatch) return null;
  let meta = null;
  try {
    const outer = JSON.parse(optMatch[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
    const rawMeta = outer && outer.flashvars && outer.flashvars.metadata;
    meta = typeof rawMeta === 'string' ? JSON.parse(rawMeta) : rawMeta;
  } catch (_) {
    return null;
  }
  if (!meta) return null;

  const hdrs = { 'User-Agent': UA, Referer: 'https://ok.ru/' };
  if (meta.hlsManifestUrl) {
    const chk = await probarStreamVivo(meta.hlsManifestUrl, hdrs);
    if (chk.ok) {
      return { url: meta.hlsManifestUrl, servidor: 'OK.RU', calidad: chk.calidad || '1080p', audio, headers: hdrs };
    }
  }
  const videos = Array.isArray(meta.videos) ? meta.videos.slice() : [];
  const orden = ['ultra', 'full', 'hd', 'sd', 'low', 'lowest', 'mobile'];
  videos.sort((a, b) => orden.indexOf(a.name) - orden.indexOf(b.name));
  for (const v of videos) {
    if (!v || !v.url || v.disallowed) continue;
    const chk = await probarStreamVivo(v.url, hdrs);
    if (chk.ok) {
      return { url: v.url, servidor: 'OK.RU', calidad: OKRU_CALIDAD[v.name] || '720p', audio, headers: hdrs };
    }
  }
  return null;
}

async function resolverOkHd(url, audio) {
  const html = await pedirTexto(url, { Referer: 'https://mp4.nu/' }, 7500);
  if (!html) return null;
  let body = html;
  const pm = html.match(/eval\(function\(p,a,c,k,e,[dr]\)\{[\s\S]+?\}\('([\s\S]+?)',\s*(\d+),\s*(\d+),\s*'([\s\S]+?)'\.split\('\|'\)/);
  if (pm) {
    body = desempacar(pm[1], parseInt(pm[2], 10), parseInt(pm[3], 10), pm[4].split('|'));
  }
  const origin = (url.match(/^(https?:\/\/[^/]+)/) || [])[1] || 'https://okhd.nu';
  const hdrs = { 'User-Agent': UA, Referer: `${origin}/` };
  const cands = [];
  for (const key of ['hls4', 'hls2', 'hls3', 'hls']) {
    const km = body.match(new RegExp(`["']?${key}["']?\\s*:\\s*["']([^"']+)["']`));
    if (km && km[1]) cands.push(km[1].startsWith('/') ? origin + km[1] : km[1]);
  }
  const fm = body.match(/(?:file|src)\s*:\s*["'](https?:\/\/[^"']+\.m3u8[^"']*)["']/i);
  if (fm && fm[1] && !cands.includes(fm[1])) cands.push(fm[1]);
  for (const c of cands) {
    const chk = await probarStreamVivo(c, hdrs);
    if (chk.ok) {
      return { url: c, servidor: 'OKHD', calidad: chk.calidad || '1080p', audio, headers: hdrs };
    }
  }
  return null;
}

async function resolverOpcion(op, pageUrl) {
  try {
    let target = await resolverMp4Nu(op.url, pageUrl);
    if (!target) return null;
    if (/streamwish\.to|hglink\.to/i.test(target)) {
      target = target.replace(/https?:\/\/(?:streamwish\.to|hglink\.to)/i, 'https://playnixes.com');
    }
    if (/ok\.ru|odnoklassniki\.ru/i.test(target)) return await resolverOkRu(target, op.audio);
    if (/okhd\.nu|playnixes\.com|vibuxer\.com|hlswish\.com/i.test(target)) return await resolverOkHd(target, op.audio);
    return null;
  } catch (_) {
    return null;
  }
}

function tarjeta(info) {
  const srv = info.servidor || 'Directo';
  const cal = (info.calidad && info.calidad !== 'Auto') ? info.calidad : 'HD';
  const calUpper = cal.toUpperCase();
  const langLabel = info.audio === 'Subtitulado' ? '🌐 Subtitulado' : '🇲🇽 Español Latino';
  const s = {
    name: `⚡ ${FUENTE} · ${srv}`,
    title: `🎬 ${calUpper} · ${srv}\n${langLabel}\n⚡ ${FUENTE}`,
    url: info.url,
    quality: cal,
    language: langLabel,
    provider: FUENTE
  };
  if (TELE) {
    s.size = calUpper;
    s.quality = s.name;
  }
  if (info.headers && Object.keys(info.headers).length) s.headers = info.headers;
  return s;
}

function pesoStream(s) {
  const audio = /Latino/i.test(s.language) ? 10000 : 0;
  const q = /4k/i.test(s.quality) ? 2160 : (Number((String(s.quality).match(/(\d{3,4})p/) || [])[1]) || 0);
  return audio + q;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  inicio = Date.now();
  try {
    const meta = await datosTmdb(tmdbId, mediaType);
    if (!meta || (!meta.title && !meta.orig)) return [];
    let pageUrl = await buscarPagina(meta);
    if (!pageUrl) return [];

    if (meta.tipo === 'tv') {
      const seriesHtml = await pedirTexto(pageUrl, { Referer: `${BASE}/` }, 7500);
      if (!seriesHtml) return [];
      const epUrl = encontrarEpisodio(seriesHtml, season, episode);
      if (!epUrl) return [];
      pageUrl = epUrl;
    }

    const html = await pedirTexto(pageUrl, { Referer: `${BASE}/` }, 7500);
    if (!html) return [];

    const opciones = extraerOpciones(html);
    if (!opciones.length) return [];

    const resueltos = await Promise.all(
      opciones.slice(0, 6).map((op) => conLimite(resolverOpcion(op, pageUrl), 12000, null))
    );

    const vistos = new Set();
    const salida = [];
    for (const item of resueltos) {
      if (!item || !item.url || vistos.has(item.url)) continue;
      if (esCastellano(item.audio)) continue;
      vistos.add(item.url);
      salida.push(tarjeta(item));
    }
    return salida.sort((a, b) => pesoStream(b) - pesoStream(a));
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
