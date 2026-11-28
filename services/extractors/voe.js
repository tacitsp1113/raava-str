const axios = require('axios');

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/**
 * Mathematical decoder for VOE encoded stream payload
 */
function voeDecode(encoded, patternsRaw) {
  try {
    const junkPatterns = patternsRaw
      .replace(/^\[|\]$/g, '')
      .split("','")
      .map(n => n.replace(/^'+|'+$/g, ''))
      .map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

    // Step 1: Character shift (modified Caesar/ROT13)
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
    for (const p of junkPatterns) {
      shifted = shifted.replace(new RegExp(p, 'g'), '_');
    }
    const cleaned = shifted.split('_').join('');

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

const { addLog } = require('../logger');

let voeBlockedUntil = 0;

/**
 * Resolves a VOE (voe.sx or mirrors) embed URL to direct m3u8 or mp4
 */
async function resolveVoe(url) {
  // VOE ha sido descartado al 100% del sistema por bloqueos estrictos de Cloudflare 403 en datacenters
  return null;
}

module.exports = {
  voeDecode,
  resolveVoe
};
