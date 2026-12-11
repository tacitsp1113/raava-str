/**
 * Panel interactivo de configuración de TACIT STR
 * Arquitectura sin estado (Stateless): la configuración se codifica directamente en el manifiesto de Stremio.
 */

function renderConfigPage(initialConfig = null, baseUrl = '') {
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Cache-Control" content="no-cache, no-store, must-revalidate">
<meta http-equiv="Pragma" content="no-cache">
<meta http-equiv="Expires" content="0">
<title>Mi panel — TACIT STR</title>
<link rel="icon" href="/logo.png" type="image/png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&amp;display=swap" rel="stylesheet">
<style>
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  :root {
    --cian: #00d2ff; --cian-hover: #38bdf8; --cian-suave: rgba(0,210,255,0.16); --cian-borde: rgba(0,210,255,0.45);
    --fondo: #050811; --capa: #09101f; --tarjeta: #0e172e; --borde: #162444; --borde-fuerte: #243b6b;
    --texto: #f8fafc; --suave: #94a3b8; --tenue: #64748b; --verde: #10b981; --amarillo: #fbbf24;
  }
  body { font-family: 'Inter', sans-serif; background: var(--fondo); color: var(--texto); min-height: 100vh; }
  body::before { content: ''; position: fixed; inset: 0; background: radial-gradient(circle at 85% -10%, rgba(0,210,255,0.22), transparent 45%), radial-gradient(circle at -10% 110%, rgba(14,165,233,0.14), transparent 40%); pointer-events: none; z-index: 0; }
  a { color: inherit; text-decoration: none; }
  button { font-family: inherit; }
  .app { position: relative; display: grid; grid-template-columns: 270px 1fr; gap: 18px; padding: 18px; min-height: 100vh; }
  aside { background: rgba(9,16,31,0.96); border: 1.5px solid var(--borde); border-radius: 24px; display: flex; flex-direction: column; position: sticky; top: 18px; height: calc(100vh - 36px); overflow-y: auto; padding: 18px 14px 24px; box-shadow: 0 10px 40px rgba(0,0,0,0.6); }
  .marca { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 4px 0 14px; border-bottom: 1px solid var(--borde); margin-bottom: 14px; }
  .marca img { width: 50px; height: 50px; border-radius: 16px; box-shadow: 0 0 35px rgba(0,210,255,0.45); object-fit: cover; }
  .marca b { font-size: 19px; font-weight: 900; color: var(--cian); letter-spacing: -0.5px; text-shadow: 0 0 20px rgba(0,210,255,0.4); }
  .seccion-menu { color: var(--tenue); font-size: 11px; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; padding: 12px 12px 6px; }
  .item { display: flex; align-items: center; gap: 12px; width: 100%; background: none; border: none; color: var(--suave); padding: 9px 12px; border-radius: 14px; font-size: 14px; font-weight: 600; cursor: pointer; text-align: left; transition: background .15s, color .15s; margin-bottom: 3px; }
  .item .ico { width: 34px; height: 34px; border-radius: 11px; background: #111e3b; display: flex; align-items: center; justify-content: center; flex-shrink: 0; transition: background .15s; }
  .item svg { width: 17px; height: 17px; stroke: currentColor; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  .item:hover { color: var(--texto); background: #162444; }
  .item.activo { color: #fff; background: linear-gradient(90deg, rgba(0,210,255,0.25), rgba(0,210,255,0.05)); }
  .item.activo .ico { background: var(--cian); box-shadow: 0 0 20px rgba(0,210,255,0.6); color: #000; }
  .item .num { margin-left: auto; font-size: 12px; color: var(--tenue); font-weight: 700; }
  .pie-menu { margin-top: auto; padding-top: 14px; border-top: 1px solid var(--borde); font-size: 12px; color: var(--tenue); text-align: center; }
  .pie-menu b { color: var(--cian); font-size: 13px; display: block; margin-bottom: 2px; }
  main { min-width: 0; }
  .movil { display: none; align-items: center; justify-content: space-between; padding: 6px 4px 14px; }
  .movil .logo { display: flex; align-items: center; gap: 10px; font-weight: 900; color: var(--cian); font-size: 18px; }
  .movil .logo img { width: 32px; height: 32px; border-radius: 9px; object-fit: cover; }
  .icono-btn { width: 42px; height: 42px; border-radius: 14px; border: 1px solid var(--borde); background: var(--capa); color: var(--texto); display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
  .icono-btn svg { width: 20px; height: 20px; stroke: currentColor; fill: none; stroke-width: 2; stroke-linecap: round; }
  .contenido { max-width: 940px; padding: 10px 14px 120px; }
  .vista { display: none; animation: aparecer .25s ease; }
  .vista.activa { display: block; }
  @keyframes aparecer { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
  .encabezado { margin: 6px 0 20px; }
  .encabezado h1 { font-size: 28px; font-weight: 900; letter-spacing: -0.8px; color: #f8fafc; }
  .encabezado p { color: var(--suave); font-size: 15px; margin-top: 4px; }
  .bienvenida { position: relative; overflow: hidden; border-radius: 26px; padding: 30px; border: 1.5px solid var(--cian-borde); background: linear-gradient(135deg, #071f3a 0%, #0a1424 45%, #050811 100%); margin-bottom: 18px; box-shadow: 0 10px 30px rgba(0,0,0,0.6); }
  .bienvenida small { color: #38bdf8; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; font-size: 12px; }
  .bienvenida h2 { font-size: clamp(24px, 4vw, 34px); font-weight: 900; letter-spacing: -1px; margin: 6px 0 8px; color: #ffffff; }
  .bienvenida p { color: #cbd5e1; max-width: 520px; line-height: 1.6; font-size: 15px; }
  .acciones { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 22px; position: relative; z-index: 1; }
  .btn { display: inline-flex; align-items: center; justify-content: center; gap: 10px; border: none; border-radius: 16px; font-weight: 800; cursor: pointer; transition: background .15s, border-color .15s, transform .15s; font-size: 15px; padding: 14px 22px; }
  .btn svg { width: 18px; height: 18px; stroke: currentColor; fill: none; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
  .btn-rojo { background: var(--cian); color: #040914; box-shadow: 0 8px 25px rgba(0,210,255,0.4); font-weight: 900; }
  .btn-rojo:hover { background: #38bdf8; transform: translateY(-1px); box-shadow: 0 10px 30px rgba(0,210,255,0.6); }
  .btn-claro { background: rgba(255,255,255,0.06); color: #fff; border: 1px solid rgba(255,255,255,0.14); }
  .btn-claro:hover { border-color: var(--cian-borde); background: rgba(0,210,255,0.12); }
  .chips { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 18px; }
  .chip { display: inline-flex; align-items: center; gap: 8px; background: var(--capa); border: 1px solid var(--borde); padding: 10px 16px; border-radius: 999px; font-size: 14px; color: var(--suave); cursor: pointer; transition: border-color .15s; }
  .chip:hover { border-color: var(--cian-borde); }
  .chip b { color: #fff; }
  .chip i { width: 8px; height: 8px; border-radius: 50%; background: var(--cian); display: inline-block; box-shadow: 0 0 10px #00d2ff; }
  .tarjeta { background: rgba(14,23,46,0.95); border: 1.5px solid var(--borde); border-radius: 22px; padding: 22px; margin-bottom: 16px; box-shadow: 0 8px 24px rgba(0,0,0,0.3); }
  .tarjeta h3 { font-size: 16px; font-weight: 800; margin-bottom: 6px; color: #f8fafc; }
  .tarjeta > p { color: var(--suave); font-size: 14px; line-height: 1.6; }
  .rejilla2 { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; }
  .rejilla2 .tarjeta { margin-bottom: 0; }
  .mini { display: flex; gap: 14px; align-items: flex-start; }
  .mini p { color: var(--suave); font-size: 14px; line-height: 1.55; margin: 4px 0 12px; }
  .enlace { color: #38bdf8; font-weight: 700; font-size: 14px; cursor: pointer; background: none; border: none; padding: 0; }
  .enlace:hover { color: #7dd3fc; text-decoration: underline; }
  .aviso { display: flex; gap: 12px; align-items: flex-start; background: rgba(0,210,255,0.08); border: 1px solid rgba(0,210,255,0.3); color: #bae6fd; border-radius: 18px; padding: 16px 18px; font-size: 14px; line-height: 1.6; margin-bottom: 18px; }
  .aviso b { color: #fff; }
  .grupo-prov { margin-bottom: 26px; }
  .grupo-prov header { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 12px; flex-wrap: wrap; }
  .grupo-prov h3 { font-size: 17px; font-weight: 800; color: #f8fafc; }
  .grupo-prov h3 small { color: var(--tenue); font-size: 13px; font-weight: 500; margin-left: 8px; }
  .botones-grupo { display: flex; gap: 6px; }
  .pastilla { background: var(--capa); border: 1px solid var(--borde); color: var(--suave); font-size: 12px; font-weight: 700; cursor: pointer; padding: 6px 12px; border-radius: 999px; transition: all .15s; }
  .pastilla:hover { color: #fff; border-color: var(--cian-borde); }
  .opciones { display: flex; flex-wrap: wrap; gap: 10px; }
  .opcion { display: inline-flex; align-items: center; gap: 10px; background: var(--capa); border: 1.5px solid var(--borde); border-radius: 999px; padding: 9px 16px 9px 10px; cursor: pointer; user-select: none; transition: all .15s; font-size: 14px; font-weight: 600; color: var(--suave); }
  .opcion .marca-op { width: 22px; height: 22px; border-radius: 50%; border: 2px solid #243b6b; display: flex; align-items: center; justify-content: center; transition: all .15s; flex-shrink: 0; }
  .opcion .marca-op svg { width: 12px; height: 12px; stroke: #fff; fill: none; stroke-width: 3.5; stroke-linecap: round; stroke-linejoin: round; opacity: 0; }
  .opcion small { color: var(--tenue); font-weight: 500; font-size: 12px; }
  .opcion:hover { border-color: #3b5a99; color: #fff; }
  .opcion.on { border-color: var(--cian-borde); background: var(--cian-suave); color: #fff; }
  .opcion.on .marca-op { background: var(--cian); border-color: var(--cian); }
  .opcion.on .marca-op svg { opacity: 1; stroke: #040914; }
  .opcion.grande { border-radius: 18px; padding: 14px 18px 14px 14px; flex: 1 1 200px; }
  .opcion.grande div b { display: block; color: inherit; }
  .badge-top { font-size: 10px; font-weight: 800; background: rgba(0, 210, 255, 0.18); border: 1px solid var(--cian); color: #38bdf8; padding: 2px 7px; border-radius: 999px; margin-left: 6px; letter-spacing: 0.04em; display: inline-flex; align-items: center; vertical-align: middle; }
  .badge-rank { font-size: 10px; font-weight: 800; background: var(--cian); color: #040914; padding: 2px 7px; border-radius: 999px; margin-left: 6px; letter-spacing: 0.04em; display: inline-flex; align-items: center; vertical-align: middle; }
  .badge-iplock { font-size: 10px; font-weight: 800; background: rgba(244, 63, 94, 0.16); border: 1px solid rgba(244, 63, 94, 0.45); color: #fda4af; padding: 2px 7px; border-radius: 999px; margin-left: 6px; letter-spacing: 0.03em; display: inline-flex; align-items: center; vertical-align: middle; }
  .opcion.iplock-item:not(.on) { border-color: rgba(244, 63, 94, 0.32); background: rgba(244, 63, 94, 0.05); }
  .aviso-iplock { background: rgba(244, 63, 94, 0.08); border: 1px solid rgba(244, 63, 94, 0.35); color: #fecdd3; border-radius: 18px; padding: 14px 18px; font-size: 13px; line-height: 1.6; margin-bottom: 18px; }
  .aviso-iplock b { color: #fff; }
  .pill-acronimo { font-size: 10px; font-weight: 800; background: rgba(255, 255, 255, 0.08); border: 1px solid rgba(255, 255, 255, 0.15); color: #94a3b8; padding: 2px 6px; border-radius: 6px; margin-right: 6px; font-family: monospace; letter-spacing: 0.05em; display: inline-flex; align-items: center; vertical-align: middle; }
  .opcion.on .pill-acronimo { background: rgba(56, 189, 248, 0.2); border-color: rgba(56, 189, 248, 0.4); color: #38bdf8; }
  .caja-url { display: flex; gap: 10px; align-items: center; background: #040813; border: 1px solid var(--borde); border-radius: 16px; padding: 8px 8px 8px 16px; margin-top: 14px; }
  .caja-url code { flex: 1; color: #7dd3fc; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .caja-url .btn { padding: 10px 16px; font-size: 14px; border-radius: 12px; }
  .pasos { counter-reset: paso; list-style: none; margin-top: 14px; }
  .pasos li { counter-increment: paso; position: relative; padding: 0 0 14px 42px; color: var(--suave); font-size: 14px; line-height: 1.55; }
  .pasos li::before { content: counter(paso); position: absolute; left: 0; top: -2px; width: 28px; height: 28px; border-radius: 50%; background: var(--cian-suave); color: #38bdf8; font-weight: 800; display: flex; align-items: center; justify-content: center; font-size: 13px; }
  .pasos b { color: #fff; }
  .toast { position: fixed; bottom: 26px; left: 50%; transform: translateX(-50%) translateY(120px); background: #0e172e; border: 1px solid var(--cian-borde); color: #f8fafc; padding: 12px 24px; border-radius: 999px; font-size: 14px; font-weight: 600; transition: transform .25s, opacity .25s; z-index: 200; opacity: 0; pointer-events: none; box-shadow: 0 10px 30px rgba(0,0,0,0.6); }
  .toast.ver { transform: translateX(-50%) translateY(0); opacity: 1; }

  .cortina { display: none; }
  @media (max-width: 900px) {
    .app { grid-template-columns: 1fr; padding: 12px; }
    aside { position: fixed; left: 10px; top: 10px; bottom: 10px; height: auto; width: 278px; padding-bottom: 18px; background: #09101f; z-index: 60; transform: translateX(-120%); transition: transform .25s; }
    aside.abierto { transform: translateX(0); }
    .cortina.ver { display: block; position: fixed; inset: 0; background: rgba(0,0,0,0.65); z-index: 55; }
    .movil { display: flex; }
    .contenido { padding: 0 2px 120px; }
    .rejilla2 { grid-template-columns: 1fr; }
    .bienvenida { padding: 24px 20px; }
  }
</style>
</head>
<body>

<div class="app" id="app">
  <div class="cortina" id="cortina"></div>
  <aside id="menu">
    <div class="marca"><img src="/logo.png" alt="TACIT STR"><b>TACIT STR</b></div>
    <button class="item activo" data-vista="inicio"><span class="ico"><svg viewBox="0 0 24 24"><path d="M3 11 12 4l9 7"></path><path d="M5 10v10h14V10"></path></svg></span>Inicio</button>
    <button class="item" data-vista="fuentes"><span class="ico"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-4-4"></path></svg></span>Sitios<span class="num" id="num-fuentes">Auto</span></button>
    <button class="item" data-vista="calidad"><span class="ico"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"></rect><path d="M7 15V9l3 3 3-3v6M17 9v6"></path></svg></span>Calidad<span class="num" id="num-calidad">3</span></button>
    <div class="seccion-menu">Herramientas</div>
    <a class="item" href="/status" target="_blank"><span class="ico"><svg viewBox="0 0 24 24"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"></polyline></svg></span>Estado Servidores</a>
    <a class="item" href="/logs" target="_blank"><span class="ico"><svg viewBox="0 0 24 24"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path></svg></span>Logs en Vivo</a>

    <div class="pie-menu">
      <b>TACIT STR</b>
      <span>${baseUrl.includes('vercel.app') ? 'v2.0.0 · Servidor Vercel ⚡' : (baseUrl.includes('onrender.com') ? 'v2.0.0 · Servidor Render ☁️' : 'v2.0.0 · Addon Latino')}</span>
    </div>
  </aside>

  <main>
    <div class="movil">
      <div class="logo"><img src="/logo.png" alt="">TACIT STR</div>
      <button class="icono-btn" id="abrir-menu" aria-label="Menú"><svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"></path></svg></button>
    </div>
    <div class="contenido">
      <!-- VISTA INICIO -->
      <section class="vista activa" id="v-inicio">
        <div class="bienvenida">
          <div style="display:inline-flex;align-items:center;gap:8px;margin-bottom:12px;padding:6px 14px;border-radius:999px;font-size:12px;font-weight:800;${baseUrl.includes('vercel.app') ? 'background:rgba(0,210,255,0.18);color:#38bdf8;border:1px solid var(--cian);' : 'background:rgba(16,185,129,0.18);color:#34d399;border:1px solid #10b981;'}">
            ${baseUrl.includes('vercel.app') ? '⚡ SERVIDOR VERCEL (Especialidades: Anime, Doramas, Donghua y Cine Alternativo)' : '☁️ SERVIDOR RENDER (Principal: Hollywood, Estrenos y Series Top)'}
          </div>
          <h2>Panel de Control</h2>
          <p>Configura las fuentes, calidades y enlaces deseados. Al ajustar tus opciones, haz clic en Instalar para aplicar los cambios a tu reproductor.</p>
          <div class="acciones">
            <a class="btn btn-rojo" id="instalar" href="#"><svg viewBox="0 0 24 24"><path d="m6 4 14 8-14 8z"></path></svg>Instalar en Stremio</a>
            <button class="btn btn-claro" id="copiar"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2"></rect><path d="M5 15V5a2 2 0 0 1 2-2h10"></path></svg>Copiar URL del addon</button>
            <a class="btn btn-claro" id="instalar-web" target="_blank" rel="noopener" href="#">Stremio Web</a>
          </div>
          <div class="caja-url" style="margin-top:16px;">
            <code id="url-manifest-preview" style="font-size:12px;color:#7dd3fc;">Cargando enlace...</code>
            <button class="btn btn-rojo" id="copiar-url-directo" style="padding:8px 14px;font-size:13px;">Copiar</button>
          </div>
        </div>
        <div class="chips">
          <span class="chip" data-ir="fuentes"><i></i><b id="chip-sitios">Modo Automático (14 recomendadas del servidor)</b></span>
          <span class="chip" data-ir="fuentes"><i></i><b id="chip-idiomas">🇲🇽 Latino: Todos · 🇩🇪 Alemán: Opcional</b></span>
          <span class="chip" data-ir="calidad"><i></i><b id="chip-calidades">4K · 1080P · 720P</b></span>
          <span class="chip" data-ir="calidad"><i></i><span id="chip-muertos">Links muertos ocultos</span></span>
          <span class="chip" data-ir="calidad"><i></i><span id="chip-castellano">Castellano puro oculto</span></span>
        </div>
        <div class="rejilla2">
          <div class="tarjeta mini"><div><h3>Logs en Vivo</h3><p>Revisa en tiempo real qué fuentes encontraron streams en tus búsquedas.</p><a class="enlace" href="/logs" target="_blank">Ver logs →</a></div></div>
          <div class="tarjeta mini"><div><h3>Diagnóstico en Vivo</h3><p>Revisa qué sitios web y servidores están respondiendo activamente.</p><a class="enlace" href="/status" target="_blank">Ver diagnóstico →</a></div></div>
        </div>
      </section>

      <!-- VISTA FUENTES / SITIOS -->
      <section class="vista" id="v-fuentes">
        <div class="encabezado"><h1>Sitios</h1><p>Si dejas esta sección vacía (<b>Modo Automático</b>, recomendado), el addon usa automáticamente las 14 fuentes optimizadas y se actualiza solo desde el servidor sin que tengas que reinstalar. Solo marca sitios aquí si deseas personalizar manualmente tu propia lista (hasta 14).</p></div>
        <div class="aviso"><span>ⓘ</span><div>Todos los raspadores entregan streaming directo HTTPS bajo el nombre <b>${baseUrl.includes('vercel.app') ? 'TACIT ANIME' : 'TACIT CINEMA'}</b>. Las etiquetas <b>TOP #N</b> sirven como guía de los sitios activos recomendados. El apartado <b>🇩🇪 Alemán (GerDub)</b> se incluye en Automático de Render salvo que lo ocultes con su cuota o armes una lista manual sin él.</div></div>
        <div class="aviso-iplock">
          <div><b>🔒 Bloqueo IP / Cloud (qué NO podemos pasar en Render ni Vercel):</b></div>
          <div style="margin-top:4px;">• <b>Servidores de video bloqueados en la nube:</b> <b>Fastream</b>, <b>Dropload</b> (dropcdn), <b>Doodstream</b>, <b>Nupload</b> (nupload.my/watch) y <b>LuluStream</b> atan el enlace a la IP del servidor (error 403 en tu TV/teléfono); <b>Netu / Waaw / HQQ</b> exige hCaptcha + reCAPTCHA v3; y <b>OkRu</b> firma <code>srcIp</code> + Chrome UA.</div>
          <div style="margin-top:4px;">• <b>Servidores que SÍ pasan en Render y Vercel:</b> <b>Vimeos</b>, <b>Paulinito</b>, <b>Ufoload</b>, <b>EmbedOrigin</b>, <b>StreamWish</b> (playnixes vía relay), <b>VidHide</b> (peytonepre/smoothpre vía relay), <b>FileMoon</b>, <b>Mp4Upload</b>, <b>Uqload</b> y <b>VOE ⚠️ (Puede fallar)</b>. Los sitios marcados con <b>🔒 Bloqueo IP / Cloud</b> dependen de hosts bloqueados, Cloudflare o están caídos.</div>
        </div>
        <div class="tarjeta" id="cuotas-idioma">
          <header style="margin-bottom:10px;">
            <div>
              <h3 style="margin-bottom:2px;">Cantidad de enlaces por idioma</h3>
              <small style="color:var(--suave);">Elige cuántos resultados quieres recibir en Español Latino y cuántos en Alemán (cuando actives fuentes alemanas).</small>
            </div>
          </header>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px;margin-top:8px;">
            <div>
              <div style="font-size:13px;font-weight:700;margin-bottom:8px;">🇲🇽 Opciones en Latino</div>
              <div class="opciones" id="cuota-latino"></div>
            </div>
            <div>
              <div style="font-size:13px;font-weight:700;margin-bottom:8px;">🇩🇪 Opciones en Alemán (GerDub)</div>
              <div class="opciones" id="cuota-aleman"></div>
            </div>
          </div>
        </div>
        <div style="display:flex;gap:10px;margin-bottom:18px;flex-wrap:wrap;align-items:center;">
          <button class="btn btn-claro" id="btn-solo-top" style="font-size:13px;padding:8px 14px;">${baseUrl.includes('vercel.app') ? '⚡ Cargar lista TOP manual (Vercel)' : '⭐ Cargar lista TOP manual (Render)'}</button>
          <button class="btn btn-claro" id="btn-desactivar-todas" style="font-size:13px;padding:8px 14px;">Volver a Automático (Vaciar)</button>
          <span style="font-size:13px;color:var(--suave);margin-left:auto;" id="lbl-cupo">Modo: <b>Automático (14 del servidor)</b></span>
        </div>
        <div id="lista-fuentes"></div>
      </section>

      <!-- VISTA CALIDAD -->
      <section class="vista" id="v-calidad">
        <div class="encabezado"><h1>Calidad</h1><p>Solo te saldrán las calidades que tengas marcadas aquí.</p></div>
        <div class="tarjeta"><div class="opciones" id="lista-calidades"></div></div>
        <div class="tarjeta">
          <h3>Filtro de compatibilidad e idioma</h3>
          <p style="margin-bottom:14px">Descarta servidores problemáticos para evitar pantallas negras en Smart TV y filtra enlaces exclusivos en Castellano.</p>
          <div class="opciones">
            <div class="opcion grande on" id="op-muertos">
              <span class="marca-op"><svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"></path></svg></span>
              <div><b>Ocultar links muertos y servidores con bloqueo de IP</b><small>Recomendado (Vimeos y servidores directos estables)</small></div>
            </div>
            <div class="opcion grande on" id="op-castellano">
              <span class="marca-op"><svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"></path></svg></span>
              <div><b>Ocultar enlaces solo en Castellano (🇪🇸)</b><small>Descarta Castellano puro; conserva Latino, Dual y Subtitulado/Original</small></div>
            </div>
          </div>
        </div>
      </section>
    </div>
  </main>
</div>

<div class="toast" id="toast"></div>

<script>
const PROVEEDORES_LISTA = [
  // 🎬 PELÍCULAS Y SERIES (ESTABLES EN RENDER)
  { id: 'pelis182', nombre: 'Pelis182 (Paulinito 1080p · Latino)', grupo: 'peliculas' },
  { id: 'repelishd', nombre: 'RepelisHD (Ufoload 720p/1080p · Latino)', grupo: 'peliculas' },
  { id: 'pelishax', nombre: 'PelisHax (1080p · StreamWish/FileMoon/Vimeos)', grupo: 'peliculas' },
  { id: 'pelispanda', nombre: 'PelisPanda (Vimeos 720p)', grupo: 'peliculas' },
  { id: 'cinecalidad', nombre: 'CineCalidad (Vimeos 720p)', grupo: 'peliculas' },
  { id: 'cuevana', nombre: 'Cuevana (Vimeos/StreamWish/FileLions)', grupo: 'peliculas' },
  { id: 'lamovie', nombre: 'LaMovie (Vimeos 720p)', grupo: 'peliculas' },
  { id: 'serieslan', nombre: 'SeriesLan (Películas y Series · Vimeos)', grupo: 'peliculas' },
  { id: 'hackstore', nombre: 'HackStore (Vimeos / Directo)', grupo: 'peliculas' },
  { id: 'seriesflix', nombre: 'SeriesFlix / PelisFlix (VOE · Series y Películas)', grupo: 'peliculas' },
  { id: 'areshd', nombre: 'AresHD (StreamWish/VidHide/FileMoon/VOE)', grupo: 'peliculas' },
  { id: 'moviebox', nombre: 'MovieBox (⚠️ Baja calidad · 360p/480p)', grupo: 'peliculas' },

  // ⚠️ LIMITADOS / BLOQUEADOS POR IP / CLOUDFLARE / CAÍDOS EN RENDER Y VERCEL
  { id: 'pelispedia', nombre: 'PelisPedia (Solo Fastream IP-Lock)', grupo: 'peliculas', cloudBlocked: true },
  { id: 'seriesmetro', nombre: 'SeriesMetro (Fastream IP-Lock)', grupo: 'peliculas', cloudBlocked: true },
  { id: 'pelisplus', nombre: 'PelisPlus (Embed69 · StreamWish/VidHide/VOE)', grupo: 'peliculas' },
  { id: 'gnula', nombre: 'Gnula (StreamWish/VidHide/FileMoon/VOE)', grupo: 'peliculas' },
  { id: 'homecine', nombre: 'HomeCine (Solo Fastream IP-Lock)', grupo: 'peliculas', cloudBlocked: true },
  { id: 'allcalidad', nombre: 'AllCalidad (Timeout / Sin enlaces)', grupo: 'peliculas', cloudBlocked: true },
  { id: 'allpeliculasse', nombre: 'AllPeliculas (Timeout / Sin enlaces)', grupo: 'peliculas', cloudBlocked: true },
  { id: 'tioplus', nombre: 'TioPlus (Sin enlaces activos)', grupo: 'peliculas', cloudBlocked: true },
  { id: 'unlimplay', nombre: 'UnlimPlay (Sin embeds activos)', grupo: 'peliculas', cloudBlocked: true },
  { id: 'cinehdplus', nombre: 'CineHdPlus (VOE)', grupo: 'peliculas' },
  { id: 'peliserieshoy', nombre: 'PelisSeriesHoy (Error TLS / Caído)', grupo: 'peliculas', cloudBlocked: true },
  { id: 'entrepeliculasyseries', nombre: 'EntrePeliculasYSeries (Cloudflare 403)', grupo: 'peliculas', cloudBlocked: true },
  { id: 'vitaminagg', nombre: 'VitaminaGG (Sin enlaces activos)', grupo: 'peliculas', cloudBlocked: true },
  { id: 'vimeus', nombre: 'Vimeus (Dominio aparcado /lander)', grupo: 'peliculas', cloudBlocked: true },
  { id: 'peliculasflix', nombre: 'PeliculasFlix (pelisflixhd.blog · Nupload IP-Lock / Desactivado)', grupo: 'peliculas', cloudBlocked: true },
  { id: 'pelisgo', nombre: 'PelisGo (Hosts bloqueados / Inestable)', grupo: 'peliculas', cloudBlocked: true },

  // ⛩️ ANIME (Audio Latino y Subtitulado)
  { id: 'latanime', nombre: 'LatAnime (Limpio Latino)', grupo: 'anime' },
  { id: 'katanime', nombre: 'KatAnime (Limpio HD)', grupo: 'anime' },
  { id: 'animejl', nombre: 'AnimeJL (Cloudflare intermitente)', grupo: 'anime', cloudBlocked: true },
  { id: 'monoschinos', nombre: 'MonosChinos', grupo: 'anime' },
  { id: 'henaojara', nombre: 'Henaojara', grupo: 'anime' },
  { id: 'jkanime', nombre: 'JKAnime', grupo: 'anime' },
  { id: 'tioanime', nombre: 'TioAnime', grupo: 'anime' },
  { id: 'animeav1', nombre: 'AnimeAV1', grupo: 'anime' },

  // 📺 CARICATURAS Y RETRO
  { id: 'lacartoons', nombre: 'LACartoons (Retro Latino)', grupo: 'caricaturas' },
  { id: 'danimados', nombre: 'Danimados (Caricaturas y Animación · StreamWish/VidHide)', grupo: 'caricaturas' },

  // 🎭 DORAMAS (Dramas Asiáticos)
  { id: 'doramasyt', nombre: 'DoramasYT (Doramas y Películas · FileMoon/VOE/Uqload)', grupo: 'doramas' },
  { id: 'doramasflix', nombre: 'DoramasFlix (Doramas y Películas)', grupo: 'doramas' },

  // 🐉 DONGHUA (Animación China)
  { id: 'mundodonghua', nombre: 'MundoDonghua (Series y Películas)', grupo: 'donghua' },
  { id: 'reydonghua', nombre: 'ReyDonghua / SeriesDonghua (Series y Películas)', grupo: 'donghua' },
  { id: 'donghualife', nombre: 'DonghuaLife', grupo: 'donghua' },

  // 🌐 ESPECIALES Y CANALES
  { id: 'plutotv', nombre: 'Pluto TV (Oficial)', grupo: 'especiales' },
  { id: 'rcn', nombre: 'RCN Total (Colombia)', grupo: 'especiales' },

  // 🇩🇪 ALEMÁN (GerDub / Deutsch · Opcional)
  { id: 'hdfilme', nombre: 'HDFilme 🇩🇪 (Películas de Estreno · VOE)', grupo: 'aleman' }
];

const GRUPOS = {
  peliculas: ['🎬 Películas y Series (Latino)', 'Cine, series y estrenos en Español Latino con streaming directo HTTPS'],
  aleman: ['🇩🇪 Alemán (GerDub / Deutsch)', 'Películas y series dobladas al alemán · Sin Cloudflare · Actívalos solo si quieres opciones en alemán'],
  anime: ['⛩️ Anime', 'Animación japonesa en audio latino y subtitulado'],
  caricaturas: ['📺 Caricaturas y retro', 'Series animadas clásicas de TV'],
  doramas: ['🎭 Doramas', 'Dramas asiáticos'],
  donghua: ['🐉 Donghua', 'Animación china subtitulada'],
  especiales: ['🌐 Especiales y respaldo', 'Fuentes adicionales de streaming directo']
};

const CALIDADES = [
  ['4k', 'Máxima fidelidad para pantallas compatibles (UHD/2160p)'],
  ['1080p', 'Alta definición recomendada para televisores y monitores'],
  ['720p', 'Definición estándar para conexiones moderadas'],
  ['480p', 'Bajo consumo para conexiones móviles o lentas'],
  ['Desconocida', 'Enlaces sin resolución explícita en su título']
];

const CHECK = '<span class="marca-op"><svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"></path></svg></span>';
const BASE_URL = ${JSON.stringify(baseUrl)} || location.origin;
const IS_VERCEL = BASE_URL.includes('vercel.app');

const DEFAULT_RENDER_TOP = [
  'pelis182',
  'cinecalidad',
  'cuevana',
  'lamovie',
  'hackstore',
  'areshd',
  'serieslan',
  'seriesflix',
  'hdfilme',
  'pelishax',
  'pelisplus',
  'repelishd',
  'pelispanda',
  'gnula'
];

const DEFAULT_VERCEL_TOP = [
  'latanime',
  'katanime',
  'monoschinos',
  'henaojara',
  'animeav1',
  'lacartoons',
  'jkanime',
  'tioanime',
  'danimados',
  'doramasyt',
  'doramasflix',
  'mundodonghua',
  'plutotv',
  'reydonghua'
];

const DEFAULT_ACTIVE_TOP = IS_VERCEL ? [...DEFAULT_VERCEL_TOP] : [...DEFAULT_RENDER_TOP];

const MAX_FUENTES = 14;

const DEFAULT_CONFIG = {
  proveedores: [],
  calidades: ['4k', '1080p', '720p'],
  filtrarMuertos: true,
  ocultarCastellano: true,
  maxLatino: null,
  maxAleman: null
};

let config = { ...DEFAULT_CONFIG };

// Inicializar desde props o localStorage (clave v2 para iniciar en Modo Automático vacío por defecto)
${initialConfig ? `config = ${JSON.stringify(initialConfig)};` : `
try {
  const saved = localStorage.getItem('tacit_config_v2');
  if (saved) {
    const parsed = JSON.parse(saved);
    if (parsed) config = { ...config, ...parsed };
  }
} catch (_) {}
`}

// Normalizar estructura de config para garantizar compatibilidad total
if (!Array.isArray(config.calidades)) {
  if (Array.isArray(config.qualities)) config.calidades = [...config.qualities];
  else config.calidades = ['4k', '1080p', '720p'];
}
config.qualities = config.calidades;

if (config.autoProviders) {
  config.proveedores = [];
} else if (!Array.isArray(config.proveedores)) {
  if (Array.isArray(config.providers)) config.proveedores = [...config.providers];
  else if (config.providers && Array.isArray(config.providers.movie)) config.proveedores = [...config.providers.movie];
  else config.proveedores = [];
}
config.providers = config.proveedores;
if (!IS_VERCEL && Array.isArray(config.proveedores) && config.proveedores.length > 0) {
  const DOMINIOS_CAIDOS = new Set(['peliculasflix', 'pelisgo']);
  const limpiados = config.proveedores.filter(id => !DOMINIOS_CAIDOS.has(id));
  if (limpiados.length !== config.proveedores.length) {
    config.proveedores = limpiados;
    config.providers = config.proveedores;
  }
}
if (typeof config.filtrarMuertos !== 'boolean') config.filtrarMuertos = true;
if (typeof config.ocultarCastellano !== 'boolean') config.ocultarCastellano = true;
const normCuota = (v) => (v === null || v === undefined || v === '' ? null : (Number.isFinite(parseInt(v, 10)) && parseInt(v, 10) >= 0 ? parseInt(v, 10) : null));
config.maxLatino = normCuota(config.maxLatino);
config.maxAleman = normCuota(config.maxAleman);

const $ = (id) => document.getElementById(id);
const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function toast(t) {
  const el = $('toast');
  el.textContent = t;
  el.classList.add('ver');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('ver'), 2000);
}

const activos = () => {
  if (Array.isArray(config.proveedores)) {
    return config.proveedores.slice(0, MAX_FUENTES);
  }
  return [];
};

function generarUrlManifest() {
  const currentProvs = activos();
  const payload = {
    qualities: config.calidades,
    filtrarMuertos: Boolean(config.filtrarMuertos),
    ocultarCastellano: Boolean(config.ocultarCastellano)
  };
  // Solo fijar providers en la URL si el usuario seleccionó sitios manualmente;
  // si está vacío (Modo Automático), el servidor aplica la lista actualizada desde GitHub.
  if (currentProvs.length > 0) {
    payload.providers = currentProvs;
  }
  if (config.maxLatino !== null && config.maxLatino !== undefined) payload.maxLatino = config.maxLatino;
  if (config.maxAleman !== null && config.maxAleman !== undefined) payload.maxAleman = config.maxAleman;
  const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
  return BASE_URL + '/' + b64 + '/manifest.json';
}

function pintarResumen() {
  const current = activos();
  const n = current.length;
  const isAuto = n === 0;
  const effectiveList = isAuto ? DEFAULT_ACTIVE_TOP : current;
  const esDefault = !isAuto && n === DEFAULT_ACTIVE_TOP.length && DEFAULT_ACTIVE_TOP.every(id => current.includes(id));

  $('num-fuentes').textContent = isAuto ? 'Auto' : (n + '/' + MAX_FUENTES);
  $('num-calidad').textContent = config.calidades.length;
  $('chip-sitios').textContent = isAuto
    ? ('Modo Automático (' + DEFAULT_ACTIVE_TOP.length + ' del servidor)')
    : (n + ' de ' + MAX_FUENTES + ' fuentes' + (esDefault ? ' (⭐ TOP manual)' : ' (Manual)'));
  if ($('chip-idiomas')) {
    const lblDeAct = effectiveList.filter(id => id === 'hdfilme').length;
    const txtLat = config.maxLatino === null ? 'Todos' : (config.maxLatino === 0 ? 'Oculto' : 'Máx. ' + config.maxLatino);
    const txtDe = !lblDeAct ? 'Desactivado' : (config.maxAleman === null ? 'Todos (' + lblDeAct + ' fuentes)' : (config.maxAleman === 0 ? 'Oculto' : 'Máx. ' + config.maxAleman));
    $('chip-idiomas').textContent = '🇲🇽 Latino: ' + txtLat + ' · 🇩🇪 Alemán: ' + txtDe;
  }
  if ($('lbl-cupo')) {
    $('lbl-cupo').innerHTML = isAuto
      ? 'Modo: <b style="color:#38bdf8;">Automático (' + DEFAULT_ACTIVE_TOP.length + ' del servidor)</b>'
      : ('Cupo manual: <b>' + n + ' de ' + MAX_FUENTES + '</b>' + (n >= MAX_FUENTES ? ' <span style="color:#38bdf8;">(Lleno)</span>' : ''));
  }
  $('chip-calidades').textContent = config.calidades.map(c => c.toUpperCase()).join(' · ') || 'Sin calidades';
  $('chip-muertos').textContent = config.filtrarMuertos ? 'Links muertos ocultos' : 'Links muertos visibles';
  if ($('chip-castellano')) {
    $('chip-castellano').textContent = config.ocultarCastellano ? 'Castellano puro oculto' : 'Castellano visible';
  }

  const manifestUrl = generarUrlManifest();
  $('instalar').href = manifestUrl.replace(/^https?:\\/\\//, 'stremio://');
  $('instalar-web').href = 'https://web.stremio.com/#/addons?addon=' + encodeURIComponent(manifestUrl);
  if ($('url-manifest-preview')) {
    $('url-manifest-preview').textContent = manifestUrl;
  }
}

function guardar() {
  try {
    localStorage.setItem('tacit_config_v2', JSON.stringify(config));
  } catch (_) {}
  pintarResumen();
}

const ACRONIMOS = {
  pelispanda: 'PP', cinecalidad: 'CC', cuevana: 'CV', hackstore: 'HS', repelishd: 'RH',
  seriesflix: 'SF', pelispedia: 'PD', seriesmetro: 'SM', allcalidad: 'AC', pelishax: 'PH',
  lamovie: 'LM', pelisplus: 'PL', lacartoons: 'LC', danimados: 'DA', tioanime: 'TA', allpeliculasse: 'AP',
  doramasflix: 'DF', doramasyt: 'DY', mundodonghua: 'MD', reydonghua: 'RD', donghualife: 'DL',
  jkanime: 'JK', latanime: 'LA', katanime: 'KA', animejl: 'AJ', monoschinos: 'MC',
  henaojara: 'HJ', animeav1: 'AV', moviebox: 'MB', serieslan: 'SL',
  hdfilme: 'HF', areshd: 'AH', gnula: 'GN', plutotv: 'PT'
};

const OPCIONES_CUOTA = [
  [null, 'Todos'],
  [1, '1'],
  [2, '2'],
  [3, '3'],
  [5, '5'],
  [0, '0 (Ocultar)']
];

function pintarCuotasIdioma() {
  const draw = (elId, val, campo) => {
    const el = $(elId);
    if (!el) return;
    el.innerHTML = OPCIONES_CUOTA.map(([v, txt]) => {
      const on = val === v;
      return '<div class="opcion ' + (on ? 'on' : '') + '" data-cuota="' + campo + '" data-val="' + (v === null ? 'all' : v) + '">' + CHECK + esc(txt) + '</div>';
    }).join('');
  };
  draw('cuota-latino', config.maxLatino, 'maxLatino');
  draw('cuota-aleman', config.maxAleman, 'maxAleman');
}

const elCuotas = $('cuotas-idioma');
if (elCuotas) {
  elCuotas.addEventListener('click', (e) => {
    const op = e.target.closest('[data-cuota]');
    if (!op) return;
    const campo = op.dataset.cuota;
    const raw = op.dataset.val;
    config[campo] = raw === 'all' ? null : parseInt(raw, 10);
    pintarCuotasIdioma();
    guardar();
  });
}

function pintarFuentes() {
  const actArray = activos();
  const actSet = new Set(actArray);
  const topList = DEFAULT_ACTIVE_TOP;
  const topSet = new Set(topList);

  $('lista-fuentes').innerHTML = Object.entries(GRUPOS).map(([g, [nombre, desc]]) => {
    const lista = PROVEEDORES_LISTA.filter(p => p.grupo === g);
    if (!lista.length) return '';
    const on = lista.filter(p => actSet.has(p.id)).length;

    return '<div class="tarjeta grupo-prov">' +
      '<header><h3>' + nombre + '<small>' + desc + ' · ' + on + ' de ' + lista.length + '</small></h3>' +
      '<div class="botones-grupo"><button class="pastilla" data-top="' + g + '">' + (IS_VERCEL ? '⚡ TOP' : '⭐ TOP') + '</button><button class="pastilla" data-ninguno="' + g + '">Ninguno</button></div></header>' +
      '<div class="opciones">' +
      lista.map(p => {
        const isAct = actSet.has(p.id);
        const userPos = isAct ? actArray.indexOf(p.id) : -1;
        const topPos = topSet.has(p.id) ? topList.indexOf(p.id) : -1;
        const acr = ACRONIMOS[p.id] || p.id.slice(0, 2).toUpperCase();

        let badge = '';
        if (isAct) {
          badge = '<span class="badge-rank">Prioridad #' + (userPos + 1) + '</span>';
        } else if (topPos >= 0) {
          badge = '<span class="badge-top">' + (IS_VERCEL ? '⚡ #' : '⭐ #') + (topPos + 1) + ' TOP</span>';
        }
        if (p.cloudBlocked) {
          badge += '<span class="badge-iplock">🔒 Bloqueo IP / Cloud</span>';
        }

        return '<div class="opcion ' + (isAct ? 'on' : '') + (p.cloudBlocked ? ' iplock-item' : '') + '" data-prov="' + esc(p.id) + '">' +
          CHECK + '<span class="pill-acronimo">' + acr + '</span>' + esc(p.nombre) + badge +
          '</div>';
      }).join('') +
      '</div></div>';
  }).join('');
}

function cambiarProveedores(ids, encender) {
  const act = new Set(activos());
  if (encender) {
    const toAdd = ids.filter(id => !act.has(id));
    if (act.size + toAdd.length > MAX_FUENTES) {
      return toast('Máximo ' + MAX_FUENTES + ' fuentes activas. Desactiva una primero.');
    }
    toAdd.forEach(id => act.add(id));
  } else {
    ids.forEach(id => act.delete(id));
  }
  config.proveedores = [...act];
  pintarFuentes();
  guardar();
}

$('lista-fuentes').addEventListener('click', (e) => {
  const op = e.target.closest('[data-prov]');
  if (op) {
    return cambiarProveedores([op.dataset.prov], !op.classList.contains('on'));
  }
  const top = e.target.dataset.top;
  const ninguno = e.target.dataset.ninguno;
  if (top) {
    const topIds = new Set(DEFAULT_ACTIVE_TOP);
    const grupoProvs = PROVEEDORES_LISTA.filter(p => p.grupo === top && (top === 'aleman' || topIds.has(p.id)));
    const act = new Set(activos());
    let agregados = 0;
    grupoProvs.forEach(p => {
      if (!act.has(p.id) && act.size < MAX_FUENTES) {
        act.add(p.id);
        agregados++;
      }
    });
    if (grupoProvs.length > agregados && act.size >= MAX_FUENTES) {
      toast('Cupo máximo de ' + MAX_FUENTES + ' fuentes alcanzado.');
    }
    config.proveedores = [...act];
    pintarFuentes();
    guardar();
  } else if (ninguno) {
    cambiarProveedores(PROVEEDORES_LISTA.filter(p => p.grupo === ninguno).map(p => p.id), false);
  }
});

const btnSoloTop = $('btn-solo-top');
if (btnSoloTop) {
  btnSoloTop.addEventListener('click', () => {
    config.proveedores = [...DEFAULT_ACTIVE_TOP];
    pintarFuentes();
    guardar();
    toast('Activadas las ' + DEFAULT_ACTIVE_TOP.length + ' fuentes recomendadas de ' + (IS_VERCEL ? 'Vercel ⚡' : 'Render ☁️') + ' (Prioridad #1 al #' + DEFAULT_ACTIVE_TOP.length + ')');
  });
}

const btnDesactivarTodas = $('btn-desactivar-todas');
if (btnDesactivarTodas) {
  btnDesactivarTodas.addEventListener('click', () => {
    config.proveedores = [];
    pintarFuentes();
    guardar();
    toast('Modo Automático activado (controlado desde el servidor)');
  });
}

function pintarCalidades() {
  const cSet = new Set(config.calidades.map(c => c.toLowerCase()));
  $('lista-calidades').innerHTML = CALIDADES.map(([c, d]) => {
    const isOn = cSet.has(c.toLowerCase());
    return '<div class="opcion grande ' + (isOn ? 'on' : '') + '" data-cal="' + c + '">' +
      CHECK + '<div><b>' + (c === 'Desconocida' ? 'Calidad desconocida' : c) + '</b><small>' + d + '</small></div></div>';
  }).join('');

  $('op-muertos').classList.toggle('on', config.filtrarMuertos);
  if ($('op-castellano')) $('op-castellano').classList.toggle('on', config.ocultarCastellano);
}

$('lista-calidades').addEventListener('click', (e) => {
  const op = e.target.closest('[data-cal]');
  if (!op) return;
  const c = op.dataset.cal;
  const cLower = c.toLowerCase();
  let arr = config.calidades.map(x => x.toLowerCase());
  if (arr.includes(cLower)) {
    arr = arr.filter(x => x !== cLower);
  } else {
    arr.push(cLower);
  }
  if (!arr.length) {
    return toast('Deja al menos una calidad marcada');
  }
  config.calidades = arr;
  pintarCalidades();
  guardar();
});

$('op-muertos').addEventListener('click', () => {
  config.filtrarMuertos = !config.filtrarMuertos;
  pintarCalidades();
  guardar();
});

if ($('op-castellano')) {
  $('op-castellano').addEventListener('click', () => {
    config.ocultarCastellano = !config.ocultarCastellano;
    pintarCalidades();
    guardar();
  });
}

function mostrarVista(v) {
  if (!$('v-' + v)) v = 'inicio';
  document.querySelectorAll('.vista').forEach(s => s.classList.toggle('activa', s.id === 'v-' + v));
  document.querySelectorAll('.item[data-vista]').forEach(b => b.classList.toggle('activo', b.dataset.vista === v));
  $('menu').classList.remove('abierto');
  $('cortina').classList.remove('ver');
  window.scrollTo(0, 0);
}

document.querySelectorAll('.item[data-vista]').forEach(b => b.addEventListener('click', () => mostrarVista(b.dataset.vista)));
document.addEventListener('click', (e) => {
  const ir = e.target.closest('[data-ir]');
  if (ir) mostrarVista(ir.dataset.ir);
});

$('abrir-menu').addEventListener('click', () => { $('menu').classList.add('abierto'); $('cortina').classList.add('ver'); });
$('cortina').addEventListener('click', () => { $('menu').classList.remove('abierto'); $('cortina').classList.remove('ver'); });

async function copiar(texto, aviso) {
  try {
    await navigator.clipboard.writeText(texto);
    toast(aviso);
  } catch(e) {
    prompt('Copia este enlace:', texto);
  }
}

$('copiar').addEventListener('click', () => copiar(generarUrlManifest(), 'URL de TACIT STR copiada ✓'));
if ($('copiar-url-directo')) {
  $('copiar-url-directo').addEventListener('click', () => copiar(generarUrlManifest(), 'URL de TACIT STR copiada ✓'));
}

$('instalar').addEventListener('click', (e) => {
  e.preventDefault();
  const manifestUrl = generarUrlManifest();
  const stremioUrl = manifestUrl.replace(/^https?:\\/\\//, 'stremio://');
  window.location.href = stremioUrl;
});

$('instalar-web').addEventListener('click', (e) => {
  e.preventDefault();
  const manifestUrl = generarUrlManifest();
  const webUrl = 'https://web.stremio.com/#/addons?addon=' + encodeURIComponent(manifestUrl);
  window.open(webUrl, '_blank', 'noopener,noreferrer');
});

// Iniciar interfaz
pintarCuotasIdioma();
pintarFuentes();
pintarCalidades();
pintarResumen();
mostrarVista(location.hash.slice(1) || 'inicio');
</script>
</body>
</html>`;
}

module.exports = {
  renderConfigPage
};
