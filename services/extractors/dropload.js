const axios = require('axios');

/**
 * Desempaquetador Dean Edwards p,a,c,k,e,d estándar
 */
function unpack(packed) {
  try {
    const match = packed.match(/eval\(function\(p,a,c,k,e,d\)[\s\S]+?\.split\('\|'\)\)\)/);
    if (!match) return null;
    const code = match[0].replace(/^eval/, '');
    // Ejecución segura de la función de reemplazo de cadenas del packer
    return Function(`"use strict"; return (${code});`)();
  } catch (err) {
    return null;
  }
}

/**
 * Resuelve una URL de Dropload / dr0pstream a su stream directo .m3u8
 * @param {string} url - URL del embed de dropload (ej. https://dr0pstream.com/e/xxxxx)
 * @returns {Promise<{ url: string, headers: object } | null>}
 */
async function resolveDropload(url) {
  if (!url) return null;
  try {
    // Asegurar formato https
    let embedUrl = url;
    if (!embedUrl.startsWith('http')) embedUrl = `https://${embedUrl}`;

    const res = await axios.get(embedUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Referer': 'https://playlatinsrc.co/'
      },
      timeout: 7000
    });

    const html = res.data;
    if (typeof html !== 'string') return null;

    // Buscar bloque empaquetado jwplayer
    const unpacked = unpack(html);
    const content = unpacked || html;

    // Extraer URL .m3u8
    const m3u8Match = content.match(/https?:\/\/[^"'\s]+\.m3u8[^"'\s]*/i);
    if (!m3u8Match) {
      // Intentar mp4 alternativo
      const mp4Match = content.match(/https?:\/\/[^"'\s]+\.mp4[^"'\s]*/i);
      if (mp4Match) {
        return {
          url: mp4Match[0],
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            'Referer': 'https://dr0pstream.com/'
          }
        };
      }
      return null;
    }

    const streamUrl = m3u8Match[0];
    return {
      url: streamUrl,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Referer': 'https://dr0pstream.com/'
      }
    };
  } catch (err) {
    return null;
  }
}

module.exports = {
  resolveDropload
};
