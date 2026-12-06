const axios = require('axios');
const crypto = require('crypto');
const { addLog } = require('../logger');
const { detectHlsQuality } = require('./validator');

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const DEFAULT_NOISE_PATTERNS = ['@$', '^^', '~@', '%?', '*~', '!!', '#&'];
const VOE_FALLBACK_MIRRORS = ['https://goofy-banana.com'];

const VOE_HOST_PATTERNS = [
  /voe\./i,
  /voe-network/i,
  /voe-unblock/i,
  /voeunbl/i,
  /v-o-e/i,
  /cloudwindow-route/i,
  /repacklab\.com/i,
  /fraudulentwelfare\.com/i,
  /goofy-banana\.com/i,
  /lancewhosedifficult/i,
  /audinorn/i,
  /kristiesoundsimply/i,
  /jilliandescribecompany/i,
  /mikaylaarealike/i,
  /walterprettytheir/i,
  /shannonpersonalcost/i,
  /catherinevdo/i,
  /johnalwayssame/i,
  /christophertobig/i
];

function isVoeServerUrl(url) {
  if (!url || typeof url !== 'string') return false;
  return VOE_HOST_PATTERNS.some(re => re.test(url));
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(parseInt(d, 10)))
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'");
}

function parseNoisePatterns(patternsRaw) {
  if (Array.isArray(patternsRaw) && patternsRaw.length > 0) {
    return patternsRaw.filter(Boolean);
  }
  if (typeof patternsRaw === 'string' && patternsRaw.trim()) {
    const matches = patternsRaw.match(/['"]([^'"]{1,12})['"]/g);
    if (matches && matches.length > 0) {
      return matches.map(s => s.slice(1, -1)).filter(Boolean);
    }
  }
  return DEFAULT_NOISE_PATTERNS;
}

/**
 * Mathematical decoder for VOE encoded stream payload
 */
function voeDecode(encoded, patternsRaw) {
  try {
    if (!encoded || typeof encoded !== 'string') return null;
    const junkPatterns = parseNoisePatterns(patternsRaw);

    // Step 1: Character shift (ROT13)
    let shifted = '';
    for (const char of encoded) {
      let u = char.charCodeAt(0);
      if (u > 64 && u < 91) {
        u = (u - 52) % 26 + 65;
      } else if (u > 96 && u < 123) {
        u = (u - 84) % 26 + 97;
      }
      shifted += String.fromCharCode(u);
    }

    // Step 2: Remove junk strings
    let cleaned = shifted;
    for (const p of junkPatterns) {
      cleaned = cleaned.split(p).join('');
    }

    // Step 3: Base64 decode 1
    const binaryStr = Buffer.from(cleaned, 'base64').toString('binary');
    if (!binaryStr) return null;

    // Step 4: Byte offset shift (-3)
    let shiftedBytes = '';
    for (let i = 0; i < binaryStr.length; i++) {
      shiftedBytes += String.fromCharCode((binaryStr.charCodeAt(i) - 3 + 256) % 256);
    }

    // Step 5: Reverse string and Base64 decode 2
    const reversed = shiftedBytes.split('').reverse().join('');
    const jsonStr = Buffer.from(reversed, 'base64').toString('utf8');

    return jsonStr ? JSON.parse(jsonStr) : null;
  } catch (err) {
    return null;
  }
}

const blockedByHost = new Map();

function getHostKey(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch (_) {
    return 'voe';
  }
}

function mergeCookies(existing, setCookieHeaders) {
  const map = new Map();
  for (const raw of [existing, ...(Array.isArray(setCookieHeaders) ? setCookieHeaders : [])]) {
    if (!raw) continue;
    for (const part of String(raw).split(/;\s*/)) {
      const idx = part.indexOf('=');
      if (idx > 0) {
        const k = part.slice(0, idx).trim();
        if (!/^(path|expires|max-age|domain|samesite|secure|httponly)$/i.test(k)) {
          map.set(k, part.slice(idx + 1));
        }
      }
    }
  }
  return [...map.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

function isBotOrCloudflareHtml(html) {
  if (!html || typeof html !== 'string') return false;
  return /ddos-guard|just a moment|cf-chl|challenge-platform|attention required/i.test(html.slice(0, 4000));
}

function solveAltchaPow(challengeJson) {
  const getField = (key) => {
    const m = challengeJson.match(new RegExp(`"${key}"\\s*:\\s*(?:"([^"]*)"|(\\d+))`));
    return m ? (m[1] !== undefined ? m[1].replace(/\\\//g, '/') : m[2]) : '';
  };

  const algorithm = getField('algorithm');
  if (algorithm && !/pbkdf2\/sha-?256/i.test(algorithm)) return null;

  const nonceHex = getField('nonce');
  const saltHex = getField('salt');
  const keyPrefix = getField('keyPrefix').toLowerCase();
  const cost = parseInt(getField('cost'), 10) || 0;
  const keyLength = parseInt(getField('keyLength'), 10) || 32;

  if (!/^[0-9a-f]+$/i.test(nonceHex) || !/^[0-9a-f]+$/i.test(saltHex) || !/^[0-9a-f]+$/.test(keyPrefix) || cost <= 0) {
    return null;
  }

  const nonceBuf = Buffer.from(nonceHex, 'hex');
  const saltBuf = Buffer.from(saltHex, 'hex');
  const counterBuf = Buffer.allocUnsafe(4);
  const start = Date.now();

  for (let counter = 0; counter < 50000; counter++) {
    if (Date.now() - start > 5500) break;
    counterBuf.writeUInt32BE(counter, 0);
    const passBuf = Buffer.concat([nonceBuf, counterBuf]);
    const derivedHex = crypto.pbkdf2Sync(passBuf, saltBuf, cost, keyLength, 'sha256').toString('hex');
    if (derivedHex.startsWith(keyPrefix)) {
      return { counter, derivedHex, elapsedMs: Date.now() - start };
    }
  }

  return null;
}

async function passVoeAltcha(html, pageUrl, cookieHeader) {
  const tokenInput = (html.match(/<input[^>]+name=["']_token["'][^>]*>/i) || [''])[0];
  const token = decodeHtmlEntities((tokenInput.match(/value=["']([^"']*)["']/i) || [])[1] || '');
  const widget = (html.match(/<altcha-widget\b[^>]*>/i) || [''])[0];
  const challengeAttr = decodeHtmlEntities((widget.match(/\bchallenge(?:-?url)?=["']([^"']+)["']/i) || [])[1] || '').trim();
  if (!token || !challengeAttr) return null;

  let cookie = cookieHeader || '';
  let challengeText = challengeAttr.startsWith('{') ? challengeAttr : '';

  if (!challengeText) {
    const challengeUrl = new URL(challengeAttr, pageUrl).href;
    const chRes = await axios.get(challengeUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        'Referer': pageUrl,
        'Accept': 'application/json, text/plain, */*',
        ...(cookie ? { 'Cookie': cookie } : {})
      },
      timeout: 4500
    });
    cookie = mergeCookies(cookie, chRes.headers?.['set-cookie']);
    challengeText = typeof chRes.data === 'string' ? chRes.data : JSON.stringify(chRes.data || '');
  }

  const solution = solveAltchaPow(challengeText);
  if (!solution) {
    addLog('warn', 'VOE', `No se pudo resolver ALTCHA en ${getHostKey(pageUrl)}`);
    return null;
  }

  let parametersJson = (challengeText.match(/"parameters"\s*:\s*(\{[^{}]*\})/) || [])[1];
  if (!parametersJson) {
    try {
      parametersJson = JSON.stringify(JSON.parse(challengeText).parameters);
    } catch (_) {}
  }
  const signature = (challengeText.match(/"signature"\s*:\s*"([^"]+)"/) || [])[1];
  if (!parametersJson || !signature) return null;

  const payloadB64 = Buffer.from(
    `{"challenge":{"parameters":${parametersJson},"signature":"${signature}"},"solution":{"counter":${solution.counter},"derivedKey":"${solution.derivedHex}","time":1}}`,
    'utf8'
  ).toString('base64');

  const pageOrigin = new URL(pageUrl).origin;
  for (const encodedPayload of [encodeURIComponent(payloadB64), encodeURIComponent(encodeURIComponent(payloadB64))]) {
    try {
      const postRes = await axios.post(
        pageUrl,
        `_token=${encodeURIComponent(token)}&access=0&altcha=${encodedPayload}`,
        {
          headers: {
            'User-Agent': USER_AGENT,
            'Content-Type': 'application/x-www-form-urlencoded',
            'Origin': pageOrigin,
            'Referer': pageUrl,
            ...(cookie ? { 'Cookie': cookie } : {})
          },
          timeout: 5000,
          maxRedirects: 3
        }
      );
      const postHtml = typeof postRes.data === 'string' ? postRes.data : '';
      if (/<script[^>]+type=["']application\/json["']/i.test(postHtml) || /['"](?:mp4|hls)['"]\s*:/i.test(postHtml)) {
        addLog('info', 'VOE', `Desafío ALTCHA superado en ${getHostKey(pageUrl)} (${solution.counter + 1} intentos, ${solution.elapsedMs}ms)`);
        return postHtml;
      }
    } catch (_) {}
  }

  return null;
}

function extractStreamFromVoeHtml(html, currentUrl, refererUrl) {
  if (!html || typeof html !== 'string') return null;

  // Pattern 1: Encoded JSON payload + optional loader script
  const jsonMatch = html.match(/<script[^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>(?:\s*<script[^>]*src=["']([^"']+)["'])?/i);
  if (jsonMatch) {
    let encodedData = null;
    try {
      const parsed = JSON.parse(jsonMatch[1].trim());
      encodedData = Array.isArray(parsed) ? parsed[0] : parsed;
    } catch (_) {
      const fallbackStr = jsonMatch[1].match(/['"]([^'"]+)['"]/);
      if (fallbackStr) encodedData = fallbackStr[1];
    }

    if (encodedData) {
      return {
        type: 'encoded',
        encodedData,
        loaderUrl: jsonMatch[2] ? new URL(jsonMatch[2], currentUrl).href : null,
        currentUrl,
        refererUrl
      };
    }
  }

  // Pattern 2: Direct mp4 / hls in html (supporting base64 aHR0...)
  const directMatch = html.match(/['"](?:hls|mp4)['"]\s*:\s*['"]([^'"]+)['"]/i) ||
                      html.match(/file:\s*['"]([^'"]+\.m3u8[^'"]*)['"]/i);
  if (directMatch) {
    let directUrl = directMatch[1];
    if (/^aHR0/i.test(directUrl)) {
      try {
        directUrl = Buffer.from(directUrl, 'base64').toString('utf8');
      } catch (_) {}
    }
    if (/^https?:\/\//i.test(directUrl)) {
      return {
        type: 'direct',
        directUrl
      };
    }
  }

  return null;
}

async function buildVoeStreamPayload(directUrl, currentUrl) {
  const headers = {
    'User-Agent': USER_AGENT,
    'Referer': currentUrl
  };
  const quality = (directUrl.includes('.m3u8') ? await detectHlsQuality(directUrl, headers, 1600) : null) || '720p';
  return {
    url: directUrl,
    quality,
    server: 'VOE',
    format: directUrl.includes('.m3u8') ? 'hls' : 'mp4',
    headers
  };
}
function buildMirrorFallbackUrls(url) {
  try {
    const u = new URL(url);
    if (!/voe\.|voe-unblock|voeunbl|v-o-e/i.test(u.hostname)) return [];
    const parts = u.pathname.split('/').filter(Boolean);
    const id = parts.pop();
    if (!id || id.length < 6) return [];
    return VOE_FALLBACK_MIRRORS
      .filter(base => !url.startsWith(base))
      .map(base => `${base}/e/${id}`);
  } catch (_) {
    return [];
  }
}

async function resolveSingleVoeUrl(url, referer = null) {
  const hostKey = getHostKey(url);
  if (Date.now() < (blockedByHost.get(hostKey) || 0)) {
    return { blocked: true, stream: null };
  }

  let currentUrl = url;
  let cookie = '';
  let html = '';

  try {
    for (let hop = 0; hop < 3; hop++) {
      const res = await axios.get(currentUrl, {
        headers: {
          'User-Agent': USER_AGENT,
          'Referer': hop === 0 ? (referer || currentUrl) : currentUrl,
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          ...(cookie ? { 'Cookie': cookie } : {})
        },
        timeout: 4500,
        maxRedirects: 3
      });

      cookie = mergeCookies(cookie, res.headers?.['set-cookie']);
      html = typeof res.data === 'string' ? res.data : '';
      currentUrl = res.request?.res?.responseUrl || currentUrl;

      if (isBotOrCloudflareHtml(html)) {
        blockedByHost.set(hostKey, Date.now() + 60000);
        addLog('warn', 'VOE', `VOE bloqueado en ${hostKey} (reto Cloudflare/DDoS-Guard).`);
        return { blocked: true, stream: null };
      }

      const redirectMatch = html.length < 6000 && (
        html.match(/window\.location(?:\.href)?\s*=\s*['"](https?:\/\/[^'"]+)['"]/i) ||
        html.match(/window\.location\.href\s*=\s*['"]([^'"]+)['"]/i)
      );
      if (redirectMatch && redirectMatch[1]) {
        const nextUrl = new URL(redirectMatch[1], currentUrl).href;
        if (nextUrl !== currentUrl) {
          currentUrl = nextUrl;
          continue;
        }
      }
      break;
    }

    if (!html) {
      addLog('warn', 'VOE', `Respuesta no es HTML para ${url}`);
      return { blocked: false, stream: null };
    }

    if (/altcha-widget/i.test(html) && !/<script[^>]*type=["']application\/json["']/i.test(html)) {
      const solvedHtml = await passVoeAltcha(html, currentUrl, cookie);
      if (solvedHtml) html = solvedHtml;
    }

    const extracted = extractStreamFromVoeHtml(html, currentUrl, referer || url);
    if (extracted && extracted.type === 'encoded') {
      let patternsArg = null;
      if (extracted.loaderUrl) {
        try {
          const loaderRes = await axios.get(extracted.loaderUrl, {
            headers: { 'User-Agent': USER_AGENT, 'Referer': currentUrl },
            timeout: 4000
          });
          const loaderCode = typeof loaderRes.data === 'string' ? loaderRes.data : '';
          const patternsMatch = loaderCode.match(/(\[(?:'[^']{1,12}'[\s,]*){4,12}\])/i) ||
                                loaderCode.match(/(\[(?:"[^"]{1,12}"[\s,]*){4,12}\])/i);
          if (patternsMatch) patternsArg = patternsMatch[1];
        } catch (_) {}
      }

      const decodedJson = voeDecode(extracted.encodedData, patternsArg) ||
        (patternsArg ? voeDecode(extracted.encodedData, DEFAULT_NOISE_PATTERNS) : null);

      const directUrl = decodedJson && (decodedJson.source || decodedJson.direct_access_url);
      if (directUrl) {
        addLog('success', 'VOE', `Decodificado con éxito: ${directUrl.slice(0, 60)}...`);
        return {
          blocked: false,
          stream: await buildVoeStreamPayload(directUrl, currentUrl)
        };
      }
    } else if (extracted && extracted.type === 'direct') {
      addLog('success', 'VOE', `Enlace directo encontrado en HTML: ${extracted.directUrl.slice(0, 60)}...`);
      return {
        blocked: false,
        stream: await buildVoeStreamPayload(extracted.directUrl, currentUrl)
      };
    }

    addLog('warn', 'VOE', `No se encontró patrón de video en HTML de ${currentUrl}`);
    return { blocked: false, stream: null };
  } catch (err) {
    if (err.response?.status === 403) {
      blockedByHost.set(hostKey, Date.now() + 60000);
      addLog('warn', 'VOE', `VOE bloqueado en ${hostKey} (Cloudflare 403).`);
      return { blocked: true, stream: null };
    }
    addLog('error', 'VOE', `Fallo al resolver ${url}: ${err.message}`);
    return { blocked: false, stream: null };
  }
}

/**
 * Resolves a VOE (voe.sx or mirrors) embed URL to direct m3u8 or mp4
 */
async function resolveVoe(url, referer = null) {
  if (!url || typeof url !== 'string') return null;
  addLog('info', 'VOE', `Iniciando resolución VOE: ${url}`);

  const primary = await resolveSingleVoeUrl(url, referer);
  if (primary.stream) return primary.stream;

  const mirrorCandidates = buildMirrorFallbackUrls(url);
  for (const mirrorUrl of mirrorCandidates) {
    const mirrorAttempt = await resolveSingleVoeUrl(mirrorUrl, referer || url);
    if (mirrorAttempt.stream) return mirrorAttempt.stream;
  }

  return null;
}

module.exports = {
  voeDecode,
  resolveVoe,
  isVoeServerUrl
};
