// Archivos de los mensajes: varias imágenes por mensaje, video, audio y notas de voz con
// su reproductor, PDF con vista previa, tarjetas de descarga y el visor a pantalla completa.
// También graba las notas de voz.
import { esc } from './texto.js';

export const LIMITE_MB = 25;
const LADO_IMAGEN = 360;
const BARRAS = 48;

export const pesoLegible = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
export const duracionLegible = (s) => { const t = Math.max(0, Math.round(s || 0)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
// Un mensaje guarda el primer archivo en `archivo` y los demás en `archivo.otros`.
export const archivosDe = (m) => (m?.archivo ? [m.archivo, ...(Array.isArray(m.archivo.otros) ? m.archivo.otros : [])] : []);

const extension = (nombre) => (String(nombre).includes('.') ? String(nombre).split('.').pop() : '').toLowerCase().slice(0, 5);
export function claseDe(f) {
  const t = f.tipo || ''; const e = extension(f.nombre);
  if (t.startsWith('image/') && !/svg/.test(t)) return 'imagen';
  if (f.voz || t.startsWith('audio/') || ['mp3', 'm4a', 'wav', 'ogg', 'oga', 'opus', 'aac', 'flac'].includes(e)) return 'audio';
  if (t.startsWith('video/') || ['mp4', 'mov', 'webm', 'm4v'].includes(e)) return 'video';
  if (t === 'application/pdf' || e === 'pdf') return 'pdf';
  return 'otro';
}
// Color e ícono de la tarjeta según el tipo de archivo (como los de Slack).
const TIPOS = [
  [/^(pdf)$/, '#e01e5a', 'PDF'], [/^(docx?|rtf|odt|pages)$/, '#1264a3', 'Documento'], [/^(xlsx?|xlsm|csv|tsv|numbers|ods)$/, '#007a5a', 'Hoja de cálculo'],
  [/^(pptx?|key|odp)$/, '#d4673a', 'Presentación'], [/^(zip|rar|7z|tar|gz)$/, '#8a6d1f', 'Comprimido'], [/^(txt|md|json|js|ts|html|css|sql|py|sh|xml|ya?ml)$/, '#616061', 'Texto'],
  [/^(mp3|m4a|wav|ogg|opus|aac|flac)$/, '#6e56cf', 'Audio'], [/^(mp4|mov|webm|m4v|avi|mkv)$/, '#3f6fd1', 'Video'], [/^(png|jpe?g|gif|webp|svg|heic|avif)$/, '#2f8f83', 'Imagen'],
];
function tipoLegible(f) {
  const e = extension(f.nombre);
  const t = TIPOS.find(([re]) => re.test(e));
  return { color: t?.[1] || '#616061', nombre: t?.[2] || 'Archivo', ext: e || 'arch' };
}

// Barras de un audio sin forma de onda guardada: fijas para cada archivo.
function ondasDe(f) {
  if (Array.isArray(f.ondas) && f.ondas.length) return f.ondas;
  let h = 7; for (const c of String(f.ruta || f.nombre).slice(-60)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return Array.from({ length: BARRAS }, (_, i) => { h = (h * 1103515245 + 12345 + i) >>> 0; return 25 + (h >>> 16) % 60; });
}

export function crearAdjuntos({ S, B, ico, aviso }) {
  const msgDe = (id) => S.porId.get(id) ?? S.sueltos?.get(id);
  // ---------- HTML de los adjuntos de un mensaje ----------
  function htmlImagen(f, i, varias) {
    const url = S.urlsArchivo.get(f.ruta);
    const tam = (f.ancho && f.alto) ? [f.ancho, f.alto] : S.tamImagen.get(f.ruta);
    const attrs = `data-adj="${i}" data-ruta="${esc(f.ruta)}" alt="${esc(f.nombre)}" title="${esc(f.nombre)}"`;
    if (varias) return `<img class="mini" ${attrs}${url ? ` data-listo="1" src="${esc(url)}"` : ''}>`;
    if (!tam) return `<img ${attrs}${url ? ` data-listo="1" src="${esc(url)}"` : ''}>`;
    const [w, h] = tam; const k = Math.min(1, LADO_IMAGEN / w, LADO_IMAGEN / h);
    return `<img ${attrs}${url ? ` data-listo="1" src="${esc(url)}"` : ''} style="width:${Math.round(w * k)}px;aspect-ratio:${w}/${h}">`;
  }
  function htmlAudio(f, i, clave) {
    const ondas = ondasDe(f);
    return `<div class="audio${f.voz ? ' voz' : ''}" data-adj="${i}" data-clave="${esc(clave)}" data-dur="${Number(f.duracion) || 0}">
      <button class="audio-play" data-accion="audio" title="Reproducir">${ico('play')}</button>
      <div class="audio-onda" data-accion="audio-ir">${ondas.map((v) => `<i style="height:${Math.max(8, Math.min(100, v))}%"></i>`).join('')}</div>
      <span class="audio-tiempo">${f.duracion ? duracionLegible(f.duracion) : '–:––'}</span>
      <button class="audio-vel" data-accion="audio-vel" title="Velocidad">1×</button>
      ${f.voz ? '' : `<span class="audio-nombre" title="${esc(f.nombre)}">${esc(f.nombre)}</span>`}
      <a class="icono audio-bajar" data-descarga="${i}" title="Descargar">${ico('importar')}</a>
    </div>`;
  }
  function htmlTarjeta(f, i, previa) {
    const t = tipoLegible(f);
    return `<div class="tarjeta-archivo" data-adj="${i}"${previa ? ' data-accion="ver-archivo" role="button" tabindex="0"' : ''}>
      <span class="ext" style="background:${t.color}">${esc(t.ext)}</span>
      <span class="datos"><b>${esc(f.nombre)}</b><small>${t.nombre} · ${pesoLegible(f.tamano || 0)}${previa ? ' · clic para ver' : ''}</small></span>
      <a class="icono" data-descarga="${i}" title="Descargar">${ico('importar')}</a>
    </div>`;
  }
  function htmlAdjuntos(m) {
    const lista = archivosDe(m);
    if (!lista.length) return '';
    const fotos = lista.map((f, i) => [f, i]).filter(([f]) => claseDe(f) === 'imagen');
    let html = '';
    if (fotos.length === 1) html += `<div class="archivo">${htmlImagen(fotos[0][0], fotos[0][1], false)}</div>`;
    else if (fotos.length > 1) html += `<div class="archivo galeria">${fotos.map(([f, i]) => htmlImagen(f, i, true)).join('')}</div>`;
    lista.forEach((f, i) => {
      const clase = claseDe(f);
      if (clase === 'imagen') return;
      if (clase === 'audio') html += `<div class="archivo">${htmlAudio(f, i, `${m.id}:${i}`)}</div>`;
      else if (clase === 'video') html += `<div class="archivo"><video class="video" data-adj="${i}" data-clave="${esc(`${m.id}:${i}`)}" data-ruta="${esc(f.ruta)}" controls preload="metadata" playsinline></video><div class="pie-video"><span>${esc(f.nombre)} · ${pesoLegible(f.tamano || 0)}</span><a class="enlace" data-descarga="${i}">Descargar</a></div></div>`;
      else html += `<div class="archivo">${htmlTarjeta(f, i, clase === 'pdf')}</div>`;
    });
    return html;
  }

  // ---------- direcciones ----------
  async function urlDe(f) {
    const previa = S.urlsArchivo.get(f.ruta);
    const url = await B.urlArchivo(f);
    if (previa !== url) S.urlsArchivo.set(f.ruta, url);
    return url;
  }
  const paraBajar = (url, nombre) => (url.startsWith('http') ? `${url}${url.includes('?') ? '&' : '?'}download=${encodeURIComponent(nombre)}` : url);
  const archivoDeNodo = (n) => archivosDe(msgDe(n.closest('.msg, .fila-archivo')?.dataset.id))[Number(n.closest('[data-adj]')?.dataset.adj ?? n.dataset.descarga)];

  // Pone la dirección real a imágenes, videos y enlaces de descarga recién pintados.
  async function resolver(el) {
    for (const n of el.querySelectorAll('img[data-ruta]:not([data-listo]), video[data-ruta]:not([data-listo])')) {
      n.dataset.listo = '1';
      const f = archivoDeNodo(n); if (!f) continue;
      urlDe(f).then((url) => { n.src = url; }).catch(() => { n.replaceWith(Object.assign(document.createElement('span'), { className: 'archivo-perdido', textContent: 'Este archivo ya no está disponible.' })); });
    }
  }
  async function descargar(n) {
    const f = archivoDeNodo(n) || archivosDe(msgDe(n.closest('.msg, .fila-archivo')?.dataset.id))[Number(n.dataset.descarga)];
    if (!f) return;
    try {
      const url = paraBajar(await urlDe(f), f.nombre);
      const a = Object.assign(document.createElement('a'), { href: url, download: f.nombre, target: '_blank', rel: 'noopener' });
      document.body.append(a); a.click(); a.remove();
    } catch { aviso('No se pudo descargar: el archivo ya no está disponible.'); }
  }

  // ---------- reproductor de audio ----------
  // Un solo audio suena a la vez. Vive fuera de la lista de mensajes: si la lista se
  // vuelve a pintar (llegó un mensaje), el sonido sigue y los controles se ponen al día.
  const audio = new Audio(); audio.preload = 'auto';
  let sonando = null; // { clave, dur, vel }
  const velocidades = [1, 1.5, 2];
  const nodos = (clave) => document.querySelectorAll(`.audio[data-clave="${CSS.escape(clave)}"]`);
  function pintarAudio(clave = sonando?.clave) {
    if (!clave) return;
    const activo = sonando?.clave === clave;
    for (const el of nodos(clave)) {
      const dur = (activo && Number.isFinite(audio.duration) && audio.duration) || sonando?.dur || Number(el.dataset.dur) || 0;
      const p = activo && dur ? Math.min(1, audio.currentTime / dur) : 0;
      const barras = el.querySelectorAll('.audio-onda i');
      barras.forEach((b, i) => b.classList.toggle('pasada', activo && i / barras.length < p));
      el.classList.toggle('sonando', activo && !audio.paused);
      el.querySelector('.audio-play').innerHTML = ico(activo && !audio.paused ? 'pausa' : 'play');
      el.querySelector('.audio-tiempo').textContent = activo && (audio.currentTime > 0 || !audio.paused) ? duracionLegible(audio.currentTime) : (dur ? duracionLegible(dur) : '–:––');
      el.querySelector('.audio-vel').textContent = `${activo ? sonando.vel : 1}×`.replace('.', ',');
    }
  }
  audio.addEventListener('timeupdate', () => pintarAudio());
  audio.addEventListener('play', () => pintarAudio());
  audio.addEventListener('pause', () => pintarAudio());
  audio.addEventListener('ended', () => { const c = sonando?.clave; audio.currentTime = 0; sonando = null; pintarAudio(c); });
  audio.addEventListener('error', () => { if (!sonando) return; const c = sonando.clave; sonando = null; pintarAudio(c); aviso('No se pudo reproducir este audio.'); });

  async function alternarAudio(el, { fraccion = null } = {}) {
    const clave = el.dataset.clave;
    if (sonando?.clave === clave) {
      if (fraccion != null) { const d = (Number.isFinite(audio.duration) && audio.duration) || sonando.dur; if (d) audio.currentTime = fraccion * d; if (audio.paused) audio.play().catch(() => {}); } else if (audio.paused) audio.play().catch(() => {}); else audio.pause();
      return;
    }
    const f = el._archivo || archivoDeNodo(el); if (!f) return;
    const anterior = sonando?.clave;
    sonando = { clave, dur: Number(f.duracion) || 0, vel: 1 };
    pintarAudio(anterior);
    try {
      audio.src = el._url || await urlDe(f);
      audio.playbackRate = 1;
      if (fraccion != null && sonando.dur) audio.currentTime = fraccion * sonando.dur;
      await audio.play();
    } catch { if (sonando?.clave === clave) { sonando = null; pintarAudio(clave); aviso('No se pudo reproducir este audio.'); } }
  }
  function cambiarVelocidad(el) {
    if (sonando?.clave !== el.dataset.clave) return alternarAudio(el);
    sonando.vel = velocidades[(velocidades.indexOf(sonando.vel) + 1) % velocidades.length];
    audio.playbackRate = sonando.vel; pintarAudio();
  }
  function detenerAudio(clave) { if (!clave || sonando?.clave === clave) { audio.pause(); const c = sonando?.clave; sonando = null; if (c) pintarAudio(c); } }

  // ---------- visor ----------
  function cerrarVisor() { document.querySelector('.visor')?.remove(); }
  function abrirVisor({ titulo = '', cuerpo, urlBajar = null, nombre = '', urlAbrir = null, anterior = null, siguiente = null }) {
    cerrarVisor();
    const v = document.createElement('div');
    v.className = 'visor';
    v.innerHTML = `<header><span class="visor-titulo">${esc(titulo)}</span>
        ${urlAbrir ? `<a class="icono" href="${esc(urlAbrir)}" target="_blank" rel="noopener" title="Abrir en una pestaña nueva">${ico('externo')}</a>` : ''}
        ${urlBajar ? `<a class="icono" href="${esc(urlBajar)}" download="${esc(nombre)}" target="_blank" rel="noopener" title="Descargar">${ico('importar')}</a>` : ''}
        <button class="icono" data-cerrar-visor title="Cerrar (Esc)">${ico('cerrar')}</button></header>
      <div class="visor-cuerpo">${anterior ? `<button class="visor-nav izq" title="Anterior">${ico('izquierda')}</button>` : ''}${cuerpo}${siguiente ? `<button class="visor-nav der" title="Siguiente">${ico('derecha')}</button>` : ''}</div>`;
    v.addEventListener('click', (e) => {
      if (e.target.closest('.visor-nav.izq')) return anterior();
      if (e.target.closest('.visor-nav.der')) return siguiente();
      if (e.target.closest('[data-cerrar-visor]') || e.target === v || e.target.classList.contains('visor-cuerpo')) cerrarVisor();
    });
    v._nav = { anterior, siguiente };
    document.body.append(v);
  }
  addEventListener('keydown', (e) => {
    const v = document.querySelector('.visor'); if (!v) return;
    if (e.key === 'ArrowLeft' && v._nav.anterior) v._nav.anterior();
    if (e.key === 'ArrowRight' && v._nav.siguiente) v._nav.siguiente();
  });
  // Imagen a pantalla completa; con las flechas se pasa por las demás imágenes a la vista.
  function verImagen(img) {
    const todas = [...(img.closest('.mensajes, .lista-archivos') || document).querySelectorAll('.archivo img[data-adj], img.previa-img')].filter((x) => x.src);
    const i = todas.indexOf(img);
    const f = img.dataset.adj != null ? archivoDeNodo(img) : null;
    abrirVisor({
      titulo: f?.nombre || '', nombre: f?.nombre || 'imagen',
      cuerpo: `<img src="${esc(img.src)}" alt="">`,
      urlBajar: f ? paraBajar(img.src, f.nombre) : null, urlAbrir: img.src.startsWith('http') ? img.src : null,
      anterior: i > 0 ? () => verImagen(todas[i - 1]) : null,
      siguiente: i >= 0 && i < todas.length - 1 ? () => verImagen(todas[i + 1]) : null,
    });
  }
  async function verArchivo(n) {
    const f = archivoDeNodo(n); if (!f) return;
    try {
      const url = await urlDe(f);
      abrirVisor({ titulo: f.nombre, nombre: f.nombre, urlBajar: paraBajar(url, f.nombre), urlAbrir: url.startsWith('http') ? url : null,
        cuerpo: `<iframe class="visor-doc" src="${esc(url)}" title="${esc(f.nombre)}"></iframe>` });
    } catch { aviso('Este archivo ya no está disponible.'); }
  }
  function verMarco(url, titulo) {
    abrirVisor({ titulo, cuerpo: `<iframe class="visor-video" src="${esc(url)}" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>` });
  }

  // Clics dentro de un mensaje que tienen que ver con archivos. Devuelve true si lo atendió.
  function alClic(e) {
    const bajar = e.target.closest('[data-descarga]');
    if (bajar) { e.preventDefault(); e.stopPropagation(); descargar(bajar); return true; }
    const img = e.target.closest('.archivo img, img.previa-img');
    if (img?.src) { verImagen(img); return true; }
    const b = e.target.closest('[data-accion]');
    if (!b) return false;
    const a = b.dataset.accion;
    if (a === 'audio') { alternarAudio(b.closest('.audio')); return true; }
    if (a === 'audio-vel') { cambiarVelocidad(b.closest('.audio')); return true; }
    if (a === 'audio-ir') { const r = b.getBoundingClientRect(); alternarAudio(b.closest('.audio'), { fraccion: Math.max(0, Math.min(0.999, (e.clientX - r.left) / r.width)) }); return true; }
    if (a === 'ver-archivo') { verArchivo(b); return true; }
    if (a === 'ver-marco') { verMarco(b.dataset.marco, b.dataset.titulo || ''); return true; }
    return false;
  }

  // Un video que se está viendo no se corta cuando la lista se vuelve a pintar: el nodo
  // viejo pasa a ocupar el lugar del nuevo.
  function conservarVideos(el) {
    const vivos = [...el.querySelectorAll('video[data-clave]')].filter((v) => v.currentTime > 0 || !v.paused);
    return () => vivos.forEach((v) => { const nuevo = el.querySelector(`video[data-clave="${CSS.escape(v.dataset.clave)}"]`); if (nuevo) nuevo.replaceWith(v); });
  }

  return { htmlAdjuntos, resolver, alClic, pintarAudio, detenerAudio, conservarVideos, abrirVisor, cerrarVisor, verMarco, urlDe, alternarAudio, htmlAudio };
}

// ---------- medidas antes de enviar ----------
// Ancho y alto de una imagen: viajan con el mensaje para reservar su lugar en el chat.
export async function medidasDe(file) {
  if (!file.type.startsWith('image/') || /svg/.test(file.type)) return {};
  try {
    const bmp = await createImageBitmap(file);
    const r = { ancho: bmp.width, alto: bmp.height }; bmp.close?.();
    return r;
  } catch { return {}; }
}
export async function duracionDe(file) {
  if (!/^(audio|video)\//.test(file.type)) return {};
  return new Promise((ok) => {
    const a = document.createElement(file.type.startsWith('video/') ? 'video' : 'audio');
    const url = URL.createObjectURL(file);
    const fin = (r) => { URL.revokeObjectURL(url); ok(r); };
    a.preload = 'metadata';
    a.onloadedmetadata = () => fin(Number.isFinite(a.duration) && a.duration > 0 ? { duracion: Math.round(a.duration * 10) / 10 } : {});
    a.onerror = () => fin({});
    setTimeout(() => fin({}), 4000);
    a.src = url;
  });
}

// ---------- grabar una nota de voz ----------
export const puedeGrabar = () => Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder) && (!window.charlaEscritorio || window.charlaMicrofono === true);

// Empieza a grabar. Devuelve { terminar(), cancelar() }; alNivel(0..1) y alTiempo(seg) avisan mientras graba.
export async function grabarVoz({ alNivel = () => {}, alTiempo = () => {}, maximo = 15 * 60 } = {}) {
  let flujo;
  try { flujo = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
  catch (e) {
    throw new Error(/NotAllowed|Permission|denied/i.test(`${e.name} ${e.message}`)
      ? 'Charla no tiene permiso para usar el micrófono. Actívalo en el candado de la barra de direcciones (o en los ajustes del sistema) y prueba de nuevo.'
      : 'No se encontró un micrófono en este equipo.');
  }
  // mp4/aac suena en todos lados (iPhone incluido); webm queda para los navegadores que no lo graban.
  const tipo = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t)) || '';
  const grabadora = new MediaRecorder(flujo, tipo ? { mimeType: tipo, audioBitsPerSecond: 64000 } : undefined);
  const trozos = []; const picos = [];
  grabadora.ondataavailable = (e) => { if (e.data.size) trozos.push(e.data); };

  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = Ctx ? new Ctx() : null; let analizador = null; let datos = null;
  if (ctx) {
    analizador = ctx.createAnalyser(); analizador.fftSize = 512;
    ctx.createMediaStreamSource(flujo).connect(analizador);
    datos = new Uint8Array(analizador.fftSize);
  }
  const inicio = performance.now(); let activo = true;
  const reloj = setInterval(() => {
    if (!activo) return;
    let nivel = 0;
    if (analizador) { analizador.getByteTimeDomainData(datos); let max = 0; for (const v of datos) max = Math.max(max, Math.abs(v - 128)); nivel = Math.min(1, max / 90); }
    picos.push(nivel); alNivel(nivel);
    const seg = (performance.now() - inicio) / 1000; alTiempo(seg);
    if (seg >= maximo && grabadora.state === 'recording') grabadora.stop();
  }, 80);
  const soltar = () => { activo = false; clearInterval(reloj); flujo.getTracks().forEach((t) => t.stop()); ctx?.close().catch(() => {}); };
  const fin = new Promise((ok) => { grabadora.onstop = ok; });
  grabadora.start(250);

  return {
    async terminar() {
      const duracion = Math.round((performance.now() - inicio) / 100) / 10;
      if (grabadora.state !== 'inactive') grabadora.stop();
      await fin; soltar();
      const mime = (grabadora.mimeType || tipo || 'audio/webm').split(';')[0];
      const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
      const cuando = new Date().toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).replace(/[,.]/g, '');
      const file = new File(trozos, `Nota de voz ${cuando}.${ext}`, { type: mime });
      // La forma de la onda, resumida en BARRAS valores de 8 a 100.
      const ondas = Array.from({ length: BARRAS }, (_, i) => {
        const a = Math.floor((i * picos.length) / BARRAS); const b = Math.max(a + 1, Math.floor(((i + 1) * picos.length) / BARRAS));
        return Math.round(8 + 92 * Math.max(0, ...picos.slice(a, b)));
      });
      return { file, meta: { voz: true, duracion, ondas } };
    },
    cancelar() { try { if (grabadora.state !== 'inactive') grabadora.stop(); } catch { /* ya estaba detenida */ } soltar(); },
  };
}
