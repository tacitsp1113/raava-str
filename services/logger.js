/**
 * Sistema de Logs y Diagnóstico en Vivo con Buffer Circular en Memoria
 * Permite monitorear en tiempo real cada fase del pipeline:
 * 1. Búsqueda web
 * 2. Comparación y descarte de remakes
 * 3. Localización de episodios
 * 4. Extracción y validación de servidores
 */

const MAX_LOGS = 120;
const logsBuffer = [];

function addLog(type, tag, message, details = null) {
  const time = new Date().toLocaleTimeString('es-MX', { hour12: false });
  const entry = {
    id: Date.now() + Math.random(),
    time,
    type, // 'info' | 'success' | 'warn' | 'error'
    tag,  // 'CineCalidad' | 'Cuevana' | 'HackStore' | 'RepelisHD' | 'PelisPlus' | 'Stremio' | 'TACIT'
    message,
    details
  };

  logsBuffer.unshift(entry);
  if (logsBuffer.length > MAX_LOGS) {
    logsBuffer.pop();
  }

  // Imprimir en consola de Render con formato legible y descriptivo
  const prefix = `[${time}] [${tag}]`;
  if (type === 'error') {
    console.error(`${prefix} ❌ ${message}`, details ? JSON.stringify(details) : '');
  } else if (type === 'warn') {
    console.warn(`${prefix} ⚠️ ${message}`, details ? JSON.stringify(details) : '');
  } else if (type === 'success') {
    console.log(`${prefix} ✅ ${message}`, details ? JSON.stringify(details) : '');
  } else {
    console.log(`${prefix} ℹ️ ${message}`, details ? JSON.stringify(details) : '');
  }
}

function getLogs() {
  return logsBuffer;
}

function clearLogs() {
  logsBuffer.length = 0;
}

function renderLogsHtml() {
  const logs = getLogs();
  const rows = logs.map(l => {
    let color = '#38bdf8';
    let icon = 'ℹ️';
    if (l.type === 'success') { color = '#34d399'; icon = '✅'; }
    else if (l.type === 'warn') { color = '#fbbf24'; icon = '⚠️'; }
    else if (l.type === 'error') { color = '#f87171'; icon = '❌'; }

    return `
      <div style="padding: 10px 14px; border-bottom: 1px solid rgba(255,255,255,0.06); display: flex; gap: 12px; align-items: flex-start; font-size: 0.86rem;">
        <span style="color: #64748b; font-family: monospace; font-size: 0.78rem; min-width: 65px;">${l.time}</span>
        <span style="color: ${color}; font-weight: 700; min-width: 120px; font-size: 0.8rem; background: rgba(255,255,255,0.03); padding: 2px 6px; border-radius: 4px; text-align: center;">${icon} ${l.tag}</span>
        <div style="flex: 1; word-break: break-word;">
          <div style="color: #f1f5f9; font-weight: 500;">${l.message}</div>
          ${l.details ? `<pre style="font-family: monospace; font-size: 0.76rem; color: #94a3b8; margin-top: 5px; background: rgba(0,0,0,0.4); padding: 8px; border-radius: 6px; overflow-x: auto; border: 1px solid rgba(255,255,255,0.04);">${typeof l.details === 'object' ? JSON.stringify(l.details, null, 2) : l.details}</pre>` : ''}
        </div>
      </div>
    `;
  }).join('');

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>TACIT STR - Monitor de Diagnóstico y Logs</title>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;600&display=swap" rel="stylesheet">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: 'Plus Jakarta Sans', sans-serif; }
    body { background: #070b14; color: #f1f5f9; min-height: 100vh; padding: 24px 16px; display: flex; flex-direction: column; align-items: center; }
    .container { max-width: 1000px; width: 100%; background: rgba(13, 19, 33, 0.95); border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 20px; box-shadow: 0 25px 50px rgba(0,0,0,0.7); overflow: hidden; }
    .header { padding: 20px 24px; background: linear-gradient(90deg, rgba(14, 165, 233, 0.12), rgba(16, 185, 129, 0.06)); border-bottom: 1px solid rgba(255, 255, 255, 0.08); display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; }
    .title { font-size: 1.25rem; font-weight: 800; display: flex; align-items: center; gap: 8px; color: #00d2ff; }
    .badge { font-family: 'JetBrains Mono', monospace; font-size: 0.75rem; color: #34d399; background: rgba(16, 185, 129, 0.12); border: 1px solid rgba(16, 185, 129, 0.3); padding: 4px 10px; border-radius: 6px; }
    .controls { display: flex; gap: 8px; }
    .btn { background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.12); color: #fff; padding: 7px 14px; border-radius: 8px; font-size: 0.8rem; font-weight: 600; cursor: pointer; text-decoration: none; transition: 0.2s; display: inline-flex; align-items: center; gap: 6px; }
    .btn:hover { background: rgba(0, 210, 255, 0.2); border-color: #00d2ff; }
    .btn.btn-cyan { background: rgba(0, 210, 255, 0.15); border-color: rgba(0, 210, 255, 0.4); color: #38bdf8; }
    .btn.btn-cyan:hover { background: #00d2ff; color: #040914; }
    .logs-box { max-height: 75vh; overflow-y: auto; }
    .empty { padding: 50px 20px; text-align: center; color: #64748b; font-size: 0.95rem; }
    .toast { position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%) translateY(100px); background: #00d2ff; color: #040914; padding: 10px 20px; border-radius: 999px; font-weight: 800; font-size: 0.85rem; transition: transform 0.25s, opacity 0.25s; opacity: 0; pointer-events: none; z-index: 100; box-shadow: 0 10px 25px rgba(0,210,255,0.4); }
    .toast.show { transform: translateX(-50%) translateY(0); opacity: 1; }
  </style>
  <script>
    function showToast(msg) {
      const t = document.getElementById('toast');
      if (t) {
        t.textContent = msg;
        t.classList.add('show');
        setTimeout(() => t.classList.remove('show'), 2000);
      }
    }

    function formatEntry(l) {
      let str = '[' + l.time + '] [' + l.tag + '] ' + l.message;
      if (l.details) {
        str += '\\n' + (typeof l.details === 'object' ? JSON.stringify(l.details, null, 2) : l.details);
      }
      return str;
    }

    function copiarLogs(tipo) {
      fetch('/api/logs')
        .then(res => res.json())
        .then(logs => {
          if (!logs || logs.length === 0) return showToast('No hay logs para copiar');
          let seleccion = [];
          if (tipo === 'ultimo') {
            seleccion = logs.slice(0, 1);
          } else if (tipo === '2') {
            seleccion = logs.slice(0, 2);
          } else if (tipo === 'peticion') {
            // Extraer hasta la última petición de Stremio
            let cut = logs.findIndex((l, i) => i > 0 && (l.tag === 'Stremio' || l.message.includes('Petición:')));
            seleccion = cut > 0 ? logs.slice(0, cut) : logs.slice(0, 15);
          } else {
            seleccion = logs;
          }
          const texto = seleccion.map(formatEntry).join('\\n\\n');
          navigator.clipboard.writeText(texto).then(() => {
            showToast('✅ Copiado al portapapeles (' + seleccion.length + ' eventos)');
          }).catch(() => {
            showToast('❌ Error copiando al portapapeles');
          });
        });
    }

    setInterval(() => {
      fetch('/api/logs')
        .then(res => res.json())
        .then(data => {
          const countEl = document.getElementById('logCount');
          if (countEl) countEl.textContent = data.length + ' eventos';
          if (window.lastCount !== undefined && window.lastCount !== data.length) {
            window.location.reload();
          }
          window.lastCount = data.length;
        }).catch(() => {});
    }, 3500);
  </script>
</head>
<body>
  <div id="toast" class="toast"></div>
  <div class="container">
    <div class="header">
      <div>
        <div class="title">📡 TACIT STR · Diagnóstico en Vivo</div>
        <p style="font-size: 0.8rem; color: #94a3b8; margin-top: 4px;">Monitor en tiempo real de consultas, coincidencias, episodios y extracción de servidores</p>
      </div>
      <div class="controls">
        <span class="badge" id="logCount">${logs.length} eventos</span>
        <button onclick="copiarLogs('ultimo')" class="btn btn-cyan" title="Copiar el último evento registrado">📋 Copiar Último</button>
        <button onclick="copiarLogs('2')" class="btn" title="Copiar los últimos 2 eventos">📋 Últimos 2</button>
        <button onclick="copiarLogs('peticion')" class="btn" title="Copiar toda la última consulta de Stremio">📋 Última Consulta</button>
        <button onclick="copiarLogs('todos')" class="btn" title="Copiar todos los logs">📋 Todo</button>
        <a href="/logs" class="btn">🔄 Refrescar</a>
        <a href="/configure" class="btn">⚙️ Configurar</a>
      </div>
    </div>
    <div class="logs-box">
      ${rows.length > 0 ? rows : '<div class="empty">Esperando peticiones desde Stremio... Abre una película o serie para ver los diagnósticos en tiempo real.</div>'}
    </div>
  </div>
</body>
</html>`;
}

module.exports = {
  addLog,
  getLogs,
  clearLogs,
  renderLogsHtml
};
