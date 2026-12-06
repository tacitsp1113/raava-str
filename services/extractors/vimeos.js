const axios = require('axios');
const { detectHlsQuality } = require('./validator');

function inferVimeosUrlQuality(url) {
  const s = String(url || '').toLowerCase();
  if (/(?:,|_)x(?:,|_|\.|\/)/.test(s) || /(?:,|_)o(?:,|_|\.|\/)/.test(s)) return '1080p';
  if (/(?:,|_)h(?:,|_|\.|\/)/.test(s)) return '720p';
  if (/(?:,|_)n(?:,|_|\.|\/)/.test(s)) return '480p';
  return '720p';
}

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/**
 * Unpacks Dean Edwards JavaScript packed code: eval(function(p,a,c,k,e,d)...)
 */
function unpackJs(packedCode) {
  if (!packedCode || typeof packedCode !== 'string') return '';
  const match = packedCode.match(/}\s*\(\s*['"](.*)['"]\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*['"](.*)['"]\.split\('\|'\)/s);
  if (!match) return packedCode;

  let [, p, a, c, k] = match;
  a = parseInt(a, 10);
  c = parseInt(c, 10);
  const words = k.split('|');

  const toBase = (n, radix) => {
    const chars = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
    let res = '';
    while (n > 0) {
      res = chars[n % radix] + res;
      n = Math.floor(n / radix);
    }
    return res || '0';
  };

  while (c--) {
    const sym = toBase(c, a);
    const rep = words[c] || sym;
    const regex = new RegExp(`\\b${sym}\\b`, 'g');
    p = p.replace(regex, rep);
  }

  return p;
}

/**
 * Resolves a Vimeos (vimeos.net) URL to direct m3u8 stream and subtitles
 */
async function resolveVimeos(url, referer = 'https://vimeos.net/') {
  try {
    let embedUrl = url;
    if (!embedUrl.includes('/embed-') && embedUrl.includes('vimeos.net/')) {
      const id = embedUrl.substring(embedUrl.lastIndexOf('/') + 1);
      embedUrl = `https://vimeos.net/embed-${id}`;
    }

    let html = null;
    let directHeaders = null;
    try {
      const res = await axios.get(embedUrl, {
        headers: {
          'User-Agent': USER_AGENT,
          'Referer': referer
        },
        timeout: 5000
      });
      html = res.data;
      directHeaders = res.headers;
    } catch (directErr) {
      // Fallback al colchón privado de Google Apps Script ante bloqueos de IP
      try {
        const gasUrl = 'https://script.google.com/macros/s/AKfycbxQMdtoQ5ys6hFdMjPHftpkPzNpQSv2HBu768zdamoYZmQpj4gWIs-YZx7-i-I0RrL4/exec?url=' + encodeURIComponent(embedUrl);
        const gasRes = await axios.get(gasUrl, { timeout: 6000 });
        html = gasRes.data;
      } catch (_) {
        return null;
      }
    }

    // Superar el formulario reto JS automático ("Loading video..." / form#playback)
    if (typeof html === 'string' && /id=["']playback["']/i.test(html) && /pg_challenge/i.test(html)) {
      const params = new URLSearchParams();
      for (const tag of html.matchAll(/<input\b[^>]*>/gi)) {
        const nameMatch = tag[0].match(/\bname=["']([^"']+)["']/i);
        if (!nameMatch) continue;
        const valMatch = tag[0].match(/\bvalue=["']([^"']*)["']/i);
        params.append(nameMatch[1], valMatch ? valMatch[1] : '');
      }
      if ([...params.keys()].length > 0) {
        try {
          const setCookie = (directHeaders?.['set-cookie'] || []).map(c => c.split(';')[0]).join('; ');
          const actionMatch = html.match(/<form[^>]+id=["']playback["'][^>]+action=["']([^"']+)["']/i);
          const postUrl = actionMatch ? new URL(actionMatch[1], embedUrl).href : embedUrl;
          const postRes = await axios.post(postUrl, params.toString(), {
            headers: {
              'User-Agent': USER_AGENT,
              'Referer': embedUrl,
              'Origin': new URL(embedUrl).origin,
              'Content-Type': 'application/x-www-form-urlencoded',
              ...(setCookie ? { 'Cookie': setCookie } : {})
            },
            timeout: 5000
          });
          if (typeof postRes.data === 'string') html = postRes.data;
        } catch (_) {
          return null;
        }
      }
    }

    if (!html || typeof html !== 'string') return null;

    // Look for packed script and/or XVSPlaybackGuard grant
    const packedMatch = html.match(/eval\(function\(p,a,c,k,e,d\)[\s\S]*?\.split\('\|'\)\)\)/);
    const unpacked = packedMatch ? unpackJs(packedMatch[0]) : html;
    const sourcesToScan = unpacked === html ? [html] : [unpacked, html];

    const xvsCredMatch = html.match(/XVSPlaybackGuard\.create\(\s*\{[\s\S]*?"credential"\s*:\s*"([0-9a-f]{64})"/i);
    const xvsUrlMatch = html.match(/XVSPlaybackGuard\.create\(\s*\{[\s\S]*?"url"\s*:\s*"([^"]+\.m3u8[^"]*)"/i);

    let streamUrl = xvsUrlMatch ? xvsUrlMatch[1].replace(/\\\//g, '/') : null;
    if (!streamUrl) {
      for (const srcText of sourcesToScan) {
        const m3u8Match = srcText.match(/sources:\s*\[\s*\{\s*file:\s*["']([^"']+\.m3u8[^"']*)["']/i) ||
                          srcText.match(/file:\s*["']([^"']+\.m3u8[^"']*)["']/i) ||
                          srcText.match(/["'](https?:\/\/[^"'\s\\]+\.m3u8[^"'\s\\]*)["']/i);
        if (m3u8Match) {
          streamUrl = m3u8Match[1].replace(/\\\//g, '/');
          break;
        }
      }
    }
    if (!streamUrl) return null;

    // Extract subtitles if present
    const subs = [];
    const seenSubs = new Set();
    for (const srcText of sourcesToScan) {
      for (const sm of srcText.matchAll(/"(https?:\/\/[^"]+\.vtt)"/gi)) {
        const subUrl = sm[1].replace(/\\\//g, '/');
        if (seenSubs.has(subUrl)) continue;
        seenSubs.add(subUrl);
        const lang = subUrl.substring(subUrl.lastIndexOf('_') + 1).replace('.vtt', '');
        subs.push({ lang, url: subUrl });
      }
    }

    const embedOrigin = new URL(embedUrl).origin;
    const outHeaders = {
      'User-Agent': USER_AGENT,
      'Referer': `${embedOrigin}/`,
      'Origin': embedOrigin
    };
    if (xvsCredMatch) {
      outHeaders['X-XVS-Playback'] = xvsCredMatch[1];
    }

    const detectedQuality = (await detectHlsQuality(streamUrl, outHeaders, 1600)) || inferVimeosUrlQuality(streamUrl);

    return {
      url: streamUrl,
      quality: detectedQuality,
      format: 'hls',
      headers: outHeaders,
      subtitles: subs
    };
  } catch (err) {
    return null;
  }
}

module.exports = {
  unpackJs,
  resolveVimeos
};
