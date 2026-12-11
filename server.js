const express = require('express');
const path = require('path');
const { getRouter } = require('stremio-addon-sdk');
const { addonInterface, manifest, resolveStreams, parseConfig, DEFAULT_CONFIG } = require('./addon');
const { getHlsRelayPlaylist, decodeHlsRelayToken, fetchLeafTiktokPlaylist } = require('./services/extractors/validator');
const { renderConfigPage } = require('./views/configure');

const app = express();
const PORT = process.env.PORT || 7000;

app.use(express.json());

// Middleware CORS universal y manejo de preflight OPTIONS para Stremio Web y apps nativas
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  next();
});

// Logo estático
app.get('/logo.png', (req, res) => {
  res.sendFile(path.join(__dirname, 'logo.png'));
});

// --- ENDPOINTS CONFIGURABLES DE STREMIO ---

function checkIsVercel(req) {
  const host = (req.headers['x-forwarded-host'] || req.get('host') || '').toLowerCase();
  return host.includes('vercel.app') || process.env.VERCEL === '1';
}

function getPublicBaseUrl(req) {
  const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = (req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
  return host ? `${proto}://${host}` : null;
}

// Endpoint ligero para entregar playlists .m3u8 de texto (segmentos directos en tiktokcdn.com)
app.get('/hls/:id.m3u8', (req, res) => {
  const text = getHlsRelayPlaylist(req.params.id);
  if (!text) {
    return res.status(404).type('text/plain').send('#EXTM3U\n');
  }
  res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.send(text);
});

// Endpoint stateless (para Vercel serverless y fallback sin estado en memoria)
app.get('/hls/r/:token.m3u8', async (req, res) => {
  const payload = decodeHlsRelayToken(req.params.token);
  if (!payload) {
    return res.status(400).type('text/plain').send('#EXTM3U\n');
  }
  const relay = await fetchLeafTiktokPlaylist(payload.url, payload.headers, 3500);
  if (!relay || !relay.text) {
    return res.status(404).type('text/plain').send('#EXTM3U\n');
  }
  res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.send(relay.text);
});

function getCustomManifest(isVercel, qInfo = null, streamInfo = null, provInfo = null) {
  const name = isVercel ? 'TACIT ANIME' : 'TACIT CINEMA';
  const id = isVercel ? 'org.tacit.str.vercel' : 'org.tacit.str';
  const serverTag = isVercel ? 'Vercel ⚡' : 'Render ☁️';
  let description = isVercel
    ? '⚡ Servidor Vercel · Especialidades: Anime, Doramas, Donghua y Retro · Streaming Directo HTTPS'
    : '⚡ Servidor Render · Principal: Hollywood, Estrenos y Series Top · Streaming Directo HTTPS';

  if (qInfo && streamInfo) {
    const pTag = provInfo ? ` (${provInfo})` : '';
    description = `⚡ Servidor ${serverTag}${pTag} · [${qInfo}] · ${streamInfo}`;
  }

  return {
    ...manifest,
    id,
    name,
    description
  };
}

// Endpoint de Manifiesto Base: /manifest.json
app.get('/manifest.json', (req, res) => {
  const isVercel = checkIsVercel(req);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.json(getCustomManifest(isVercel));
});

// Endpoint de Manifiesto Configurado: /:configuration/manifest.json
app.get('/:configuration/manifest.json', (req, res) => {
  const isVercel = checkIsVercel(req);
  const config = parseConfig(req.params.configuration, isVercel);

  const activeProvs = (config.providers?.movie || config.providers?.series || []);
  const provInfo = config.autoProviders
    ? `Automático · ${activeProvs.length} fuentes`
    : `${activeProvs.length} fuentes activas`;
  const qInfo = (config.qualities || ['1080p']).map(q => q.toUpperCase()).join(' · ');
  const streamInfo = `máx ${config.maxTotalWebStreams || 25} streams`;

  const customManifest = getCustomManifest(isVercel, qInfo, streamInfo, provInfo);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.json(customManifest);
});

// Endpoint de Streams Configurado: /:configuration/stream/:type/:id.json
app.get('/:configuration/stream/:type/:id.json', async (req, res) => {
  const { type, id } = req.params;
  const configParam = req.params.configuration;
  const isVercel = checkIsVercel(req);

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  try {
    const cleanId = id.replace('.json', '');
    const relayBase = getPublicBaseUrl(req);
    const result = await resolveStreams(type, cleanId, configParam, isVercel, relayBase);
    res.json(result);
  } catch (err) {
    console.error('[TACIT Config Server Error]:', err);
    res.json({ streams: [] });
  }
});

// Endpoint de Streams Directo (sin configuración previa): /stream/:type/:id.json
app.get('/stream/:type/:id.json', async (req, res) => {
  const { type, id } = req.params;
  const isVercel = checkIsVercel(req);

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  try {
    const cleanId = id.replace('.json', '');
    const relayBase = getPublicBaseUrl(req);
    const result = await resolveStreams(type, cleanId, null, isVercel, relayBase);
    res.json(result);
  } catch (err) {
    console.error('[TACIT Direct Server Error]:', err);
    res.json({ streams: [] });
  }
});

// Router estándar del SDK de Stremio (para llamadas directas sin configuracion)
const defaultRouter = getRouter(addonInterface);
app.use(defaultRouter);

// --- PÁGINA INTERACTIVA DE CONFIGURACIÓN E INSTALACIÓN ---
function handleConfigPage(req, res) {
  const host = req.get('host');
  const protocol = req.headers['x-forwarded-proto'] || req.protocol;
  const baseUrl = `${protocol}://${host}`;
  const initialConfig = req.params && req.params.configuration
    ? parseConfig(req.params.configuration, checkIsVercel(req))
    : null;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.send(renderConfigPage(initialConfig, baseUrl));
}

app.get('/', handleConfigPage);
app.get('/configure', handleConfigPage);
app.get('/:configuration/configure', handleConfigPage);

// --- DIAGNÓSTICO Y ESTADO DE PROVEEDORES ---
const { handleStatusPage } = require('./services/health');
const { renderLogsHtml, getLogs } = require('./services/logger');
app.get('/status', handleStatusPage);

// --- MONITOR DE LOGS EN VIVO ---
app.get('/logs', (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(renderLogsHtml());
});
app.get('/api/logs', (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.json(getLogs());
});
app.get('/debug/test-voe', async (req, res) => {
  const { resolveVoe } = require('./services/extractors/voe');
  const testUrl = req.query.url || 'https://voe.sx/e/v8fb10gqo1f3';
  const result = await resolveVoe(testUrl);
  res.json({ testUrl, result, recentLogs: getLogs().slice(0, 8) });
});



// Iniciar Servidor
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`[TACIT STR] Servidor corriendo en el puerto ${PORT}`);
    console.log(`[TACIT STR] URL de Configuración: http://localhost:${PORT}/configure`);
    console.log(`[TACIT STR] URL del Manifiesto: http://localhost:${PORT}/manifest.json`);
  });
}

module.exports = app;
