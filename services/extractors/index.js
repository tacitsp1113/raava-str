const axios = require('axios');
const crypto = require('crypto');
const CryptoJS = require('crypto-js');
const { resolveVimeos } = require('./vimeos');
const { resolveVidhide, resolveStreamwish } = require('./vidhide');
const { resolveFilemoon } = require('./filemoon');
const { resolveVoe, isVoeServerUrl } = require('./voe');
const { isStreamAlive, inspectHlsMaster, isIpLockedServer } = require('./validator');

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const VIMEOS_RE = /vimeos|vimeus/i;
const STREAMWISH_RE = /streamwish|playnixes|vibuxer|hglink|hlswish|strwish|wishembed|wishfast|hanerix|swdyu|cybervynx|dumbalag|cdnwish|flaswish|obeywish|davioad|jodwish|ghbrisk|dhcplay|iplayerhls|wishonly|asnwish|nekowish|neko-stream|multimovies|streamhls/i;
const VIDHIDE_RE = /vidhide|peytonepre|smoothpre|mivalyo|dhtpre|dintezuvio|dinisglows|minochinos|morencius|filelions|ryderjet|dramiyos|callistanise|lylxan|movearnpre|kinoger|alions|azipcdn|nikaplayer|fviplions|niikaplayerr|dingtezuni|louishide/i;
const FILEMOON_RE = /filemoon|byse|moonplayer|kerapoxy|f16px|filemooon|1azayf|smdfs40r|moonembed|moonalu/i;
const GOODSTREAM_RE = /goodstream/i;
const RPMVID_RE = /rpmvid|rpmplay|rpmshare|upns\.|vidstack|cubeembed|uns\.bio|p2pplay|4meplayer|p2pstream|strp2p/i;
const OKRU_RE = /ok\.ru|odnoklassniki/i;
const UNSUPPORTED_HOST_RE = /youtube\.com|youtu\.be|waaw\.to|hqq\.tv|hqq\.to|netu\.|streamtape|strtape|stape|mixdrop|mxdrop|uqload|mp4upload|mega\.nz|terabox/i;

function detectServerLabel(url = '') {
  if (VIMEOS_RE.test(url)) return 'Vimeos';
  if (STREAMWISH_RE.test(url)) return 'StreamWish';
  if (VIDHIDE_RE.test(url)) return 'VidHide';
  if (FILEMOON_RE.test(url)) return 'Filemoon';
  if (isVoeServerUrl(url)) return 'VOE';
  if (GOODSTREAM_RE.test(url)) return 'GoodStream';
  if (RPMVID_RE.test(url)) return 'Rpmvid';
  if (OKRU_RE.test(url)) return 'OkRu';
  return 'Directo';
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve(null), ms))
  ]);
}

async function resolveGoodstream(url) {
  try {
    const res = await axios.get(url, {
      headers: { 'User-Agent': USER_AGENT, Referer: 'https://goodstream.one/' },
      timeout: 5000
    });
    const m = String(res.data).match(/file\s*:\s*["']([^"']+\.m3u8[^"']*)["']/i);
    if (!m) return null;
    return {
      url: m[1],
      quality: '1080p',
      format: 'hls',
      headers: { 'User-Agent': USER_AGENT, Referer: url, Origin: 'https://goodstream.one' }
    };
  } catch (_) {
    return null;
  }
}

async function resolveOkRu(url) {
  try {
    const res = await axios.get(url, { headers: { 'User-Agent': USER_AGENT }, timeout: 4500 });
    const match = String(res.data || '').match(/data-options="([^"]+)"/);
    if (!match) return null;
    const decoded = match[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    const parsed = JSON.parse(decoded);
    const vars = parsed.flashvars || {};
    const metadata = typeof vars.metadata === 'string' ? JSON.parse(vars.metadata) : vars.metadata;
    if (metadata?.hlsManifestUrl) {
      return {
        url: metadata.hlsManifestUrl,
        quality: '720p',
        format: 'hls',
        headers: { 'User-Agent': USER_AGENT }
      };
    }
    if (Array.isArray(metadata?.videos) && metadata.videos.length > 0) {
      const best = metadata.videos[metadata.videos.length - 1];
      return {
        url: best.url,
        quality: '720p',
        format: 'mp4',
        headers: { 'User-Agent': USER_AGENT }
      };
    }
    return null;
  } catch (_) {
    return null;
  }
}

async function resolveRpmvid(url, referer = '') {
  try {
    const u = new URL(url);
    const base = u.origin;
    const id = u.hash
      ? u.hash.replace(/^#\/?/, '').split('&')[0]
      : (u.searchParams.get('id') || u.pathname.split('/').filter(Boolean).pop());
    if (!id) return null;

    let refDomain = '';
    try { refDomain = referer ? new URL(referer).hostname : ''; } catch (_) {}

    const headers = { Referer: `${base}/`, Origin: base, 'User-Agent': USER_AGENT };
    const apiUrl = `${base}/api/v1/video?id=${encodeURIComponent(id)}&w=1920&h=1080&r=${encodeURIComponent(refDomain)}`;
    const res = await axios.get(apiUrl, { headers, timeout: 5500, responseType: 'text' });
    const hex = String(res.data || '').trim();
    if (!/^[0-9a-f]+$/i.test(hex)) return null;

    const key = CryptoJS.enc.Utf8.parse('kiemtienmua911ca');
    let decrypted = '';
    for (const ivStr of ['1234567890oiuytr', '0123456789abcdef']) {
      try {
        const plain = CryptoJS.AES.decrypt(
          { ciphertext: CryptoJS.enc.Hex.parse(hex) },
          key,
          { iv: CryptoJS.enc.Utf8.parse(ivStr), mode: CryptoJS.mode.CBC, padding: CryptoJS.pad.Pkcs7 }
        ).toString(CryptoJS.enc.Utf8);
        if (plain && plain.includes('{')) {
          decrypted = plain;
          break;
        }
      } catch (_) {}
    }
    if (!decrypted) return null;

    const parsed = JSON.parse(decrypted);
    const raw = parsed.source || parsed.cfNative || parsed.hlsVideoTiktok || parsed.url || parsed.sources?.[0]?.file;
    if (!raw) return null;

    let streamUrl = new URL(String(raw).replace(/\\\//g, '/'), base).href;
    if (/\.txt(\?|$)/i.test(streamUrl)) streamUrl = `${streamUrl}#index.m3u8`;

    return {
      url: streamUrl,
      quality: '1080p',
      format: 'hls',
      headers
    };
  } catch (_) {
    return null;
  }
}

/**
 * Resolves any supported embed URL using the shared modular extractors,
 * verifies liveness with isStreamAlive, and inspects real HLS resolution.
 */
async function resolveEmbed(url, opts = {}) {
  const { referer = '', allowOkRu = false, allowVoe = true, timeoutMs = 9500 } = opts;
  if (!url || typeof url !== 'string' || !/^https?:\/\//i.test(url)) return null;
  if (isIpLockedServer(url) || UNSUPPORTED_HOST_RE.test(url)) return null;

  const isOkRu = OKRU_RE.test(url);
  if (isOkRu && !allowOkRu) return null;

  const isVoe = isVoeServerUrl(url);
  if (isVoe && !allowVoe) return null;

  const serverName = detectServerLabel(url);
  let resolved = null;

  if (VIMEOS_RE.test(url)) {
    resolved = await withTimeout(resolveVimeos(url, referer || 'https://vimeos.net/'), timeoutMs);
  } else if (STREAMWISH_RE.test(url)) {
    resolved = await withTimeout(resolveStreamwish(url, referer), timeoutMs);
  } else if (VIDHIDE_RE.test(url)) {
    resolved = await withTimeout(resolveVidhide(url, referer), timeoutMs);
  } else if (FILEMOON_RE.test(url)) {
    resolved = await withTimeout(resolveFilemoon(url), timeoutMs);
  } else if (isVoe) {
    resolved = await withTimeout(resolveVoe(url), timeoutMs);
  } else if (GOODSTREAM_RE.test(url)) {
    resolved = await withTimeout(resolveGoodstream(url), 6000);
  } else if (RPMVID_RE.test(url)) {
    resolved = await withTimeout(resolveRpmvid(url, referer), 6500);
  } else if (isOkRu) {
    resolved = await withTimeout(resolveOkRu(url), 5500);
  } else if (/\.(m3u8|mp4)(\?|$)/i.test(url)) {
    resolved = {
      url,
      quality: '1080p',
      headers: { 'User-Agent': USER_AGENT, ...(referer ? { Referer: referer } : {}) }
    };
  }

  if (!resolved || !resolved.url || isIpLockedServer(resolved.url)) return null;

  const headers = resolved.headers || { 'User-Agent': USER_AGENT };
  const alive = await isStreamAlive(resolved.url, headers, 2000);
  if (!alive) return null;

  let quality = resolved.quality || '1080p';
  if (resolved.url.includes('.m3u8')) {
    const info = await inspectHlsMaster(resolved.url, headers, 1600);
    if (info.quality) quality = info.quality;
  }

  return {
    serverName,
    serverTier: isVoe ? 2 : 1,
    url: resolved.url,
    quality,
    headers,
    subtitles: Array.isArray(resolved.subtitles) ? resolved.subtitles : []
  };
}

function mapEmbed69Lang(code = '') {
  const c = String(code).toUpperCase();
  if (c === 'LAT' || c === '0') return 'latino';
  if (c === 'ESP' || c === 'CAS' || c === '1') return 'castellano';
  return 'subtitulado';
}

function solveEmbed69Pow(challenge, difficulty) {
  const prefix = '0'.repeat(Math.max(1, difficulty));
  for (let n = 0; n < 2000000; n++) {
    const hash = crypto.createHash('sha256').update(`${challenge}${n}`, 'utf8').digest('hex');
    if (hash.startsWith(prefix)) return n;
  }
  return -1;
}

/**
 * Fetches and decrypts an embed69.org/f/... page (supporting both LINK_CHALLENGE+LINK_SALT and POW_CHALLENGE).
 */
async function extractEmbed69Entries(embed69Url, referer = 'https://pelisplushd.bz/') {
  if (!embed69Url || !/embed69\./i.test(embed69Url)) return [];
  try {
    const res = await axios.get(embed69Url, {
      headers: { 'User-Agent': USER_AGENT, Referer: referer },
      timeout: 5500
    });
    const html = typeof res.data === 'string' ? res.data : '';
    const dlMatch = html.match(/dataLink\s*=\s*(\[[\s\S]*?\]);/);
    if (!dlMatch) return [];

    let groups = [];
    try {
      groups = JSON.parse(dlMatch[1]);
    } catch (_) {
      return [];
    }

    let keyBuf = null;
    const linkCh = (html.match(/LINK_CHALLENGE\s*=\s*['"]([^'"]+)['"]/) || [])[1];
    const linkSalt = (html.match(/LINK_SALT\s*=\s*['"]([^'"]+)['"]/) || [])[1];
    if (linkCh && linkSalt) {
      keyBuf = crypto.createHash('sha256').update(`${linkCh}${linkSalt}`, 'utf8').digest();
    } else {
      const powCh = (html.match(/POW_CHALLENGE\s*=\s*['"]([^'"]+)['"]/) || [])[1];
      const powSalt = (html.match(/POW_SALT\s*=\s*['"]([^'"]+)['"]/) || [])[1];
      const powDiff = parseInt((html.match(/POW_DIFFICULTY\s*=\s*(\d+)/) || [])[1], 10);
      if (powCh && powSalt && powDiff > 0) {
        const nonce = solveEmbed69Pow(powCh, powDiff);
        if (nonce >= 0) {
          keyBuf = crypto.createHash('sha256').update(`${powCh}${nonce}${powSalt}`, 'utf8').digest();
        }
      }
    }

    const entries = [];
    const seen = new Set();
    for (const g of groups) {
      const language = mapEmbed69Lang(g.video_language);
      for (const item of g.sortedEmbeds || []) {
        if (!item || !item.link || item.servername === 'download') continue;
        let url = '';
        if (/^https?:\/\//i.test(item.link)) {
          url = item.link;
        } else if (keyBuf) {
          try {
            const raw = Buffer.from(item.link, 'base64');
            if (raw.length > 16) {
              const decipher = crypto.createDecipheriv('aes-256-cbc', keyBuf, raw.subarray(0, 16));
              url = Buffer.concat([decipher.update(raw.subarray(16)), decipher.final()])
                .toString('utf8')
                .replace(/`/g, '')
                .trim();
            }
          } catch (_) {
            url = '';
          }
        }
        if (url && /^https?:\/\//i.test(url) && !isIpLockedServer(url) && !UNSUPPORTED_HOST_RE.test(url) && !seen.has(url)) {
          seen.add(url);
          entries.push({ url, language, server: item.servername || '' });
        }
      }
    }
    return entries;
  } catch (_) {
    return [];
  }
}

module.exports = {
  resolveEmbed,
  extractEmbed69Entries,
  resolveOkRu,
  resolveRpmvid,
  resolveGoodstream,
  detectServerLabel
};
