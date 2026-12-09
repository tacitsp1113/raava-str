const axios = require('axios');
const { unpackJs } = require('./vimeos');
const { isStreamAlive, inspectHlsMaster, isIpLockedServer } = require('./validator');

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const VIDHIDE_HOSTS_RE = /(?:vidhide(?:vip|pre|pro|hub|plus)?|dhtpre|mivalyo|dinisglows|dintezuvio|minochinos|peytonepre|smoothpre|ryderjet|filelions|dramiyos)\.(?:com|to|cc|sx)/i;
const STREAMWISH_HOSTS_RE = /(?:streamwish|hglink|swdyu|cybervynx|dumbalag|hlswish|strwish|wishembed|wishfast|playnixes|vibuxer|hanerix)\.(?:com|to|pro|top|xyz)/i;

function fixHostsLinks(url) {
  if (!url) return '';
  return url
    .replace('https://hglink.to', 'https://playnixes.com')
    .replace('https://streamwish.to', 'https://playnixes.com')
    .replace('https://swdyu.com', 'https://playnixes.com')
    .replace('https://cybervynx.com', 'https://playnixes.com')
    .replace('https://dumbalag.com', 'https://playnixes.com')
    .replace('https://strwish.com', 'https://playnixes.com')
    .replace('https://hlswish.com', 'https://playnixes.com')
    .replace('https://vidhidevip.com', 'https://peytonepre.com')
    .replace('https://vidhidepre.com', 'https://peytonepre.com')
    .replace('https://vidhidepro.com', 'https://peytonepre.com')
    .replace('https://mivalyo.com', 'https://peytonepre.com')
    .replace('https://dinisglows.com', 'https://peytonepre.com')
    .replace('https://dhtpre.com', 'https://peytonepre.com')
    .replace('https://dintezuvio.com', 'https://peytonepre.com')
    .replace('https://minochinos.com', 'https://peytonepre.com')
    .replace('https://filelions.to', 'https://peytonepre.com')
    .replace('https://filelions.com', 'https://peytonepre.com')
    .replace('https://filemoon.link', 'https://filemoon.sx')
    .replace('https://sblona.com', 'https://watchsb.com')
    .replace('https://lulu.st', 'https://lulustream.com')
    .replace('https://uqload.io', 'https://uqload.com')
    .replace('https://do7go.com', 'https://dood.la');
}

function normalizeEmbedUrl(url) {
  if (!url) return '';
  if (url.includes('/d/')) return url.replace('/d/', '/v/');
  if (url.includes('/download/')) return url.replace('/download/', '/v/');
  if (url.includes('/file/')) return url.replace('/file/', '/v/');
  return url;
}

function resolveRelativeUrl(candidate, baseUrl) {
  if (!candidate || typeof candidate !== 'string') return null;
  const cleaned = candidate.trim().replace(/\\\//g, '/');
  if (!cleaned) return null;
  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  try {
    return new URL(cleaned, baseUrl).href;
  } catch (_) {
    return null;
  }
}

/**
 * Extracts ordered stream URL candidates from packed/unpacked player HTML,
 * prioritizing hls4 (/stream/ via tiktokcdn) ahead of hls2 and skipping dead hls3 mirrors.
 */
function extractStreamCandidates(text, baseUrl) {
  if (!text) return [];
  const candidates = [];
  const seen = new Set();
  const pushUrl = (raw) => {
    const abs = resolveRelativeUrl(raw, baseUrl);
    if (!abs || seen.has(abs)) return;
    if (isIpLockedServer(abs)) return;
    seen.add(abs);
    candidates.push(abs);
  };

  // 1. Parse links = { hls4, hls2, hls3, hls } cleanly
  const linksMatch = text.match(/links\s*=\s*(\{[^}]+\})/);
  if (linksMatch) {
    const block = linksMatch[1];
    let parsed = null;
    try {
      parsed = JSON.parse(block.replace(/'/g, '"'));
    } catch (_) {
      parsed = {};
      for (const key of ['hls4', 'hls2', 'hls3', 'hls']) {
        const km = block.match(new RegExp(`["']?${key}["']?\\s*:\\s*["']([^"']+)["']`));
        if (km) parsed[key] = km[1];
      }
    }
    if (parsed.hls4) pushUrl(parsed.hls4);
    if (parsed.hls2) pushUrl(parsed.hls2);
    if (parsed.hls) pushUrl(parsed.hls);
    if (parsed.hls3 && /\.(m3u8|mp4)(\?|$)/i.test(parsed.hls3)) pushUrl(parsed.hls3);
  }

  // 2. Fallback patterns (JWPlayer sources, file, m3u8/mp4)
  const patterns = [
    /["']?hls4["']?\s*:\s*["']([^"']+)["']/i,
    /["']?hls2["']?\s*:\s*["']([^"']+)["']/i,
    /sources\s*:\s*\[\s*\{\s*(?:src|file)\s*:\s*["']([^"']+)["']/i,
    /file\s*:\s*["']([^"']+\.(?:m3u8|mp4)[^"']*)["']/i,
    /["']file["']\s*:\s*["']([^"']+\.(?:m3u8|mp4)[^"']*)["']/i,
    /src\s*:\s*["']([^"']+\.(?:m3u8|mp4)[^"']*)["']/i,
    /https?:\/\/[^"'\s]+\.m3u8[^"'\s]*/i,
    /https?:\/\/[^"'\s]+\.mp4[^"'\s]*/i
  ];

  for (const pat of patterns) {
    const m = text.match(pat);
    if (m) pushUrl(m[1] || m[0]);
  }

  return candidates;
}

function buildMirrorQueue(rawUrl) {
  const fixed = fixHostsLinks(normalizeEmbedUrl(rawUrl));
  const queue = [fixed];
  const seen = new Set([fixed]);

  try {
    const u = new URL(fixed);
    const addHost = (host, pathOverride = null) => {
      const next = `https://${host}${pathOverride || (u.pathname + u.search)}`;
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    };

    if (VIDHIDE_HOSTS_RE.test(u.hostname)) {
      const id = u.pathname.split('/').filter(Boolean).pop();
      if (id) {
        addHost('peytonepre.com', `/v/${id}`);
        addHost('smoothpre.com', `/v/${id}`);
      }
    } else if (STREAMWISH_HOSTS_RE.test(u.hostname)) {
      const id = u.pathname.split('/').filter(Boolean).pop();
      if (id) {
        addHost('playnixes.com', `/e/${id}`);
        addHost('vibuxer.com', `/e/${id}`);
      }
    }
  } catch (_) { }

  return queue;
}

async function resolveSingleHost(targetUrl, referer = null, depth = 0) {
  if (!targetUrl || depth > 1) return null;

  let hostOrigin = '';
  try {
    hostOrigin = new URL(targetUrl).origin;
  } catch (_) {
    return null;
  }

  const refererUrl = referer || `${hostOrigin}/`;

  try {
    const res = await axios.get(targetUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        'Referer': refererUrl,
        'Origin': hostOrigin
      },
      timeout: 5500
    });

    if (res.request?.res?.responseUrl) {
      try { hostOrigin = new URL(res.request.res.responseUrl).origin; } catch (_) { }
    }

    const html = res.data;
    if (!html || typeof html !== 'string') return null;

    const candidates = [];
    const packedMatch = html.match(/eval\(function\(p,a,c,k,e,d\)[\s\S]*?\.split\('\|'\)\)\)/);
    if (packedMatch) {
      const unpacked = unpackJs(packedMatch[0]);
      candidates.push(...extractStreamCandidates(unpacked, targetUrl));
    }
    for (const c of extractStreamCandidates(html, targetUrl)) {
      if (!candidates.includes(c)) candidates.push(c);
    }

    // Follow nested iframe once if needed
    if (candidates.length === 0 && depth === 0) {
      const iframeMatch = html.match(/<iframe[^>]+src=["']([^"']+)["']/i);
      if (iframeMatch && !iframeMatch[1].includes('google') && !iframeMatch[1].includes('youtube')) {
        const iframeUrl = resolveRelativeUrl(iframeMatch[1], targetUrl);
        if (iframeUrl && iframeUrl !== targetUrl) {
          return resolveSingleHost(iframeUrl, targetUrl, depth + 1);
        }
      }
    }

    if (candidates.length === 0) return null;

    const outHeaders = {
      'User-Agent': USER_AGENT,
      'Referer': `${hostOrigin}/`,
      'Origin': hostOrigin
    };

    for (const candidateUrl of candidates) {
      const alive = await isStreamAlive(candidateUrl, outHeaders, 2000);
      if (!alive) continue;

      let quality = '1080p';
      if (candidateUrl.includes('.m3u8')) {
        const info = await inspectHlsMaster(candidateUrl, outHeaders, 1600);
        if (info.quality) quality = info.quality;
      }

      return {
        url: candidateUrl,
        quality,
        format: candidateUrl.includes('.m3u8') ? 'hls' : 'mp4',
        headers: outHeaders
      };
    }

    return null;
  } catch (_) {
    return null;
  }
}

async function resolvePacked(rawUrl, referer = null) {
  if (!rawUrl) return null;
  const mirrors = buildMirrorQueue(rawUrl);
  for (const targetUrl of mirrors) {
    const resolved = await resolveSingleHost(targetUrl, referer, 0);
    if (resolved && resolved.url) return resolved;
  }
  return null;
}

async function resolveVidhide(url, referer = null) {
  return resolvePacked(url, referer);
}

async function resolveStreamwish(url, referer = null) {
  return resolvePacked(url, referer);
}

module.exports = {
  fixHostsLinks,
  normalizeEmbedUrl,
  resolvePacked,
  resolveVidhide,
  resolveStreamwish
};
