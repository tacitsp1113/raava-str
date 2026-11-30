const axios = require('axios');

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/**
 * Resuelve una URL de embed de Ufoload (iframe.andromedans.live) a stream HLS (.m3u8) o MP4
 * @param {string} url - URL del embed (ej. https://iframe.andromedans.live/e/hfr46a557c61)
 * @param {string} referer - Referer del sitio de origen (por defecto https://repelishd.legal/)
 * @returns {Promise<{ url: string, quality: string, headers: object } | null>}
 */
async function resolveUfoload(url, referer = 'https://repelishd.legal/') {
  if (!url) return null;

  try {
    let embedUrl = url.trim();
    if (embedUrl.startsWith('//')) {
      embedUrl = `https:${embedUrl}`;
    } else if (!embedUrl.startsWith('http')) {
      embedUrl = `https://iframe.andromedans.live/e/${embedUrl}`;
    }

    const res = await axios.get(embedUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        'Referer': referer
      },
      timeout: 7000
    });

    const html = res.data;
    if (typeof html !== 'string') return null;

    // 1. Intentar extraer master.m3u8 (tanto si viene escapado \u002F como con barras normales)
    const m3u8Match = html.match(/https?(?::|\\u003A)(?:\\?\/|\\u002F){2}stream\.andromedans\.live(?:\\?\/|\\u002F)[^"'<>\s]+\.m3u8/i);
    if (m3u8Match) {
      let cleanUrl = m3u8Match[0]
        .replace(/\\u002F/g, '/')
        .replace(/\\u003A/g, ':')
        .replace(/\\/g, '');

      return {
        url: cleanUrl,
        quality: '1080p',
        headers: {
          'User-Agent': USER_AGENT,
          'Referer': 'https://iframe.andromedans.live/'
        }
      };
    }

    // 2. Si no hay .m3u8, extraer MP4 en la calidad más alta posible (1080p o 720p)
    const mp4Match = html.match(/https?(?::|\\u003A)(?:\\?\/|\\u002F){2}stream\.andromedans\.live(?:\\?\/|\\u002F)[^"'<>\s]+\.mp4/i);
    if (mp4Match) {
      let cleanUrl = mp4Match[0]
        .replace(/\\u002F/g, '/')
        .replace(/\\u003A/g, ':')
        .replace(/\\/g, '');

      const is720 = cleanUrl.includes('720.mp4');
      return {
        url: cleanUrl,
        quality: is720 ? '720p' : '1080p',
        headers: {
          'User-Agent': USER_AGENT,
          'Referer': 'https://iframe.andromedans.live/'
        }
      };
    }

    return null;
  } catch (err) {
    return null;
  }
}

module.exports = {
  resolveUfoload
};
