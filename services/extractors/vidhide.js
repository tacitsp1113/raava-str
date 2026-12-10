const axios = require('axios');
const { unpackJs } = require('./vimeos');
const { isStreamAlive, inspectHlsMaster, isIpLockedServer } = require('./validator');

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const VIDHIDE_HOSTS_RE = /(?:vidhide(?:vip|pre|pro|hub|plus)?|dhtpre|mivalyo|dinisglows|dintezuvio|minochinos|morencius|peytonepre|smoothpre|ryderjet|filelions|dramiyos)\.(?:com|to|cc|sx)/i;
const STREAMWISH_HOSTS_RE = /(?:streamwish|hglink|swdyu|cybervynx|dumbalag|hlswish|strwish|wishembed|wishfast|playnixes|vibuxer|hanerix)\.(?:com|to|pro|top|xyz)/i;

function fixHostsLinks(url) {
  if (!url) return '';
  return String(url)
    .replace(/^https?:\/\/(?:www\.)?hglink\.to/i, 'https://playnixes.com')
    .replace(/^https?:\/\/(?:www\.)?streamwish\.to/i, 'https://playnixes.com')
    .replace(/^https?:\/\/(?:www\.)?swdyu\.com/i, 'https://playnixes.com')
    .replace(/^https?:\/\/(?:www\.)?cybervynx\.com/i, 'https://playnixes.com')
    .replace(/^https?:\/\/(?:www\.)?dumbalag\.com/i, 'https://playnixes.com')
    .replace(/^https?:\/\/(?:www\.)?strwish\.com/i, 'https://playnixes.com')
    .replace(/^https?:\/\/(?:www\.)?hlswish\.com/i, 'https://playnixes.com')
    .replace(/^https?:\/\/(?:www\.)?vidhidevip\.com/i, 'https://peytonepre.com')
    .replace(/^https?:\/\/(?:www\.)?vidhidepre\.com/i, 'https://peytonepre.com')
    .replace(/^https?:\/\/(?:www\.)?vidhidepro\.com/i, 'https://peytonepre.com')
    .replace(/^https?:\/\/(?:www\.)?mivalyo\.com/i, 'https://peytonepre.com')
    .replace(/^https?:\/\/(?:www\.)?dinisglows\.com/i, 'https://peytonepre.com')
    .replace(/^https?:\/\/(?:www\.)?dhtpre\.com/i, 'https://peytonepre.com')
    .replace(/^https?:\/\/(?:www\.)?dintezuvio\.com/i, 'https://peytonepre.com')
    .replace(/^https?:\/\/(?:www\.)?minochinos\.com/i, 'https://peytonepre.com')
    .replace(/^https?:\/\/(?:www\.)?morencius\.com/i, 'https://peytonepre.com')
    .replace(/^https?:\/\/(?:www\.)?filelions\.to/i, 'https://peytonepre.com')
    .replace(/^https?:\/\/(?:www\.)?filelions\.com/i, 'https://peytonepre.com')
    .replace(/^https?:\/\/(?:www\.)?filemoon\.link/i, 'https://filemoon.sx')
    .replace(/^https?:\/\/(?:www\.)?sblona\.com/i, 'https://watchsb.com')
    .replace(/^https?:\/\/(?:www\.)?lulu\.st/i, 'https://lulustream.com')
    .replace(/^https?:\/\/(?:www\.)?uqload\.io/i, 'https://uqload.com')
    .replace(/^https?:\/\/(?:www\.)?do7go\.com/i, 'https://dood.la');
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

const BLOCKED_HLS2_RE = /premilkyway|acek-cdn|cdn-centaurus|virtualworldbuilder|travelphotography|onlinecoursecreator|careercoachingtips|zilla-networks/i;

/**
 * Extracts ordered stream URL candidates from packed/unpacked player HTML,
 * strictly keeping hls4 (/stream/ via tiktokcdn) and discarding IP/ASN-locked hls2/hls3 CDNs.
 */
function extractStreamCandidates(text, baseUrl) {
  if (!text) return [];
  const candidates = [];
  const seen = new Set();
  const pushUrl = (raw) => {
    const abs = resolveRelativeUrl(raw, baseUrl);
    if (!abs || seen.has(abs)) return;
    if (isIpLockedServer(abs) || BLOCKED_HLS2_RE.test(abs)) return;
    seen.add(abs);
    candidates.push(abs);
  };

  // 1. Strictly extract hls4 from links = { hls4, hls2, hls3, hls }
  const linksMatch = text.match(/links\s*=\s*(\{[^}]+\})/);
  if (linksMatch) {
    const block = linksMatch[1];
    let parsed = null;
    try {
      parsed = JSON.parse(block.replace(/'/g, '"'));
    } catch (_) {
      parsed = {};
      const km = block.match(/["']?hls4["']?\s*:\s*["']([^"']+)["']/);
      if (km) parsed.hls4 = km[1];
    }
    if (parsed.hls4) pushUrl(parsed.hls4);
    return candidates;
  }

  // 2. Fallback patterns (only /stream/ or non-hls2 direct streams)
  const patterns = [
    /["']?hls4["']?\s*:\s*["']([^"']+)["']/i,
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
