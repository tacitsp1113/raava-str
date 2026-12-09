const axios = require('axios');
const crypto = require('crypto');
const { isStreamAlive, inspectHlsMaster } = require('./validator');

const BASE_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const DEFAULT_DEVICE_ID = crypto.randomBytes(16).toString('hex');

function b64uDecode(str) {
  let s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4 !== 0) s += '=';
  return Buffer.from(s, 'base64');
}

function b64uEncode(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

function generateP256Attestation(nonce) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const sig = crypto.sign('sha256', Buffer.from(String(nonce), 'utf8'), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363'
  });
  const jwk = publicKey.export({ format: 'jwk' });
  return {
    signature: b64uEncode(sig),
    publicKey: { crv: 'P-256', ext: true, key_ops: ['verify'], kty: 'EC', x: jwk.x, y: jwk.y }
  };
}

const POW_WORDS = 512;
const POW_MASK = POW_WORDS - 1;

function rotl32(v, bits) {
  return ((v << bits) | (v >>> (32 - bits))) >>> 0;
}

function qrStep(s) {
  s[0] = (s[0] + s[1]) >>> 0; s[3] = rotl32(s[3] ^ s[0], 16);
  s[2] = (s[2] + s[3]) >>> 0; s[1] = rotl32(s[1] ^ s[2], 12);
  s[0] = (s[0] + s[1]) >>> 0; s[3] = rotl32(s[3] ^ s[0], 8);
  s[2] = (s[2] + s[3]) >>> 0; s[1] = rotl32(s[1] ^ s[2], 7);
}

function hashPowLuna(texto) {
  const s = new Uint32Array([1779033703, 3144134277, 1013904242, 2773480762]);
  for (let i = 0; i < texto.length; i++) {
    s[0] = (s[0] + (texto.charCodeAt(i) & 255)) >>> 0;
    s[0] = rotl32(s[0], 7);
    qrStep(s);
  }
  for (let i = 0; i < 8; i++) qrStep(s);
  const mem = new Uint32Array(POW_WORDS);
  for (let i = 0; i < POW_WORDS; i++) {
    qrStep(s);
    mem[i] = (s[0] ^ s[2]) >>> 0;
  }
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < POW_WORDS; i++) {
      const idx = mem[i] & POW_MASK;
      let val = (mem[i] + mem[idx]) >>> 0;
      val = rotl32(val, 13);
      val = (val ^ (Math.imul(mem[(i + 1) & POW_MASK], 2654435761) >>> 0)) >>> 0;
      mem[i] = val;
      s[0] = (s[0] ^ val) >>> 0;
      qrStep(s);
    }
  }
  const out = new Uint32Array(8);
  const stride = POW_WORDS / 8;
  for (let i = 0; i < 8; i++) {
    qrStep(s);
    let acc = s[0];
    const base = i * stride;
    for (let j = 0; j < stride; j++) {
      const w = mem[base + j];
      acc = (acc + w) >>> 0;
      acc = rotl32(acc, 5);
      acc = (acc ^ (Math.imul(w, 2246822519) >>> 0)) >>> 0;
    }
    out[i] = (acc ^ s[2]) >>> 0;
  }
  return out;
}

function leadingZeros(words) {
  let n = 0;
  for (let i = 0; i < words.length; i++) {
    if (words[i] === 0) {
      n += 32;
      continue;
    }
    return n + Math.clz32(words[i]);
  }
  return n;
}

async function solvePow(nonce, difficulty, maxMs) {
  if (!(difficulty > 0)) return '0';
  const prefix = `${nonce}:`;
  const start = Date.now();
  for (let n = 0; ; n++) {
    if (leadingZeros(hashPowLuna(prefix + n)) >= difficulty) return String(n);
    if ((n & 1023) === 1023) {
      if (Date.now() - start > maxMs) return null;
      await new Promise((r) => setTimeout(r, 0));
    }
  }
}

let cachedCaptchaToken = null;
let pendingCaptcha = null;
let sharedDeviceId = DEFAULT_DEVICE_ID;
let sharedViewerId = null;

async function obtainCaptchaToken(playbackDomain, videoId, fingerprint, playbackHeaders) {
  if (cachedCaptchaToken && Date.now() < cachedCaptchaToken.expiresAt) {
    return cachedCaptchaToken.token;
  }
  if (pendingCaptcha && pendingCaptcha.domain === playbackDomain) {
    return pendingCaptcha.promise;
  }
  const promise = (async () => {
    try {
      const capRes = await axios.post(
        `${playbackDomain}/api/videos/${videoId}/embed/captcha`,
        { fingerprint },
        { headers: playbackHeaders, timeout: 5000 }
      );
      const cap = capRes.data || {};
      const sol = await solvePow(String(cap.pow_nonce || ''), Number(cap.pow_difficulty) || 0, 8500);
      if (sol === null) return null;

      const verRes = await axios.post(
        `${playbackDomain}/api/videos/${videoId}/embed/captcha/verify`,
        { pow_token: cap.pow_token, solution: sol, fingerprint },
        { headers: playbackHeaders, timeout: 5000 }
      );
      if (!verRes.data || verRes.data.status !== 'ok' || !verRes.data.token) return null;
      cachedCaptchaToken = {
        token: verRes.data.token,
        expiresAt: Date.now() + Math.max(60, (Number(verRes.data.expires_in) || 600) - 30) * 1000
      };
      return verRes.data.token;
    } catch (_) {
      return null;
    } finally {
      if (pendingCaptcha && pendingCaptcha.promise === promise) {
        pendingCaptcha = null;
      }
    }
  })();
  pendingCaptcha = { domain: playbackDomain, promise };
  return promise;
}

function aesGcmDecrypt(key, iv, payloadWithTag) {
  if (payloadWithTag.length < 16) throw new Error('Payload too short');
  const tag = payloadWithTag.subarray(payloadWithTag.length - 16);
  const ciphertext = payloadWithTag.subarray(0, payloadWithTag.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

function decryptPlayback(playbackData) {
  const iv = b64uDecode(playbackData.iv);
  const payload = b64uDecode(playbackData.payload);
  const allParts = (playbackData.key_parts || []).map(b64uDecode);

  const keyAttempts = [];
  const shortParts = allParts.filter((p) => p.length === 16);
  if (shortParts.length >= 2) {
    keyAttempts.push(Buffer.concat([shortParts[0], shortParts[1]]));
  }
  if (allParts.length >= 2) {
    const firstTwo = Buffer.concat([allParts[0], allParts[1]]);
    keyAttempts.push(crypto.createHash('sha256').update(firstTwo).digest());
    if (firstTwo.length === 32) keyAttempts.push(firstTwo);
  }
  if (shortParts.length >= 2) {
    keyAttempts.push(crypto.createHash('sha256').update(Buffer.concat([shortParts[0], shortParts[1]])).digest());
  }
  if (allParts.length > 0) {
    keyAttempts.push(crypto.createHash('sha256').update(Buffer.concat(allParts)).digest());
  }

  let lastErr = null;
  for (const key of keyAttempts) {
    if (key.length !== 32) continue;
    try {
      const jsonStr = aesGcmDecrypt(key, iv, payload).replace(/^\uFEFF/, '');
      const parsed = JSON.parse(jsonStr);
      const sources = parsed.sources || parsed.source || [];
      if (Array.isArray(sources) && sources.length > 0) {
        const m3u8 = sources.find((s) => s && /m3u8/i.test(s.url || ''));
        return (m3u8 || sources[0]).url || null;
      }
      if (typeof sources === 'string') return sources;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('FileMoon decrypt failed');
}

async function resolveFilemoon(url) {
  if (!url) return null;
  const matcher = String(url).match(/\/(?:e|d|download)\/([a-zA-Z0-9]+)/);
  if (!matcher) return null;

  const videoId = matcher[1];
  const originMatch = String(url).match(/^(https?:\/\/[^/]+)/);
  if (!originMatch) return null;
  const currentDomain = originMatch[1];

  try {
    const detailsRes = await axios.get(`${currentDomain}/api/videos/${videoId}/embed/details`, {
      headers: {
        'User-Agent': BASE_UA,
        'Accept': '*/*',
        'Referer': url,
        'X-Embed-Parent': url
      },
      timeout: 5500
    });

    const embedFrameUrl = detailsRes.data && detailsRes.data.embed_frame_url;
    if (!embedFrameUrl) return null;
    const playbackDomain = new URL(embedFrameUrl).origin;
    const authHeaders = {
      'User-Agent': BASE_UA,
      'Referer': embedFrameUrl,
      'Origin': playbackDomain
    };

    // Up to 2 attestation rounds to attain >= 0.85 confidence when viewer/device already exist
    let attest = null;
    for (let round = 0; round < 2; round++) {
      const chRes = await axios.post(`${playbackDomain}/api/videos/access/challenge`, {}, { headers: authHeaders, timeout: 5000 });
      const { challenge_id: challengeId, nonce } = chRes.data || {};
      if (!challengeId || !nonce) break;

      const viewerId = sharedViewerId || crypto.randomBytes(16).toString('hex');
      const { signature, publicKey } = generateP256Attestation(nonce);

      const attRes = await axios.post(`${playbackDomain}/api/videos/access/attest`, {
        viewer_id: viewerId,
        device_id: sharedDeviceId,
        challenge_id: challengeId,
        nonce,
        signature,
        public_key: publicKey,
        client: {
          user_agent: BASE_UA,
          architecture: 'x86',
          bitness: '64',
          platform: 'Windows',
          platform_version: '10.0.0',
          pixel_ratio: 1,
          screen_width: 1920,
          screen_height: 1080,
          languages: ['en-US']
        },
        storage: {
          cookie: viewerId,
          local_storage: viewerId,
          indexed_db: `${viewerId}:${sharedDeviceId}`,
          cache_storage: `${viewerId}:${sharedDeviceId}`
        },
        attributes: { entropy: 'high' }
      }, { headers: authHeaders, timeout: 5000 });

      if (!attRes.data || !attRes.data.token) break;
      attest = attRes.data;
      if (attest.viewer_id) sharedViewerId = attest.viewer_id;
      if (attest.device_id) sharedDeviceId = attest.device_id;
      if ((Number(attest.confidence) || 0) >= 0.85) break;
    }

    if (!attest || !attest.token) return null;

    const fingerprint = {
      token: attest.token,
      viewer_id: attest.viewer_id || sharedViewerId || crypto.randomBytes(16).toString('hex'),
      device_id: attest.device_id || sharedDeviceId,
      confidence: attest.confidence
    };

    const playbackHeaders = {
      ...authHeaders,
      'X-Embed-Parent': `${currentDomain}/e/${videoId}`
    };

    let playbackResp = null;
    if (cachedCaptchaToken && Date.now() < cachedCaptchaToken.expiresAt) {
      try {
        const r = await axios.post(
          `${playbackDomain}/api/videos/${videoId}/embed/playback`,
          { fingerprint },
          { headers: { ...playbackHeaders, 'X-Captcha-Token': cachedCaptchaToken.token }, timeout: 5000 }
        );
        playbackResp = r.data;
      } catch (_) {
        cachedCaptchaToken = null;
      }
    }

    if (!playbackResp || !playbackResp.playback) {
      try {
        const r = await axios.post(
          `${playbackDomain}/api/videos/${videoId}/embed/playback`,
          { fingerprint },
          { headers: playbackHeaders, timeout: 5000 }
        );
        playbackResp = r.data;
      } catch (err) {
        const status = err.response && err.response.status;
        if (status !== 428 && !/captcha/i.test(String(err.response?.data || ''))) {
          throw err;
        }
        const token = await obtainCaptchaToken(playbackDomain, videoId, fingerprint, playbackHeaders);
        if (!token) return null;
        const r2 = await axios.post(
          `${playbackDomain}/api/videos/${videoId}/embed/playback`,
          { fingerprint },
          { headers: { ...playbackHeaders, 'X-Captcha-Token': token }, timeout: 5000 }
        );
        playbackResp = r2.data;
      }
    }

    if (!playbackResp || !playbackResp.playback) return null;
    const rawStreamUrl = decryptPlayback(playbackResp.playback);
    if (!rawStreamUrl) return null;

    const outHeaders = {
      Referer: embedFrameUrl,
      'User-Agent': BASE_UA,
      Origin: currentDomain
    };

    const alive = await isStreamAlive(rawStreamUrl, outHeaders, 2000);
    if (!alive) return null;

    let quality = '1080p';
    if (rawStreamUrl.includes('.m3u8')) {
      const info = await inspectHlsMaster(rawStreamUrl, outHeaders, 1600);
      if (info.quality) quality = info.quality;
    }

    return {
      url: rawStreamUrl,
      quality,
      format: rawStreamUrl.includes('.m3u8') ? 'hls' : 'mp4',
      headers: outHeaders
    };
  } catch (_) {
    return null;
  }
}

module.exports = {
  resolveFilemoon
};
