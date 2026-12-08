import { CONFIG } from './config.js';
import { ico } from './iconos.js';
import { crearAvisos } from './avisos.js';
import { esc, formato as formatoTexto, enlacesDe, soloEmojis, incrustable, idDeMensaje } from './texto.js';
import { crearAdjuntos, archivosDe, claseDe, pesoLegible, duracionLegible, medidasDe, duracionDe, grabarVoz, puedeGrabar, LIMITE_MB } from './adjuntos.js';

// ?demo fuerza el modo demo aunque haya servidor configurado (para probar el diseño).
const conServidor = Boolean(CONFIG.supabaseUrl && CONFIG.supabaseAnonKey) && !new URLSearchParams(location.search).has('demo');
const B = (conServidor ? await import('./backend-supabase.js') : await import('./backend-demo.js')).crear(CONFIG);

const $ = (sel, el = document) => el.querySelector(sel);
const app = $('#app');
const EMOJIS = ['👍', '❤️', '😂', '🎉', '🙏', '👀', '✅', '🔥', '🙌', '😍', '😮', '💯', '👏', '🤔', '😢', '🚀'];
const MAX_ADJUNTOS = 10;
const URL_PUBLICA = 'https://francoyanine.github.io/charla/';
const MENCIONES_GRUPO = ['canal', 'todos', 'aqui'];
const AGRUPAR_MS = 5 * 60 * 1000;

const S = {
  yo: null,
  usuarios: new Map(),
  slack: new Map(), // personas de Slack importadas (slack_id -> {nombre, avatar_url})
  canales: [],
  actual: null,
  mensajes: new Map(), // canalId -> [mensajes]
  porId: new Map(),
  noLeidos: {},
  ultimo: {}, // canalId -> fecha del último mensaje
  cerrado: {}, // canalId -> fecha hasta la que cerré esa conversación
  hilo: null,
  enLinea: new Set(),
  escribiendo: new Map(), // `${canal}:${hilo}` -> Map(userId -> timeout)
  editando: null,
  borradores: {},
  urlsArchivo: new Map(), // ruta -> dirección ya resuelta
  tamImagen: new Map(), // ruta -> [ancho, alto] reales
  sueltos: new Map(), // mensajes fuera de la lista del canal (citados, de una aplicación, de la pestaña Archivos)
  previas: new Map(), // dirección -> vista previa ({titulo, …}), null si no tiene, 'pidiendo'
  pendientes: {}, // archivos listos para enviar, por cuadro de texto
  bots: [], // aplicaciones que publican donde puedo ver
  app: null, // aplicación abierta (en vez de un canal)
  noLeer: null, // canal que dejé "como no leído": no se marca leído solo
  version: 0, // versión de la base de datos: lo que depende de la migración 011 aparece con 11
  hilos: [], // hilos donde participo (con cuántas respuestas no leí)
};
// Número del ícono, sonido y notificaciones (ver avisos.js).
const AV = crearAvisos({ B, S, aviso: (t) => aviso(t), tituloCanal: (c) => tituloCanal(c), alVolver: () => marcarActualLeido() });

const buscarMsg = (id) => S.porId.get(id) ?? S.sueltos.get(id);
const ADJ = crearAdjuntos({ S, B, ico, aviso: (t) => aviso(t) });

// ---------- utilidades ----------
const COLORES = ['#6e56cf', '#d4673a', '#2f8f83', '#b54a7c', '#3f6fd1', '#8a6d1f', '#4d8a3a', '#9a4fd0'];
const colorDe = (id) => COLORES[[...String(id)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORES.length];
const iniciales = (n) => (n || '?').split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
const hora = (iso) => new Date(iso).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });

function dia(iso) {
  const d = new Date(iso); const hoy = new Date(); const ayer = new Date(Date.now() - 864e5);
  if (d.toDateString() === hoy.toDateString()) return 'Hoy';
  if (d.toDateString() === ayer.toDateString()) return 'Ayer';
  return d.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() !== hoy.getFullYear() && { year: 'numeric' }) });
}
function hace(iso) {
  const min = Math.round((Date.now() - new Date(iso)) / 60000);
  if (min < 1) return 'recién';
  if (min < 60) return `hace ${min} min`;
  if (min < 1440) return `hace ${Math.round(min / 60)} h`;
  return dia(iso).toLowerCase();
}
const ms = (iso) => (iso ? Date.parse(iso) || 0 : 0);
const sinTildes = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const slugCanal = (s) => sinTildes(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const porNombre = (a, b) => a.nombre.localeCompare(b.nombre, 'es');
function usuario(id) { return S.usuarios.get(id); }
function autor(m) {
  if (m.bot_nombre) return { nombre: m.bot_nombre, bot: true };
  if (!m.user_id && m.slack_autor) {
    const s = S.slack.get(m.slack_autor);
    return { nombre: s?.nombre ?? 'Alguien de Slack', avatar_url: s?.avatar_url, id: m.slack_autor };
  }
  return usuario(m.user_id) || { nombre: 'Ex integrante', id: m.user_id };
}
function avatar(u, chico = false) {
  const cls = `av${chico ? ' chico' : ''}${u.bot ? ' bot' : ''}`;
  if (u.bot) return `<div class="${cls}" style="background:${colorDe(u.nombre)}">${ico('robot')}</div>`;
  if (u.avatar_url) return `<div class="${cls}"><img src="${esc(u.avatar_url)}" alt="" referrerpolicy="no-referrer"></div>`;
  return `<div class="${cls}" style="background:${colorDe(u.id)}">${esc(iniciales(u.nombre))}</div>`;
}
function aviso(texto) {
  document.querySelector('.aviso')?.remove();
  const el = document.createElement('div');
  el.className = 'aviso'; el.textContent = texto;
  document.body.append(el);
  setTimeout(() => el.remove(), 3500);
}
function meMenciona(texto) {
  const re = new RegExp(`(^|[\\s(])@(${[S.yo.usuario, ...MENCIONES_GRUPO].map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'i');
  return re.test(texto || '');
}

// Dirección de un mensaje (para copiarla o compartirla) y cómo reconocer una de Charla.
const baseCharla = () => location.origin + location.pathname;
const esCharla = (u) => u.startsWith(baseCharla()) || u.startsWith(URL_PUBLICA);
const enlaceMensaje = (m) => `${baseCharla()}${conServidor ? '?' : '?demo&'}m=${m.id}`;
function formato(t) {
  return formatoTexto(t, {
    yoId: S.yo.id, grupos: MENCIONES_GRUPO, esCharla,
    usuarioPorHandle: (h) => [...S.usuarios.values()].find((x) => x.usuario.toLowerCase() === h),
    canalPorNombre: (n) => S.canales.find((c) => !c.es_dm && c.nombre === n),
  });
}
// Lo que se lee de un mensaje en una notificación o un resumen de una línea.
function textoCorto(m) {
  if (m.texto) return m.texto;
  const f = archivosDe(m); if (!f.length) return '';
  if (f[0].voz) return `🎤 Nota de voz (${duracionLegible(f[0].duracion)})`;
  return f.length > 1 ? `📎 ${f.length} archivos` : `📎 ${f[0].nombre}`;
}

// ---------- canales ----------
const otroDelDM = (c) => c.miembros.find((id) => id !== S.yo.id) || S.yo.id;
// DM importado de Slack con alguien que todavía no entró a Charla: solo estoy yo.
const dmSinContraparte = (c) => c.es_dm && c.nombre.startsWith('slack:') && !c.miembros.some((id) => id !== S.yo.id);
function tituloCanal(c) {
  if (!c) return '';
  if (!c.es_dm) return `${c.es_privado ? '🔒 ' : '# '}${c.nombre}`;
  if (dmSinContraparte(c)) return c.descripcion || 'Mensaje directo';
  const u = usuario(otroDelDM(c));
  return u ? (u.id === S.yo.id ? `${u.nombre} (tú)` : u.nombre) : 'Mensaje directo';
}
// Si hay más de una conversación con la misma persona, gana la más reciente.
function dmCon(userId) {
  return S.canales.filter((c) => c.es_dm && !dmSinContraparte(c) && c.miembros.includes(S.yo.id) && otroDelDM(c) === userId)
    .sort((a, b) => ms(S.ultimo[b.id]) - ms(S.ultimo[a.id]))[0];
}
function canal(id) { return S.canales.find((c) => c.id === id); }
// Vuelve a pedir los canales (me agregaron a uno, llegó un DM nuevo…).
async function traerCanales() {
  S.canales = await B.canales();
  if (S.actual) S.actual = canal(S.actual.id) || S.actual;
  pintarLateral();
}
// De cada canal donde estoy: no leídos, último mensaje y hasta cuándo cerré la conversación.
async function traerConversaciones() {
  const conv = await B.conversaciones();
  S.noLeidos = conv.noLeidos; S.ultimo = conv.ultimo; S.cerrado = conv.cerrado;
}
const soyMiembro = (c) => c.miembros.includes(S.yo.id);
const esGeneral = (c) => c.nombre === 'general';
// Un DM se lista si tiene mensajes y no lo cerré después del último (o si lo tengo abierto).
const dmCerrado = (c) => ms(S.cerrado[c.id]) >= ms(S.ultimo[c.id]);
const dmVisible = (c) => c.es_dm && soyMiembro(c) && (S.actual?.id === c.id || (Boolean(S.ultimo[c.id]) && !dmCerrado(c)));
function personaDM(c) {
  if (!dmSinContraparte(c)) return usuario(otroDelDM(c)) || { nombre: 'Mensaje directo', id: c.id };
  const s = [...S.slack.values()].find((x) => x.nombre === c.descripcion);
  return { nombre: c.descripcion || 'Mensaje directo', avatar_url: s?.avatar_url, id: s?.slack_id || c.id };
}
const canalDeInicio = () => S.canales.find((c) => esGeneral(c) && soyMiembro(c)) || S.canales.find((c) => !c.es_dm && soyMiembro(c)) || S.canales.find((c) => !c.es_dm);

// ---------- mensajes en memoria ----------
function guardarMensaje(m) {
  const previo = S.porId.get(m.id);
  if (previo) { Object.assign(previo, { ...m, reacciones: m.reacciones || previo.reacciones }); return previo; }
  const nuevo = { ...m, reacciones: m.reacciones || [] };
  S.porId.set(m.id, nuevo);
  if (ms(m.created_at) > ms(S.ultimo[m.channel_id])) S.ultimo[m.channel_id] = m.created_at;
  const lista = S.mensajes.get(m.channel_id);
  if (lista) {
    lista.push(nuevo);
    if (lista.length > 1 && lista[lista.length - 2].created_at > nuevo.created_at) lista.sort((a, b) => a.created_at.localeCompare(b.created_at));
  }
  return nuevo;
}
function quitarMensaje(id) {
  const m = S.porId.get(id);
  if (!m) return null;
  const lista = S.mensajes.get(m.channel_id) || [];
  const ids = new Set([id, ...lista.filter((x) => x.parent_id === id).map((x) => x.id)]);
  S.mensajes.set(m.channel_id, lista.filter((x) => !ids.has(x.id)));
  ids.forEach((x) => S.porId.delete(x));
  return m;
}
async function cargarCanal(id) {
  if (S.mensajes.has(id)) return;
  const lista = await B.mensajes(id);
  if (S.mensajes.has(id)) return; // otra carga del mismo canal terminó primero
  // Mensajes de este canal que llegaron en vivo antes de abrirlo: están anotados pero
  // sin lista. Se sueltan y se vuelven a guardar; si no, quedaban fuera del chat.
  const sueltos = [...S.porId.values()].filter((m) => m.channel_id === id);
  sueltos.forEach((m) => S.porId.delete(m.id));
  S.mensajes.set(id, []);
  lista.forEach(guardarMensaje);
  sueltos.filter((m) => !S.porId.has(m.id) && (!lista.length || m.created_at >= lista[lista.length - 1].created_at)).forEach(guardarMensaje);
}

// ---------- ponerse al día ----------
// La conexión en vivo puede cortarse sin avisar (el computador durmió, cambió la red,
// venció la sesión). Cada minuto, y al volver a la ventana, se piden los mensajes
// posteriores al último visto: lo que no llegó en vivo aparece igual.
let ultimoVisto = null; // fecha (del servidor) del mensaje más nuevo que ya pasó por la app
let poniendoAlDia = false;
const TOPE_AL_DIA = 300;
async function ponerseAlDia() {
  if (poniendoAlDia || !S.yo || !ultimoVisto || !B.novedades) return;
  poniendoAlDia = true;
  try {
    await B.revisarConexion?.();
    const nuevos = await B.novedades(ultimoVisto, TOPE_AL_DIA);
    if (nuevos.length >= TOPE_AL_DIA) {
      // Estuvo mucho tiempo sin conexión: se vuelve a cargar todo.
      ultimoVisto = nuevos[nuevos.length - 1].created_at;
      S.mensajes.clear(); S.porId.clear();
      await traerConversaciones();
      await AV.recargar();
      ultimoVisto = (await B.ultimaFecha()) || ultimoVisto;
      await traerCanales(); if (S.actual) abrirCanal(S.actual.id);
    } else for (const m of nuevos) if (!S.porId.has(m.id)) await handlers.onMensaje('INSERT', m);
  } catch { /* sin red: se reintenta en la próxima vuelta */ }
  poniendoAlDia = false;
}

// ---------- pantalla de entrada ----------
const LOGO = `<svg class="logo" viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="16" fill="#6e56cf"/><path d="M18 22a6 6 0 0 1 6-6h16a6 6 0 0 1 6 6v12a6 6 0 0 1-6 6h-9l-8 7v-7h-1a6 6 0 0 1-4-1.5" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="26" cy="28" r="2.2" fill="#fff"/><circle cx="32" cy="28" r="2.2" fill="#fff"/><circle cx="38" cy="28" r="2.2" fill="#fff"/></svg>`;

const G_LOGO = `<svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.9 6.1C12.5 13.6 17.8 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z"/><path fill="#FBBC05" d="M10.5 28.6A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.6l-7.9-6.1A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.7l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.2 0-11.5-4.2-13.4-9.9l-7.9 6.1C6.6 42.6 14.6 48 24 48z"/></svg>`;

function errorDeURL() {
  const p = new URLSearchParams(location.hash.slice(1) || location.search.slice(1));
  const e = p.get('error_description');
  if (!e) return '';
  history.replaceState(null, '', location.pathname);
  return /database error/i.test(e) ? `Solo pueden entrar cuentas @${CONFIG.dominios.join(', @')}.` : e;
}

const DESCARGA_MAC = 'https://github.com/francoyanine/charla/releases/latest/download/Charla.dmg';
const enlaceMac = (clase) => (!window.charlaEscritorio && /Macintosh/.test(navigator.userAgent) && conServidor
  ? `<p class="${clase}"><a href="${DESCARGA_MAC}">Descargar Charla para Mac</a></p>` : '');

function pintarEntrada(error = '') {
  const cuerpo = conServidor
    ? `<button class="boton-google" id="btnGoogle">${G_LOGO}<span>Iniciar sesión con Google</span></button>
       <p class="nota">Usa tu cuenta <b>@${esc(CONFIG.dominios.join(', @'))}</b></p>`
    : `<div class="lista-demo">${B.usuariosDemo().map((u) => `<button data-demo="${u.id}">${avatar(u, true)}<span>Entrar como <b>${esc(u.nombre)}</b></span></button>`).join('')}</div>
       <p class="nota">Modo demo: abre otra pestaña y entra como otra persona para ver el tiempo real.</p>`;
  app.innerHTML = `<div class="entrada"><div class="entrada-marca">${LOGO}<span>Charla</span></div>
    <div class="tarjeta-entrada"><h1>Inicia sesión en ${esc(CONFIG.nombreEspacio)}</h1><p>Te recomendamos usar tu correo de trabajo.</p>${cuerpo}${error ? `<p class="error">${esc(error)}</p>` : ''}${enlaceMac('nota')}</div></div>`;
  $('#btnGoogle')?.addEventListener('click', (e) => {
    e.target.disabled = true;
    B.entrar().catch((err) => pintarEntrada(err.message));
    if (window.charlaEscritorio) setTimeout(() => { e.target.disabled = false; }, 4000);
  });
  app.querySelectorAll('[data-demo]').forEach((b) => b.addEventListener('click', () => B.entrarDemo(b.dataset.demo)));
}

// ---------- estructura ----------
function pintarEstructura() {
  app.innerHTML = `
  <div class="shell" id="shell">
    <header class="barra-superior">
      <button class="icono btn-menu" id="btnMenu" title="Canales">${ico('menu')}</button>
      <button class="buscar" id="btnBuscar">${ico('buscar')}<span>Buscar en ${esc(CONFIG.nombreEspacio)}</span><kbd>⌘K</kbd></button>
    </header>
    <nav class="riel">
      <div class="riel-espacio" title="${esc(CONFIG.nombreEspacio)}">${esc(iniciales(CONFIG.nombreEspacio))}</div>
      <button class="riel-item activo" data-riel="inicio">${ico('home')}<span>Inicio</span></button>
      <button class="riel-item" data-riel="dms">${ico('dm')}<span>MD</span></button>
      <button class="riel-item" data-riel="actividad">${ico('campana')}<span>Actividad</span></button>
      <div class="riel-espacio-libre"></div>
      <button class="riel-yo" id="btnYo" title="Tu perfil"></button>
    </nav>
    <aside class="lateral">
      <div class="espacio"><button class="espacio-nombre" id="btnEspacio">${esc(CONFIG.nombreEspacio)} ${ico('abajo', 'chico')}</button>${conServidor ? '' : '<span class="pastilla-demo">demo</span>'}<button class="icono icono-claro" id="btnNuevoMensaje" title="Nuevo mensaje">${ico('nuevo')}</button></div>
      <nav class="listas">
        <button class="item fijo" id="btnHilos" hidden><span class="hash">${ico('hilo', 'chico')}</span><span class="nombre">Hilos</span></button>
        <div class="seccion" data-seccion="canales">${ico('abajo', 'caret')}<span>Canales</span></div>
        <ul id="listaCanales"></ul>
        <button class="item agregar" id="btnAgregarCanal"><span class="hash cuadro">${ico('mas')}</span><span class="nombre">Agregar canales</span></button>
        <div class="seccion" data-seccion="dms" id="seccionDMs">${ico('abajo', 'caret')}<span>Mensajes directos</span></div>
        <ul id="listaDMs"></ul>
        <button class="item agregar" id="btnNuevoDM"><span class="hash cuadro">${ico('mas')}</span><span class="nombre">Nuevo mensaje</span></button>
        <div class="seccion" data-seccion="apps" id="seccionApps" hidden>${ico('abajo', 'caret')}<span>Aplicaciones</span></div>
        <ul id="listaApps"></ul>
        <button class="item agregar" id="btnAutomatizar" hidden><span class="hash cuadro">${ico('mas')}</span><span class="nombre">Aplicaciones y automatizaciones</span></button>
      </nav>
      ${enlaceMac('descarga-mac')}
    </aside>
    <main class="principal">
      <header class="cabecera" id="cabecera"></header>
      <div class="mensajes" id="mensajes"></div>
      <div class="escribiendo" id="escribiendoPrincipal"></div>
      <div id="composerPrincipal"></div>
    </main>
    <aside class="hilo" id="hilo" hidden></aside>
  </div>`;
  $('#btnBuscar').addEventListener('click', () => abrirBusqueda());
  $('#btnAgregarCanal').addEventListener('click', (e) => menu(e.currentTarget, [
    { ico: 'mas', texto: 'Crear un canal', accion: abrirNuevoCanal },
    { ico: 'buscar', texto: 'Explorar canales', accion: abrirExplorar },
  ]));
  $('#btnNuevoDM').addEventListener('click', abrirNuevoMensaje);
  $('#btnMenu').addEventListener('click', () => $('#shell').classList.toggle('menu-abierto'));
  $('#btnYo').addEventListener('click', menuYo);
  $('#btnEspacio').addEventListener('click', menuYo);
  $('#btnNuevoMensaje').addEventListener('click', abrirNuevoMensaje);
  app.querySelectorAll('.seccion').forEach((sec) => sec.addEventListener('click', () => {
    sec.classList.toggle('plegada');
    sec.nextElementSibling.hidden = sec.classList.contains('plegada');
    if (sec.dataset.seccion !== 'apps' && sec.nextElementSibling.nextElementSibling?.classList.contains('agregar')) sec.nextElementSibling.nextElementSibling.hidden = sec.classList.contains('plegada');
  }));
  app.querySelectorAll('[data-riel]').forEach((b) => b.addEventListener('click', () => {
    app.querySelectorAll('[data-riel]').forEach((x) => x.classList.toggle('activo', x === b));
    if (b.dataset.riel === 'dms') $('#seccionDMs').scrollIntoView({ block: 'start', behavior: 'smooth' });
    if (b.dataset.riel === 'actividad') abrirBusqueda(`@${S.yo.usuario}`);
    $('#shell').classList.add('menu-abierto');
  }));
  $('#listaCanales').addEventListener('click', (e) => { const b = e.target.closest('[data-canal]'); if (b) abrirCanal(b.dataset.canal); });
  $('#listaDMs').addEventListener('click', (e) => {
    const x = e.target.closest('[data-cerrar-dm]'); if (x) return cerrarDM(canal(x.dataset.cerrarDm));
    const b = e.target.closest('[data-canal]'); if (b) abrirCanal(b.dataset.canal);
  });
  $('#listaApps').addEventListener('click', (e) => { const b = e.target.closest('[data-app]'); if (b) abrirApp(b.dataset.app); });
  $('#btnHilos').addEventListener('click', abrirHilos);
  $('#btnAutomatizar').addEventListener('click', () => abrirAutomatizaciones());
  activarSoltar($('.principal'), () => (S.actual ? $('#composerPrincipal') : null), () => tituloCanal(S.actual));
  activarSoltar($('#hilo'), () => $('#composerHilo'), () => 'este hilo');
  $('#cabecera').addEventListener('click', (e) => {
    if (S.app) { const t = e.target.closest('[data-app-pestana]'); if (t) { S.app.pestana = t.dataset.appPestana; pintarApp(); } return; }
    const c = S.actual; if (!c) return;
    if (e.target.closest('#btnArchivos')) return abrirArchivos(c);
    if (e.target.closest('#btnResumen')) return abrirResumen();
    if (e.target.closest('#btnMiembros')) return abrirDetalles(c);
    const h = e.target.closest('#tituloCanal'); if (!h) return;
    if (c.es_dm) menu(h, [{ ico: 'cerrar', texto: 'Cerrar conversación', accion: () => cerrarDM(c) }]); else abrirDetalles(c);
  });
  $('#composerPrincipal').addEventListener('click', (e) => {
    const b = e.target.closest('[data-unirse]'); if (!b || !S.actual) return;
    if (b.dataset.unirse === 'detalles') abrirDetalles(S.actual); else unirse(S.actual);
  });
  $('#mensajes').addEventListener('click', clickMensaje);
  $('#hilo').addEventListener('click', clickMensaje);
  for (const cont of [$('#mensajes'), $('#hilo')]) {
    cont.addEventListener('load', alCargarImagen, true);
    cont.addEventListener('scroll', alDesplazar, { capture: true, passive: true });
  }
}

// Como en Slack: solo los canales donde estoy y las conversaciones con mensajes,
// la más reciente arriba. Un canal público que estoy mirando sin ser miembro
// aparece mientras lo tengo abierto.
function pintarLateral() {
  const canales = S.canales.filter((c) => !c.es_dm && (soyMiembro(c) || S.actual?.id === c.id)).sort(porNombre);
  $('#listaCanales').innerHTML = canales.map((c) => {
    const n = soyMiembro(c) ? S.noLeidos[c.id] || 0 : 0;
    return `<li><button class="item${S.actual?.id === c.id ? ' activo' : ''}${n ? ' sin-leer' : ''}${soyMiembro(c) ? '' : ' de-visita'}" data-canal="${c.id}"><span class="hash">${c.es_privado ? ico('candado', 'chico') : '#'}</span><span class="nombre">${esc(c.nombre)}</span></button></li>`;
  }).join('');
  const dms = S.canales.filter(dmVisible).sort((a, b) => ms(S.ultimo[b.id]) - ms(S.ultimo[a.id]));
  $('#listaDMs').innerHTML = dms.map((c) => {
    const n = S.noLeidos[c.id] || 0; const u = personaDM(c); const sinEntrar = dmSinContraparte(c);
    return `<li class="fila-dm"><button class="item${S.actual?.id === c.id ? ' activo' : ''}${n ? ' sin-leer' : ''}" data-canal="${c.id}"${sinEntrar ? ' title="Todavía no entra a Charla"' : ''}><span class="av-dm">${avatar(u, true)}<span class="punto${!sinEntrar && S.enLinea.has(u.id) ? ' on' : ''}"></span></span><span class="nombre">${esc(u.nombre)}${u.id === S.yo.id ? ' <small>tú</small>' : ''}</span>${n ? `<span class="insignia">${n}</span>` : ''}</button><button class="cerrar-dm" data-cerrar-dm="${c.id}" title="Cerrar conversación" aria-label="Cerrar conversación con ${esc(u.nombre)}">${ico('cerrar', 'chico')}</button></li>`;
  }).join('');
  const pendHilos = S.hilos.filter((h) => h.sin_leer > 0).length;
  $('#btnHilos').hidden = S.version < 11;
  $('#btnHilos').className = `item fijo${pendHilos ? ' sin-leer' : ''}`;
  $('#btnHilos').innerHTML = `<span class="hash">${ico('hilo', 'chico')}</span><span class="nombre">Hilos</span>${pendHilos ? `<span class="insignia">${pendHilos}</span>` : ''}`;
  $('#btnAutomatizar').hidden = S.version < 11;
  $('#seccionApps').hidden = !S.bots.length && S.version < 11;
  $('#listaApps').innerHTML = S.bots.map((b) => `<li><button class="item${S.app?.nombre === b.nombre ? ' activo' : ''}" data-app="${esc(b.nombre)}"><span class="av-dm">${avatar({ nombre: b.nombre, bot: true }, true)}</span><span class="nombre">${esc(b.nombre)}</span></button></li>`).join('');
  AV.pintar(); // título de la ventana y número del ícono
}

function pintarYo() {
  $('#btnYo').innerHTML = `${avatar(S.yo)}<span class="punto on"></span>`;
}

// Menú flotante pegado a un botón. items: [{ id, ico, texto, accion }].
function menu(ancla, items, cab = '') {
  document.querySelector('.menu-flotante')?.remove();
  const el = document.createElement('div');
  el.className = 'menu-flotante';
  el.innerHTML = cab + items.map((it, i) => `<button data-i="${i}" data-m="${esc(it.id || '')}">${it.ico ? ico(it.ico) : ''}${esc(it.texto)}</button>`).join('');
  document.body.append(el);
  const r = ancla.getBoundingClientRect();
  el.style.left = `${Math.max(8, Math.min(r.left, innerWidth - el.offsetWidth - 8))}px`;
  el.style.top = r.top > innerHeight / 2 ? `${r.top - el.offsetHeight - 6}px` : `${r.bottom + 6}px`;
  el.addEventListener('click', (ev) => { const b = ev.target.closest('[data-i]'); if (!b) return; el.remove(); items[+b.dataset.i].accion(); });
  setTimeout(() => addEventListener('mousedown', function fuera(ev) { if (!el.contains(ev.target)) { el.remove(); removeEventListener('mousedown', fuera); } }), 0);
}

function menuYo(e) {
  e.stopPropagation();
  menu(e.currentTarget, [
    ...AV.opcionesMenu().map((o) => ({ id: o.id, ico: o.icono, texto: o.texto, accion: () => AV.alElegir(o.id) })),
    S.version >= 11 && { id: 'automatizar', ico: 'robot', texto: 'Aplicaciones y automatizaciones', accion: () => abrirAutomatizaciones() },
    conServidor && { id: 'importar', ico: 'importar', texto: 'Importar desde Slack', accion: abrirImportar },
    { id: 'salir', ico: 'salir', texto: `Cerrar sesión en ${CONFIG.nombreEspacio}`, accion: async () => { await AV.alSalir(); B.salir(); } },
  ].filter(Boolean), `<div class="menu-cab">${avatar(S.yo)}<div><b>${esc(S.yo.nombre)}</b><span><i class="punto on"></i> Activo · @${esc(S.yo.usuario)}</span></div></div>`);
}

function pintarCabecera() {
  const c = S.actual;
  const desc = c.es_dm ? (S.enLinea.has(otroDelDM(c)) ? 'En línea' : 'Desconectado') : c.descripcion;
  const miembros = c.es_dm ? [] : c.miembros.map(usuario).filter(Boolean);
  const titulo = c.es_dm
    ? `<span class="av-dm">${avatar(personaDM(c), true)}<span class="punto${S.enLinea.has(otroDelDM(c)) ? ' on' : ''}"></span></span>${esc(tituloCanal(c))}`
    : `<span class="hash-titulo">${c.es_privado ? ico('candado') : '#'}</span>${esc(c.nombre)}`;
  $('#cabecera').innerHTML = `
    <div class="cab-fila">
      <h2><button id="tituloCanal" title="${esc(c.es_dm ? desc : 'Ver detalles del canal')}">${titulo} ${ico('abajo', 'chico')}</button></h2>
      ${c.es_dm ? '' : `<button class="miembros" id="btnMiembros" title="Ver miembros">${miembros.slice(0, 3).map((u) => avatar(u, true)).join('')}<span>${miembros.length}</span></button>`}
    </div>
    <div class="pestanas">
      <button class="pestana activa">${ico('dm')}Mensajes</button>
      <button class="pestana" id="btnArchivos" title="Todos los archivos de esta conversación">${ico('clip')}Archivos</button>
      <button class="pestana" id="btnResumen" title="Resumen de las últimas 24 horas con Claude">${ico('chispa')}Resumen</button>
      ${desc && !c.es_dm ? `<span class="desc">${esc(desc)}</span>` : ''}
    </div>`;
}

// ---------- mensajes ----------
function htmlMensaje(m, previo, { enHilo = false, enApp = false } = {}) {
  const a = autor(m);
  const deHilo = !enHilo && m.parent_id ? (S.porId.get(m.parent_id) || null) : null;
  const compacto = !enApp && !(m.parent_id && !enHilo) && previo && !(previo.parent_id && !enHilo) && !previo.bot_nombre === !m.bot_nombre && previo.user_id === m.user_id && previo.bot_nombre === m.bot_nombre
    && new Date(m.created_at) - new Date(previo.created_at) < AGRUPAR_MS && dia(previo.created_at) === dia(m.created_at);
  const mio = m.user_id === S.yo.id;
  const mencionado = !mio && meMenciona(m.texto);
  const respuestas = enHilo || enApp ? [] : (S.mensajes.get(m.channel_id) || []).filter((x) => x.parent_id === m.id);

  const grupos = new Map();
  for (const r of m.reacciones) { if (!grupos.has(r.emoji)) grupos.set(r.emoji, []); grupos.get(r.emoji).push(r.user_id); }
  const reacciones = grupos.size ? `<div class="reacciones">${[...grupos].map(([e, ids]) => `<button class="reaccion${ids.includes(S.yo.id) ? ' mia' : ''}" data-accion="reaccion" data-emoji="${e}" title="${esc(ids.map((id) => usuario(id)?.nombre || '?').join(', '))}">${e}<b>${ids.length}</b></button>`).join('')}</div>` : '';

  const archivo = ADJ.htmlAdjuntos(m);
  const previas = S.editando === m.id ? '' : htmlPrevias(m);

  const cuerpo = S.editando === m.id
    ? `<div class="editor-msg"><textarea rows="2">${esc(m.texto)}</textarea><small>Enter para guardar · Esc para cancelar</small></div>`
    : `${m.texto ? `<div class="msg-texto${soloEmojis(m.texto) ? ' jumbo' : ''}">${formato(m.texto)}${m.editado ? ' <span class="editado">(editado)</span>' : ''}</div>` : ''}${archivo}${previas}`;

  const ultima = respuestas[respuestas.length - 1];
  const hilo = respuestas.length ? `<button class="respuestas" data-accion="hilo">${[...new Set(respuestas.map((r) => r.user_id))].slice(0, 5).map((id) => avatar(usuario(id) || { id, nombre: '?' }, true)).join('')}<b>${respuestas.length} ${respuestas.length === 1 ? 'respuesta' : 'respuestas'}</b><span class="ultima">Última respuesta ${hace(ultima.created_at)}</span><span class="ver-hilo">Ver hilo ${ico('derecha', 'chico')}</span></button>` : '';

  const rapidas = ['✅', '👀', '🙌'].map((e) => `<button class="icono" data-accion="reaccion" data-emoji="${e}" title="Reaccionar con ${e}">${e}</button>`).join('');
  const acciones = `<div class="msg-acciones">
      ${rapidas}
      <button class="icono" data-accion="emoji" title="Agregar reacción">${ico('emoji')}</button>
      ${enHilo || enApp ? '' : `<button class="icono" data-accion="hilo" title="Responder en el hilo">${ico('hilo')}</button>`}
      <button class="icono" data-accion="compartir" title="Compartir mensaje">${ico('compartir')}</button>
      <button class="icono" data-accion="mas" title="Más acciones">${ico('mas_v')}</button>
    </div>`;
  const cdonde = enApp ? canal(m.channel_id) : null;
  const donde = cdonde ? `<a class="donde-msg" data-accion="ir-msg" data-msg="${m.id}">en ${esc(tituloCanal(cdonde))}</a>` : '';

  return `<div class="msg${compacto ? ' compacto' : ''}${mencionado ? ' mencionado' : ''}" data-id="${m.id}">
    ${compacto ? `<div class="msg-hora-lado">${hora(m.created_at)}</div>` : `<button class="av-boton" data-accion="perfil" tabindex="-1">${avatar(a)}</button>`}
    <div class="msg-cuerpo">
      ${compacto ? '' : `<div class="msg-meta"><b data-accion="perfil">${esc(a.nombre)}</b>${a.bot ? '<span class="etiqueta-bot">APLICACIÓN</span>' : ''}${donde}<time title="${new Date(m.created_at).toLocaleString('es')}">${hora(m.created_at)}</time></div>`}
      ${m.parent_id && !enHilo && !enApp ? `<button class="de-hilo" data-accion="hilo-padre">${ico('hilo', 'chico')}respondió a un hilo${deHilo ? `: <span>${esc(textoCorto(deHilo).slice(0, 90))}</span>` : ''}</button>` : ''}
      ${cuerpo}${reacciones}${hilo}
    </div>
    ${S.editando === m.id ? '' : acciones}
  </div>`;
}

// ---------- vistas previas de los enlaces ----------
// Como en Slack: debajo del mensaje sale el mensaje citado (si el enlace es de Charla),
// el video (YouTube, Loom, Vimeo), la imagen, o el título y la descripción de la página.
let previasCaidas = 0;
let repintarPrevias = null;
function repintarPronto() { clearTimeout(repintarPrevias); repintarPrevias = setTimeout(repintar, 60); }
function pedirPrevia(u) {
  if (S.previas.has(u) || previasCaidas >= 2 || !B.vistaPrevia) return;
  S.previas.set(u, 'pidiendo');
  B.vistaPrevia(u).then((p) => { previasCaidas = 0; S.previas.set(u, p && (p.titulo || p.imagen) ? p : null); if (S.previas.get(u)) repintarPronto(); })
    .catch(() => { previasCaidas += 1; S.previas.delete(u); });
}
function pedirCitado(id) {
  S.sueltos.set(id, null);
  B.mensaje(id).then((m) => { if (m) { S.sueltos.set(id, { ...m, reacciones: m.reacciones || [] }); repintarPronto(); } }).catch(() => {});
}
function htmlCita(c) {
  const a = autor(c); const cn = canal(c.channel_id);
  const texto = c.texto.length > 420 ? `${c.texto.slice(0, 420)}…` : c.texto;
  return `<div class="previa cita" data-accion="ir-msg" data-msg="${c.id}">
    <div class="cita-cab">${avatar(a, true)}<b>${esc(a.nombre)}</b></div>
    ${texto ? `<div class="msg-texto">${formato(texto)}</div>` : ''}${archivosDe(c).length ? `<div class="cita-adj">${esc(textoCorto({ archivo: c.archivo }))}</div>` : ''}
    <div class="cita-pie">${cn ? `Publicado en ${esc(tituloCanal(cn))} · ` : ''}${esc(dia(c.created_at))} a las ${hora(c.created_at)} · <span>Ver mensaje</span></div>
  </div>`;
}
function htmlPrevia(u, m) {
  if (esCharla(u)) {
    const id = idDeMensaje(u); if (!id || id === m.id) return '';
    const c = buscarMsg(id);
    if (c === undefined) pedirCitado(id);
    return c ? htmlCita(c) : '';
  }
  const inc = incrustable(u);
  if (inc?.tipo === 'imagen') return `<div class="previa"><img class="previa-img" src="${esc(inc.src)}" alt="" loading="lazy" referrerpolicy="no-referrer"></div>`;
  let p = S.previas.get(u);
  if (p === undefined) pedirPrevia(u);
  if (!p || p === 'pidiendo') p = null;
  if (inc?.tipo === 'video') {
    return `<div class="previa video"><div class="previa-sitio">${esc(inc.sitio)}</div>${p?.titulo ? `<a class="previa-titulo" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(p.titulo)}</a>` : ''}
      <button class="previa-video" data-accion="ver-marco" data-marco="${esc(inc.marco)}" data-titulo="${esc(p?.titulo || inc.sitio)}" title="Reproducir aquí">${inc.miniatura ? `<img src="${esc(inc.miniatura)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}<span class="previa-play">${ico('play')}</span></button></div>`;
  }
  if (!p) return '';
  return `<div class="previa pagina"><div class="previa-datos"><div class="previa-sitio">${p.icono ? `<img src="${esc(p.icono)}" alt="" referrerpolicy="no-referrer">` : ''}${esc(p.sitio || new URL(u).hostname)}</div>
      <a class="previa-titulo" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(p.titulo || u)}</a>
      ${p.descripcion ? `<div class="previa-desc">${esc(p.descripcion)}</div>` : ''}</div>
    ${p.imagen ? `<img class="previa-img lado" src="${esc(p.imagen)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</div>`;
}
function htmlPrevias(m) {
  if (!m.texto || !/https?:\/\/|www\./i.test(m.texto)) return '';
  return enlacesDe(m.texto).slice(0, 3).map((u) => htmlPrevia(u, m)).join('');
}

// El chat queda "pegado" al final mientras la persona no suba a leer. Si una imagen
// termina de cargar y alarga la lista, se vuelve a bajar.
function fijarAlFinal(el, pegado) {
  el.dataset.pegado = pegado ? '1' : '';
  if (pegado) el.scrollTop = el.scrollHeight;
  el.dataset.alto = el.scrollHeight;
}
const vigia = new ResizeObserver((entradas) => {
  for (const e of entradas) { const el = e.target.closest('.mensajes'); if (el?.dataset.pegado) fijarAlFinal(el, true); }
});
// Pone la lista dentro de un envoltorio y lo vigila; deja de vigilar el anterior.
function ponerLista(el, html) {
  if (el._lista) vigia.unobserve(el._lista);
  const devolverVideos = ADJ.conservarVideos(el);
  el.innerHTML = `<div class="lista-msg">${html}</div>`;
  devolverVideos();
  el._lista = el.firstElementChild;
  if (!el._vigilado) { el._vigilado = true; vigia.observe(el); }
  vigia.observe(el._lista);
}
function alDesplazar(e) {
  const el = e.target.closest?.('.mensajes'); if (!el) return;
  if (el.dataset.pegado && String(el.scrollHeight) !== el.dataset.alto) return fijarAlFinal(el, true); // creció el contenido
  el.dataset.pegado = cercaDelFinal(el) ? '1' : ''; el.dataset.alto = el.scrollHeight;
}
function alCargarImagen(e) {
  const img = e.target; if (img.tagName !== 'IMG' || !img.dataset.ruta) return;
  if (img.naturalWidth) S.tamImagen.set(img.dataset.ruta, [img.naturalWidth, img.naturalHeight]);
  const el = img.closest('.mensajes');
  if (el?.dataset.pegado) fijarAlFinal(el, true);
}

function htmlLista(lista, opciones) {
  let html = ''; let previo = null;
  for (const m of lista) {
    if (!previo || dia(previo.created_at) !== dia(m.created_at)) { html += `<div class="dia"><span>${esc(dia(m.created_at))}</span></div>`; previo = null; }
    html += htmlMensaje(m, previo, opciones);
    previo = m;
  }
  return html;
}

const cercaDelFinal = (el) => el.scrollHeight - el.scrollTop - el.clientHeight < 120;

function pintarMensajes({ alFinal = false } = {}) {
  const el = $('#mensajes'); if (!el || !S.actual) return;
  const pegado = alFinal || cercaDelFinal(el);
  const arriba = el.scrollTop;
  const lista = (S.mensajes.get(S.actual.id) || []).filter((m) => !m.parent_id || m.en_canal);
  ponerLista(el, lista.length ? htmlLista(lista)
    : `<div class="inicio-canal"><h3>${S.actual.es_dm ? '' : '<span class="hash-titulo">#</span>'}${esc(tituloCanal(S.actual).replace(/^# /, ''))}</h3><p>${S.actual.es_dm ? 'Este es el comienzo de tu historial de mensajes directos.' : `Este es el comienzo del canal <b>#${esc(S.actual.nombre)}</b>. ${esc(S.actual.descripcion || '')}`}</p></div>`);
  resolverArchivos(el);
  if (!pegado) el.scrollTop = arriba;
  fijarAlFinal(el, pegado);
  activarEditor(el);
}

function pintarHilo({ alFinal = false } = {}) {
  const el = $('#hilo');
  const padre = S.hilo && S.porId.get(S.hilo);
  if (!padre) { el.hidden = true; S.hilo = null; return; }
  const yaAbierto = !el.hidden && el.dataset.padre === padre.id;
  if (!yaAbierto) {
    el.hidden = false; el.dataset.padre = padre.id;
    el.innerHTML = `<header class="cabecera cabecera-hilo"><div class="titulos"><h2>Hilo</h2><div class="desc">${esc(tituloCanal(canal(padre.channel_id)))}</div></div><button class="icono" data-accion="cerrar-hilo" title="Cerrar">${ico('cerrar')}</button></header>
      <div class="mensajes" id="mensajesHilo"></div><div class="escribiendo" id="escribiendoHilo"></div><div id="composerHilo"></div>`;
    montarComposer($('#composerHilo'), { canalId: padre.channel_id, parentId: padre.id, placeholder: 'Responder…' });
    alFinal = true;
    leerHilo(padre.id);
  }
  const cont = $('#mensajesHilo');
  const pegado = alFinal || cercaDelFinal(cont);
  const respuestas = (S.mensajes.get(padre.channel_id) || []).filter((m) => m.parent_id === padre.id);
  ponerLista(cont, htmlMensaje(padre, null, { enHilo: true })
    + `<div class="separador">${respuestas.length} ${respuestas.length === 1 ? 'respuesta' : 'respuestas'}</div>`
    + respuestas.map((m, i) => htmlMensaje(m, respuestas[i - 1] || null, { enHilo: true })).join(''));
  resolverArchivos(cont);
  fijarAlFinal(cont, pegado);
  activarEditor(cont);
}

function resolverArchivos(el) {
  ADJ.resolver(el);
  ADJ.pintarAudio();
}

function activarEditor(el) {
  const ta = el.querySelector('.editor-msg textarea');
  if (!ta) return;
  ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  ta.addEventListener('keydown', async (e) => {
    if (e.key === 'Escape') { S.editando = null; repintar(); }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const id = S.editando; const texto = ta.value.trim();
      S.editando = null;
      const m = S.porId.get(id);
      if (texto && m && texto !== m.texto) { Object.assign(m, { texto, editado: true }); B.editar(id, texto).catch((err) => aviso(err.message)); }
      repintar();
    }
  });
}

function repintar() { if (S.app) return pintarApp(); pintarMensajes(); if (S.hilo) pintarHilo(); }

async function clickMensaje(e) {
  if (ADJ.alClic(e)) return;
  const enl = e.target.closest('a.enlace-msg'); if (enl) { e.preventDefault(); return irAMensajePorId(enl.dataset.msg); }
  const ic = e.target.closest('[data-ir-canal]'); if (ic) { e.preventDefault(); return abrirCanal(ic.dataset.irCanal); }
  const per = e.target.closest('.msg-texto [data-persona]'); if (per) return tarjetaPersona(per, usuario(per.dataset.persona));
  if (e.target.closest('.previa a, .msg-texto a')) return; // un enlace dentro de una cita se abre, no navega
  const b = e.target.closest('[data-accion]'); if (!b) return;
  const accion = b.dataset.accion;
  if (accion === 'cerrar-hilo') { S.hilo = null; $('#hilo').hidden = true; return; }
  if (accion === 'ir-msg') return irAMensajePorId(b.dataset.msg);
  const id = b.closest('.msg')?.dataset.id; const m = buscarMsg(id); if (!m) return;
  if (accion === 'hilo' || accion === 'hilo-padre') { S.hilo = m.parent_id || m.id; pintarHilo({ alFinal: true }); $('#composerHilo textarea')?.focus(); }
  else if (accion === 'reaccion') alternarReaccion(m, b.dataset.emoji);
  else if (accion === 'emoji') selectorEmoji(b, (emoji) => alternarReaccion(m, emoji));
  else if (accion === 'perfil') tarjetaPersona(b, autor(m));
  else if (accion === 'compartir') abrirCompartir(m);
  else if (accion === 'mas') menuMensaje(b, m);
}

function borrarMensaje(m) {
  if (!confirm('¿Borrar este mensaje? No se puede deshacer.')) return;
  quitarMensaje(m.id); repintar();
  B.borrar(m.id).catch((err) => aviso(err.message));
}
async function copiar(texto, listo) {
  try { await navigator.clipboard.writeText(texto); aviso(listo); }
  catch { prompt('Copia desde aquí:', texto); }
}
// Menú "Más acciones" de un mensaje, como el de Slack.
function menuMensaje(ancla, m) {
  const mio = m.user_id === S.yo.id; const c = canal(m.channel_id);
  menu(ancla, [
    !m.parent_id && !S.app && { ico: 'hilo', texto: 'Responder en el hilo', accion: () => { S.hilo = m.id; pintarHilo({ alFinal: true }); $('#composerHilo textarea')?.focus(); } },
    { ico: 'compartir', texto: 'Compartir mensaje…', accion: () => abrirCompartir(m) },
    { ico: 'enlace', texto: 'Copiar enlace', accion: () => copiar(enlaceMensaje(m), 'Enlace copiado.') },
    m.texto && { ico: 'copiar', texto: 'Copiar texto', accion: () => copiar(m.texto, 'Texto copiado.') },
    c && soyMiembro(c) && !m.parent_id && !S.app && { ico: 'no_leido', texto: 'Marcar como no leído', accion: () => marcarNoLeido(m) },
    mio && { ico: 'editar', texto: 'Editar mensaje', accion: () => { S.editando = m.id; repintar(); } },
    mio && { ico: 'borrar', texto: 'Eliminar mensaje…', peligro: true, accion: () => borrarMensaje(m) },
  ].filter(Boolean));
}
// Deja el canal sin leer desde ese mensaje (queda en negrita hasta que vuelva a abrirlo).
function marcarNoLeido(m) {
  const lista = (S.mensajes.get(m.channel_id) || []).filter((x) => !x.parent_id && x.user_id !== S.yo.id && x.created_at >= m.created_at);
  S.noLeer = m.channel_id;
  S.noLeidos[m.channel_id] = Math.max(1, lista.length);
  B.marcarNoLeido(m.channel_id, m.created_at).then(() => AV.recargar?.()).catch((e) => aviso(e.message));
  pintarLateral();
  aviso('Marcado como no leído.');
}

// Tarjeta de una persona o de una aplicación, al tocar su nombre o su foto.
function tarjetaPersona(ancla, u) {
  if (!u) return;
  if (u.bot) {
    return menu(ancla, [{ ico: 'dm', texto: 'Abrir la aplicación', accion: () => abrirApp(u.nombre) }],
      `<div class="menu-cab">${avatar(u)}<div><b>${esc(u.nombre)} <span class="etiqueta-bot">APLICACIÓN</span></b><span>Publica mensajes automáticos</span></div></div>`);
  }
  const real = usuario(u.id);
  const items = real ? [
    { ico: 'dm', texto: real.id === S.yo.id ? 'Mis notas (mensaje a mí)' : `Enviar mensaje a ${real.nombre.split(' ')[0]}`, accion: async () => {
      let c = dmCon(real.id);
      try { if (!c) { c = await B.abrirDM(real.id); if (!canal(c.id)) S.canales.push(c); else c = canal(c.id); } } catch (e) { return aviso(e.message); }
      abrirCanal(c.id);
    } },
    real.email && { ico: 'copiar', texto: 'Copiar correo', accion: () => copiar(real.email, 'Correo copiado.') },
  ].filter(Boolean) : [];
  menu(ancla, items, `<div class="menu-cab">${avatar(u)}<div><b>${esc(u.nombre)}</b><span>${real ? `<i class="punto${S.enLinea.has(real.id) ? ' on' : ''}"></i> ${S.enLinea.has(real.id) ? 'En línea' : 'Desconectado'} · @${esc(real.usuario)}` : 'Todavía no entra a Charla'}</span></div></div>`);
}

function alternarReaccion(m, emoji) {
  const i = m.reacciones.findIndex((r) => r.user_id === S.yo.id && r.emoji === emoji);
  if (i >= 0) m.reacciones.splice(i, 1); else m.reacciones.push({ message_id: m.id, user_id: S.yo.id, emoji });
  repintar();
  B.reaccionar(m.id, emoji).catch((err) => aviso(err.message));
}

let catalogoEmojis = null;
function emojisFrecuentes() {
  let usados = []; try { usados = JSON.parse(localStorage.getItem('charla-emojis') || '[]'); } catch { /* sin almacenamiento */ }
  return [...new Set([...usados, ...EMOJIS])].slice(0, 16);
}
function anotarEmoji(e) {
  try { localStorage.setItem('charla-emojis', JSON.stringify([e, ...emojisFrecuentes().filter((x) => x !== e)].slice(0, 16))); } catch { /* sin almacenamiento */ }
}
// Selector como el de Slack: buscador, usados con frecuencia y todas las categorías.
async function selectorEmoji(ancla, elegir) {
  document.querySelector('.selector-emoji')?.remove();
  const el = document.createElement('div');
  el.className = 'selector-emoji';
  el.innerHTML = `<div class="emoji-cab"><input class="emoji-buscar" placeholder="Buscar emoji" aria-label="Buscar emoji"></div><div class="emoji-lista"><div class="emoji-grupo"><h5>Usados con frecuencia</h5><div class="emoji-fila">${emojisFrecuentes().map((e) => `<button>${e}</button>`).join('')}</div></div></div>`;
  document.body.append(el);
  const r = ancla.getBoundingClientRect();
  const arriba = r.top > el.offsetHeight + 16 || r.top > innerHeight / 2;
  el.style.top = `${Math.max(8, arriba ? r.top - el.offsetHeight - 6 : Math.min(r.bottom + 6, innerHeight - el.offsetHeight - 8))}px`;
  el.style.left = `${Math.max(8, Math.min(innerWidth - el.offsetWidth - 8, r.right - el.offsetWidth))}px`;
  const buscar = $('.emoji-buscar', el); const lista = $('.emoji-lista', el);
  const cerrar = () => { el.remove(); removeEventListener('mousedown', fuera); };
  function fuera(e) { if (!el.contains(e.target)) cerrar(); }
  setTimeout(() => addEventListener('mousedown', fuera), 0);
  el.addEventListener('click', (e) => { const b = e.target.closest('.emoji-fila button'); if (b) { anotarEmoji(b.textContent); elegir(b.textContent); cerrar(); } });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); cerrar(); ancla.focus?.(); }
    if (e.key === 'Enter') { const b = lista.querySelector('.emoji-fila button'); if (b && buscar.value.trim()) { e.preventDefault(); b.click(); } }
  });
  if (matchMedia('(hover: hover)').matches) buscar.focus();
  try { catalogoEmojis ||= await import('./emojis.js'); } catch { return; }
  if (!el.isConnected) return;
  const { EMOJIS: todos, CATEGORIAS } = catalogoEmojis;
  const fila = (items) => `<div class="emoji-fila">${items.map((x) => `<button title="${esc(x.n)}">${x.e}</button>`).join('')}</div>`;
  const pintar = () => {
    const q = sinTildes(buscar.value.trim());
    if (q) {
      const puntos = (x) => (sinTildes(x.n) === q ? 0 : sinTildes(x.n).startsWith(q) ? 1 : sinTildes(x.n).includes(q) ? 2 : 3);
      const hallados = todos.filter((x) => sinTildes(x.n).includes(q) || sinTildes(x.t).includes(q)).sort((a, b) => puntos(a) - puntos(b)).slice(0, 160);
      lista.innerHTML = hallados.length ? `<div class="emoji-grupo">${fila(hallados)}</div>` : '<div class="vacio">Ningún emoji con ese nombre.</div>';
      return;
    }
    lista.innerHTML = `<div class="emoji-grupo"><h5>Usados con frecuencia</h5><div class="emoji-fila">${emojisFrecuentes().map((e) => `<button>${e}</button>`).join('')}</div></div>`
      + CATEGORIAS.map((c, i) => `<div class="emoji-grupo"><h5>${esc(c)}</h5>${fila(todos.filter((x) => x.g === i))}</div>`).join('');
  };
  buscar.addEventListener('input', pintar);
  pintar();
}

// ---------- composer ----------
function montarComposer(cont, { canalId, parentId = null, placeholder }) {
  const clave = `${canalId}:${parentId || ''}`;
  cont.innerHTML = `<div class="composer">
    <div class="formato">
      <button class="icono" data-fmt="*" title="Negrita (⌘B)">${ico('negrita')}</button>
      <button class="icono" data-fmt="_" title="Cursiva (⌘I)">${ico('cursiva')}</button>
      <button class="icono" data-fmt="~" title="Tachado (⌘⇧X)">${ico('tachado')}</button>
      <span class="sep"></span>
      <button class="icono" data-fmt="enlace" title="Enlace (⌘⇧U)">${ico('enlace')}</button>
      <span class="sep"></span>
      <button class="icono" data-fmt="lista" title="Lista">${ico('lista')}</button>
      <button class="icono" data-fmt="cita" title="Cita">${ico('cita')}</button>
      <span class="sep"></span>
      <button class="icono" data-fmt="\`" title="Código">${ico('codigo')}</button>
    </div>
    <div class="adjuntos-prev" hidden></div>
    <textarea rows="1" placeholder="${esc(placeholder)}"></textarea>
    <div class="grabando" hidden>
      <button class="icono peligro" data-voz="cancelar" title="Descartar la grabación">${ico('borrar')}</button>
      <span class="punto-rojo"></span><span class="grab-tiempo">0:00</span><div class="grab-onda"></div>
      <button class="primario chico" data-voz="listo" title="Terminar de grabar">${ico('check')}Listo</button>
    </div>
    ${parentId && S.version >= 11 ? `<label class="tambien"><input type="checkbox" name="tambien"> Enviar también a ${esc(tituloCanal(canal(canalId)))}</label>` : ''}
    <div class="composer-barra">
      <label class="icono redondo" title="Adjuntar archivos"><input type="file" multiple hidden>${ico('mas')}</label>
      <button class="icono" data-ins="emoji" title="Emoji">${ico('emoji')}</button>
      <button class="icono" data-ins="@" title="Mencionar a alguien">${ico('arroba')}</button>
      <button class="icono" data-ins="voz" title="Grabar una nota de voz">${ico('micro')}</button>
      <span class="ayuda"></span>
      <span class="grupo-enviar"><button class="enviar" disabled title="Enviar ahora">${ico('enviar')}</button>${S.version >= 11 ? `<button class="enviar programar" disabled title="Programar para más tarde">${ico('abajo', 'chico')}</button>` : ''}</span>
    </div>
    <div class="subiendo" hidden><span></span></div>
    <div class="sugerencias" hidden></div>
  </div>`;
  const ta = $('textarea', cont); const btn = $('.enviar', cont); const input = $('input[type=file]', cont);
  const prev = $('.adjuntos-prev', cont); const sug = $('.sugerencias', cont); const barraGrab = $('.grabando', cont);
  const btnProg = $('.programar', cont); const tambien = $('[name=tambien]', cont);
  const pendientes = (S.pendientes[clave] ||= []); // [{ id, file, meta, url }]
  let ultimoAviso = 0; let opciones = []; let sel = 0; let grab = null; let enviando = false;

  const ajustar = () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight, 220)}px`; btn.disabled = enviando || Boolean(grab) || (!ta.value.trim() && !pendientes.length); if (btnProg) btnProg.disabled = btn.disabled || !ta.value.trim(); };
  ta.value = S.borradores[clave] || '';

  // ----- archivos por enviar -----
  function pintarPendientes() {
    prev.hidden = !pendientes.length;
    prev.innerHTML = pendientes.map((a) => {
      const f = { nombre: a.file.name, tipo: a.file.type, tamano: a.file.size, ruta: a.id, ...a.meta };
      const clase = claseDe(f);
      const quitar = `<button class="adj-quitar" data-quitar="${a.id}" title="Quitar">${ico('cerrar', 'chico')}</button>`;
      if (clase === 'imagen') return `<div class="adj-chip foto" title="${esc(f.nombre)}"><img src="${esc(a.url)}" alt="">${quitar}</div>`;
      if (clase === 'audio') return `<div class="adj-chip sonido" data-pend="${a.id}">${ADJ.htmlAudio(f, 0, `pend:${a.id}`)}${quitar}</div>`;
      return `<div class="adj-chip" title="${esc(f.nombre)}"><span class="ext">${esc((f.nombre.includes('.') ? f.nombre.split('.').pop() : 'arch').slice(0, 4))}</span><span class="datos"><b>${esc(f.nombre)}</b><small>${pesoLegible(f.tamano)}</small></span>${quitar}</div>`;
    }).join('');
    prev.querySelectorAll('[data-pend]').forEach((n) => { const a = pendientes.find((x) => x.id === n.dataset.pend); const el = $('.audio', n); el._archivo = { duracion: a.meta.duracion }; el._url = a.url; });
    ADJ.pintarAudio();
    ajustar();
  }
  function quitarPendiente(id) {
    const i = pendientes.findIndex((x) => x.id === id); if (i < 0) return;
    ADJ.detenerAudio(`pend:${id}`);
    URL.revokeObjectURL(pendientes[i].url); pendientes.splice(i, 1); pintarPendientes();
  }
  async function agregarArchivos(files, metaFija = null) {
    for (const file of files) {
      if (pendientes.length >= MAX_ADJUNTOS) { aviso(`Puedes enviar hasta ${MAX_ADJUNTOS} archivos por mensaje.`); break; }
      if (!file.size) { aviso(`${file.name} está vacío.`); continue; }
      if (file.size > LIMITE_MB * 1024 * 1024) { aviso(`${file.name} pesa ${pesoLegible(file.size)}: el máximo es ${LIMITE_MB} MB.`); continue; }
      const a = { id: crypto.randomUUID(), file, meta: metaFija || {}, url: URL.createObjectURL(file) };
      pendientes.push(a); pintarPendientes();
      if (!metaFija) Promise.all([medidasDe(file), duracionDe(file)]).then(([m, d]) => { Object.assign(a.meta, m, d); if (d.duracion) pintarPendientes(); });
    }
    ta.focus();
  }
  cont._agregar = agregarArchivos;
  input.addEventListener('change', () => { agregarArchivos([...input.files]); input.value = ''; });
  prev.addEventListener('click', (e) => {
    const q = e.target.closest('[data-quitar]'); if (q) return quitarPendiente(q.dataset.quitar);
    ADJ.alClic(e);
  });
  ta.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); return agregarArchivos(files); }
    // Pegar una dirección sobre un texto seleccionado lo convierte en enlace.
    const pegado = (e.clipboardData?.getData('text') || '').trim();
    const [i, f] = [ta.selectionStart, ta.selectionEnd];
    if (f > i && /^https?:\/\/\S+$/i.test(pegado) && !/^https?:\/\//i.test(ta.value.slice(i, f))) {
      e.preventDefault();
      const nuevo = `[${ta.value.slice(i, f)}](${pegado})`;
      ta.setRangeText(nuevo, i, f, 'end'); ta.dispatchEvent(new Event('input'));
    }
  });

  // ----- nota de voz -----
  const onda = $('.grab-onda', barraGrab); const reloj = $('.grab-tiempo', barraGrab);
  async function empezarVoz() {
    if (grab) return;
    if (!puedeGrabar()) return aviso(window.charlaEscritorio ? 'Para grabar notas de voz actualiza la app de Charla para Mac, o usa Charla en el navegador.' : 'Este navegador no permite grabar audio.');
    try {
      onda.innerHTML = ''; reloj.textContent = '0:00';
      grab = await grabarVoz({
        alTiempo: (s) => { reloj.textContent = duracionLegible(s); },
        alNivel: (n) => { onda.insertAdjacentHTML('beforeend', `<i style="height:${Math.round(12 + n * 88)}%"></i>`); while (onda.childElementCount > 90) onda.firstElementChild.remove(); },
      });
      barraGrab.hidden = false; cont.firstElementChild.classList.add('grabando-voz'); ajustar();
    } catch (e) { grab = null; aviso(e.message); }
  }
  async function terminarVoz(guardar) {
    const g = grab; if (!g) return;
    grab = null; barraGrab.hidden = true; cont.firstElementChild.classList.remove('grabando-voz');
    if (!guardar) { g.cancelar(); ajustar(); return; }
    const { file, meta } = await g.terminar();
    if (meta.duracion < 0.6 || !file.size) { aviso('La grabación quedó muy corta.'); ajustar(); return; }
    await agregarArchivos([file], meta);
  }
  cont._soltarVoz = () => terminarVoz(false);
  barraGrab.addEventListener('click', (e) => { const b = e.target.closest('[data-voz]'); if (b) terminarVoz(b.dataset.voz === 'listo'); });
  cont.querySelector('[data-ins="voz"]').addEventListener('click', empezarVoz);

  // ----- menciones -----
  function sugerir() {
    const antes = ta.value.slice(0, ta.selectionStart);
    const m = antes.match(/(^|\s)@([\p{L}0-9._-]*)$/u);
    if (!m) { sug.hidden = true; opciones = []; return; }
    const q = m[2].toLowerCase();
    opciones = [...S.usuarios.values()].filter((u) => u.usuario.toLowerCase().startsWith(q) || sinTildes(u.nombre).includes(sinTildes(q))).slice(0, 6)
      .map((u) => ({ handle: u.usuario, html: `${avatar(u, true)}<span>${esc(u.nombre)} <small>@${esc(u.usuario)}</small></span>` }));
    if ('canal'.startsWith(q)) opciones.push({ handle: 'canal', html: '<span>@canal <small>avisa a todo el canal</small></span>' });
    if (!opciones.length) { sug.hidden = true; return; }
    sel = Math.min(sel, opciones.length - 1);
    sug.innerHTML = opciones.map((o, i) => `<button data-i="${i}" class="${i === sel ? 'sel' : ''}">${o.html}</button>`).join('');
    sug.hidden = false;
  }
  function elegir(i) {
    const antes = ta.value.slice(0, ta.selectionStart).replace(/@([\p{L}0-9._-]*)$/u, `@${opciones[i].handle} `);
    ta.value = antes + ta.value.slice(ta.selectionStart);
    ta.setSelectionRange(antes.length, antes.length);
    sug.hidden = true; opciones = []; ajustar(); ta.focus();
  }
  sug.addEventListener('mousedown', (e) => { const b = e.target.closest('[data-i]'); if (b) { e.preventDefault(); elegir(+b.dataset.i); } });

  ta.addEventListener('input', () => {
    S.borradores[clave] = ta.value; ajustar(); sel = 0; sugerir();
    if (Date.now() - ultimoAviso > 3000 && ta.value.trim()) { ultimoAviso = Date.now(); B.escribiendo(canalId, parentId); }
  });
  ta.addEventListener('keydown', (e) => {
    if (!sug.hidden && opciones.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : opciones.length - 1)) % opciones.length; sugerir(); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); elegir(sel); return; }
      if (e.key === 'Escape') { sug.hidden = true; return; }
    }
    const mod = e.metaKey || e.ctrlKey; const k = e.key.toLowerCase();
    if (mod && !e.shiftKey && k === 'b') { e.preventDefault(); return envolver('*'); }
    if (mod && !e.shiftKey && k === 'i') { e.preventDefault(); return envolver('_'); }
    if (mod && e.shiftKey && k === 'x') { e.preventDefault(); return envolver('~'); }
    if (mod && e.shiftKey && k === 'u') { e.preventDefault(); return pedirEnlace(); }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); enviar(); }
    if (e.key === 'ArrowUp' && !ta.value) {
      const mio = [...(S.mensajes.get(canalId) || [])].reverse().find((m) => m.user_id === S.yo.id && (m.parent_id || null) === parentId);
      if (mio) { e.preventDefault(); S.editando = mio.id; repintar(); }
    }
  });
  btn.addEventListener('click', enviar);

  // ----- barra de formato: envuelve la selección con la marca (o la inserta vacía) -----
  function envolver(antes, despues = antes) {
    const [i, f] = [ta.selectionStart, ta.selectionEnd];
    const sel = ta.value.slice(i, f);
    ta.value = ta.value.slice(0, i) + antes + sel + despues + ta.value.slice(f);
    ta.setSelectionRange(i + antes.length, i + antes.length + sel.length);
    ta.focus(); ta.dispatchEvent(new Event('input'));
  }
  // Pone una marca al comienzo de cada línea seleccionada (listas y citas).
  function prefijar(marca) {
    const i = ta.value.lastIndexOf('\n', ta.selectionStart - 1) + 1; const f = ta.selectionEnd;
    const bloque = ta.value.slice(i, f).split('\n').map((l) => (l.startsWith(marca) ? l : marca + l)).join('\n');
    ta.setRangeText(bloque, i, f, 'end'); ta.focus(); ta.dispatchEvent(new Event('input'));
  }
  function pedirEnlace() {
    const [i, f] = [ta.selectionStart, ta.selectionEnd];
    const el = modal(`<div class="modal-cab"><h3>Agregar enlace</h3><button class="icono" type="button" data-cerrar>${ico('cerrar')}</button></div>
      <form class="modal-cuerpo"><label>Texto</label><input class="campo" name="texto" value="${esc(ta.value.slice(i, f))}" placeholder="Lo que se va a leer">
      <label>Enlace</label><input class="campo" name="url" placeholder="https://" required>
      <div class="modal-pie"><button type="button" class="secundario" data-cerrar>Cancelar</button><button class="primario">Guardar</button></div></form>`);
    const form = $('form', el);
    el.querySelectorAll('[data-cerrar]').forEach((b) => b.addEventListener('click', () => { cerrarModal(); ta.focus(); }));
    (form.texto.value ? form.url : form.texto).focus();
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      let url = form.url.value.trim(); if (!url) return;
      if (!/^(https?:\/\/|mailto:)/i.test(url)) url = `https://${url}`;
      const texto = form.texto.value.trim();
      cerrarModal();
      ta.setRangeText(texto && texto !== url ? `[${texto}](${url})` : url, i, f, 'end'); ta.focus(); ta.dispatchEvent(new Event('input'));
    });
  }
  cont.querySelector('.formato').addEventListener('mousedown', (e) => e.preventDefault());
  cont.querySelector('.formato').addEventListener('click', (e) => {
    const b = e.target.closest('[data-fmt]'); if (!b) return;
    const f = b.dataset.fmt;
    if (f === 'enlace') pedirEnlace();
    else if (f === 'lista') prefijar('• ');
    else if (f === 'cita') prefijar('> ');
    else envolver(f);
  });
  cont.querySelector('[data-ins="@"]').addEventListener('click', () => {
    const i = ta.selectionStart; const pre = i > 0 && !/\s$/.test(ta.value.slice(0, i)) ? ' @' : '@';
    ta.value = ta.value.slice(0, i) + pre + ta.value.slice(i);
    ta.setSelectionRange(i + pre.length, i + pre.length); ta.focus(); ta.dispatchEvent(new Event('input'));
  });
  cont.querySelector('[data-ins="emoji"]').addEventListener('click', (e) => selectorEmoji(e.currentTarget, (emoji) => {
    const i = ta.selectionStart;
    ta.value = ta.value.slice(0, i) + emoji + ta.value.slice(i);
    ta.setSelectionRange(i + emoji.length, i + emoji.length); ta.focus(); ta.dispatchEvent(new Event('input'));
  }));

  async function enviar() {
    const texto = ta.value.trim();
    if ((!texto && !pendientes.length) || enviando || grab) return;
    enviando = true; ajustar();
    const barra = $('.subiendo', cont); const avance = $('span', barra);
    const archivos = pendientes.map(({ file, meta }) => ({ file, meta }));
    if (archivos.length) { barra.hidden = false; avance.style.width = '2%'; cont.firstElementChild.classList.add('subiendo-archivos'); }
    try {
      const m = await B.enviar(canalId, texto, { parentId, archivos, enCanal: Boolean(tambien?.checked), alAvance: (p) => { avance.style.width = `${Math.max(2, Math.round(p * 100))}%`; } });
      pendientes.forEach((a) => { ADJ.detenerAudio(`pend:${a.id}`); URL.revokeObjectURL(a.url); });
      pendientes.length = 0; pintarPendientes();
      ta.value = ''; S.borradores[clave] = ''; if (tambien) tambien.checked = false;
      guardarMensaje(m);
      if (parentId) { pintarHilo({ alFinal: true }); pintarMensajes(); } else pintarMensajes({ alFinal: true });
    } catch (err) { aviso(err.message); }
    enviando = false; barra.hidden = true; cont.firstElementChild.classList.remove('subiendo-archivos');
    ajustar(); ta.focus();
  }
  // ----- programar para más tarde -----
  btnProg?.addEventListener('click', () => {
    const texto = ta.value.trim(); if (!texto) return;
    if (pendientes.length) return aviso('Los mensajes programados van solo con texto: envía los archivos ahora o quítalos.');
    const hecho = async (cuando, repetir = null) => {
      try {
        await B.programar(canalId, texto, cuando, { repetir, parentId });
        ta.value = ''; S.borradores[clave] = ''; ajustar();
        aviso(`Programado para ${cuandoLegible(cuando)}. Lo ves en Automatizaciones → Programados.`);
      } catch (e) { aviso(e.message); }
    };
    const manana = new Date(); manana.setDate(manana.getDate() + 1); manana.setHours(9, 0, 0, 0);
    const lunes = new Date(); lunes.setDate(lunes.getDate() + ((8 - lunes.getDay()) % 7 || 7)); lunes.setHours(9, 0, 0, 0);
    menu(btnProg, [
      { ico: 'reloj', texto: `Mañana a las 9:00`, accion: () => hecho(manana) },
      { ico: 'reloj', texto: `El lunes a las 9:00`, accion: () => hecho(lunes) },
      { ico: 'editar', texto: 'Elegir fecha, hora y repetición…', accion: () => pedirCuando(hecho) },
    ], '<div class="menu-titulo">Programar mensaje</div>');
  });
  pintarPendientes();
  return ta;
}

const REPETIR = { '': 'No repetir', diario: 'Todos los días', laborables: 'De lunes a viernes', semanal: 'Cada semana', mensual: 'Cada mes' };
const cuandoLegible = (d) => new Date(d).toLocaleString('es', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
function pedirCuando(hecho) {
  const en1h = new Date(Date.now() + 3600e3); en1h.setMinutes(0, 0, 0);
  const local = new Date(en1h.getTime() - en1h.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const el = modal(`<div class="modal-cab"><h3>Programar mensaje</h3><button class="icono" type="button" data-cerrar>${ico('cerrar')}</button></div>
    <form class="modal-cuerpo"><label>¿Cuándo?</label><input class="campo" type="datetime-local" name="cuando" value="${local}" required>
    <label>Repetir</label><select class="campo" name="repetir">${Object.entries(REPETIR).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
    <p class="error" hidden></p><div class="modal-pie"><button type="button" class="secundario" data-cerrar>Cancelar</button><button class="primario">Programar</button></div></form>`);
  const form = $('form', el);
  el.querySelectorAll('[data-cerrar]').forEach((b) => b.addEventListener('click', cerrarModal));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const cuando = new Date(form.cuando.value);
    if (!(cuando > new Date())) { const err = $('.error', form); err.hidden = false; err.textContent = 'Elige una fecha y hora que todavía no pasó.'; return; }
    cerrarModal(); hecho(cuando, form.repetir.value || null);
  });
}

// Soltar archivos en cualquier parte del chat (o del hilo) los adjunta, como en Slack.
function activarSoltar(zona, destino, titulo) {
  let dentro = 0;
  const conArchivos = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  const capa = () => zona.querySelector(':scope > .soltar');
  const quitar = () => { dentro = 0; capa()?.remove(); };
  zona.addEventListener('dragenter', (e) => {
    if (!conArchivos(e) || !destino()?._agregar) return;
    e.preventDefault(); dentro += 1;
    if (!capa()) zona.insertAdjacentHTML('beforeend', `<div class="soltar"><div>${ico('importar')}<b>Suelta para subir a ${esc(titulo())}</b><small>Hasta ${MAX_ADJUNTOS} archivos de ${LIMITE_MB} MB cada uno</small></div></div>`);
  });
  zona.addEventListener('dragover', (e) => { if (conArchivos(e)) e.preventDefault(); });
  zona.addEventListener('dragleave', () => { dentro -= 1; if (dentro <= 0) quitar(); });
  zona.addEventListener('drop', (e) => {
    if (!conArchivos(e)) return;
    e.preventDefault(); quitar();
    const d = destino(); if (d?._agregar) d._agregar([...e.dataTransfer.files]);
  });
}

// ---------- navegación ----------
async function abrirCanal(id) {
  const c = canal(id); if (!c) return;
  $('#composerPrincipal')?._soltarVoz?.();
  S.app = null; if (S.noLeer) S.noLeer = null;
  if (S.actual?.id !== id) { S.editando = null; if (S.hilo && S.porId.get(S.hilo)?.channel_id !== id) { S.hilo = null; $('#hilo').hidden = true; } }
  S.actual = c;
  try { localStorage.setItem('charla-ultimo-canal', id); } catch { /* sin almacenamiento */ }
  $('#shell').classList.remove('menu-abierto');
  pintarCabecera();
  $('#mensajes').innerHTML = '<div class="vacio"><div class="giro" style="margin:auto"></div></div>';
  await cargarCanal(id);
  if (S.actual?.id !== id) return;
  S.noLeidos[id] = 0;
  AV.alLeer(id);
  pintarLateral();
  const caja = pintarPie();
  pintarMensajes({ alFinal: true });
  pintarEscribiendo();
  caja?.focus();
}

// Abajo va el cuadro para escribir; en un canal público donde no estoy, la invitación a unirme.
// Devuelve el cuadro de texto (o nada si no se puede escribir).
function pintarPie() {
  const c = S.actual; if (!c) return null;
  if (c.es_dm || soyMiembro(c)) {
    B.marcarLeido(c.id).catch(() => {});
    return montarComposer($('#composerPrincipal'), { canalId: c.id, placeholder: `Mensaje a ${tituloCanal(c)}` });
  }
  $('#composerPrincipal').innerHTML = `<div class="barra-unirse"><p>Estás mirando <b># ${esc(c.nombre)}</b></p><div><button class="secundario" data-unirse="detalles">Detalles</button><button class="primario" data-unirse="si">Unirme al canal</button></div></div>`;
  return null;
}

// ---------- canales: unirse, salir, cerrar conversaciones ----------
async function unirse(c) {
  try { await B.unirse(c.id); } catch (e) { return aviso(e.message); }
  if (!soyMiembro(c)) c.miembros.push(S.yo.id);
  S.noLeidos[c.id] = 0;
  pintarLateral();
  if (S.actual?.id === c.id) { pintarCabecera(); pintarPie()?.focus(); }
}
function quitarCanal(id) {
  S.canales = S.canales.filter((x) => x.id !== id);
  delete S.noLeidos[id];
  if (S.actual?.id === id) { S.actual = null; const d = canalDeInicio(); if (d) abrirCanal(d.id); }
}
async function salirDeCanal(c) {
  if (c.es_privado && !confirm(`Si sales de ${c.nombre}, que es privado, alguien tendrá que volver a agregarte. ¿Salir?`)) return false;
  try { await B.sacarDelCanal(c.id, S.yo.id); } catch (e) { aviso(e.message); return false; }
  c.miembros = c.miembros.filter((id) => id !== S.yo.id);
  delete S.noLeidos[c.id];
  if (c.es_privado) quitarCanal(c.id);
  else if (S.actual?.id === c.id) { const d = canalDeInicio(); if (d && d.id !== c.id) abrirCanal(d.id); else { pintarCabecera(); pintarPie()?.focus(); } }
  pintarLateral();
  return true;
}
// Cerrar un DM lo saca de la lista hasta que llegue un mensaje nuevo.
function cerrarDM(c) {
  if (!c) return;
  S.cerrado[c.id] = S.ultimo[c.id] || new Date().toISOString();
  S.noLeidos[c.id] = 0;
  B.cerrarDM(c.id, S.cerrado[c.id]).catch((e) => aviso(e.message));
  if (S.actual?.id === c.id) { S.actual = null; const d = canalDeInicio(); if (d) abrirCanal(d.id); }
  pintarLateral();
}

async function irAMensaje(m) {
  await abrirCanal(m.channel_id);
  if (m.parent_id) { S.hilo = m.parent_id; pintarHilo({ alFinal: true }); }
  const el = document.querySelector(`.msg[data-id="${m.id}"]`);
  if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('destello'); }
}

async function irAMensajePorId(id) {
  let m = S.porId.get(id);
  if (!m) { try { m = await B.mensaje(id); } catch { m = null; } }
  if (!m || !canal(m.channel_id)) return aviso('Ese mensaje ya no existe o está en una conversación que no ves.');
  cerrarModal();
  await abrirCanal(m.channel_id);
  if (!S.porId.has(m.id)) return aviso('Ese mensaje es antiguo: no está entre los últimos de esta conversación.');
  if (m.parent_id) { S.hilo = m.parent_id; pintarHilo({ alFinal: true }); }
  const el = [...document.querySelectorAll(`.msg[data-id="${m.id}"]`)].pop();
  if (el) { el.closest('.mensajes').dataset.pegado = ''; el.scrollIntoView({ block: 'center' }); el.classList.add('destello'); }
}

// ---------- hilos ----------
let hilosPendiente = null;
async function traerHilos() {
  if (S.version < 11) return;
  try { S.hilos = await B.hilos(); } catch { return; }
  if ($('#btnHilos')) pintarLateral();
}
function traerHilosPronto() { clearTimeout(hilosPendiente); hilosPendiente = setTimeout(traerHilos, 1500); }
function leerHilo(padreId) {
  if (S.version < 11) return;
  const h = S.hilos.find((x) => x.id === padreId);
  if (h?.sin_leer) { h.sin_leer = 0; pintarLateral(); }
  B.leerHilo(padreId).catch(() => {});
}
// Los hilos donde participo, el más reciente arriba (la vista "Hilos" de Slack).
async function abrirHilos() {
  const el = modal(`<div class="modal-cab"><h3>${ico('hilo')} Hilos</h3><button class="icono" data-cerrar>${ico('cerrar')}</button></div><div class="resultados lista-hilos"><div class="vacio"><div class="giro" style="margin:auto"></div></div></div>`);
  $('.modal', el).classList.add('ancho');
  $('[data-cerrar]', el).addEventListener('click', cerrarModal);
  await traerHilos();
  const res = $('.lista-hilos', el); if (!res.isConnected) return;
  res.innerHTML = S.hilos.length ? S.hilos.map((h, i) => {
    const c = canal(h.channel_id); const a = autor(h); const u = usuario(h.ultima_user);
    return `<button class="fila-hilo${h.sin_leer ? ' sin-leer' : ''}" data-i="${i}">${avatar(a)}<span class="datos"><small>${esc(c ? tituloCanal(c) : '')} · ${h.respuestas} ${h.respuestas === 1 ? 'respuesta' : 'respuestas'} · ${esc(hace(h.ultima))}</small>
      <b>${esc(a.nombre)}: <span>${esc((textoCorto(h) || '').slice(0, 140))}</span></b><span class="ultima">${esc(u?.nombre || 'Alguien')}: ${esc((h.ultima_texto || '📎 Archivo').slice(0, 140))}</span></span>${h.sin_leer ? `<span class="insignia">${h.sin_leer}</span>` : ''}</button>`;
  }).join('') : '<div class="vacio">Aquí aparecen los hilos donde escribiste o donde te respondieron.</div>';
  res.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-i]'); if (!b) return;
    const h = S.hilos[+b.dataset.i]; cerrarModal();
    await abrirCanal(h.channel_id);
    if (!S.porId.has(h.id)) return aviso('Ese hilo es antiguo: no está entre los últimos mensajes de la conversación.');
    S.hilo = h.id; pintarHilo({ alFinal: true });
  });
}

// ---------- aplicaciones y automatizaciones ----------
// Tres cosas, como en Slack: aplicaciones que publican en Charla desde afuera (webhooks
// entrantes), avisos hacia otra herramienta cuando alguien escribe en un canal, y los
// mensajes programados.
async function abrirAutomatizaciones(pestana = 'apps') {
  const el = modal(`<div class="modal-cab"><h3>${ico('robot')} Aplicaciones y automatizaciones</h3><button class="icono" data-cerrar>${ico('cerrar')}</button></div>
    <div class="pestanas pest-modal"><button class="pestana" data-p="apps">Aplicaciones</button><button class="pestana" data-p="salida">Avisar a otra herramienta</button><button class="pestana" data-p="programados">Programados</button></div>
    <div class="modal-cuerpo auto-cuerpo"></div>`);
  $('.modal', el).classList.add('ancho');
  const cuerpo = $('.auto-cuerpo', el);
  const misCanales = () => S.canales.filter((c) => !c.es_dm && soyMiembro(c)).sort(porNombre);
  const opcionesCanal = (conMio) => `${conMio ? '<option value="yo">Solo para mí (mis notas)</option>' : ''}${misCanales().map((c) => `<option value="${c.id}"${S.actual?.id === c.id ? ' selected' : ''}>${esc(tituloCanal(c))}</option>`).join('')}`;
  const nombreCanal = (id) => { const c = canal(id); return c ? esc(tituloCanal(c)) : 'una conversación'; };
  const quien = (id) => esc(usuario(id)?.nombre || 'Alguien');
  const fecha = (d) => (d ? esc(hace(d)) : 'nunca');
  async function canalElegido(v) {
    if (v !== 'yo') return v;
    let c = dmCon(S.yo.id);
    if (!c) { c = await B.abrirDM(S.yo.id); if (!canal(c.id)) S.canales.push(c); }
    return c.id;
  }
  const tarjetaClave = (token) => `<div class="clave-app"><label>Dirección para pegar en la otra herramienta (donde pide un "webhook de Slack")</label>
      <div class="fila-copiar"><input class="campo" readonly value="${esc(B.urlWebhook(token))}"><button class="secundario" data-copiar="${esc(B.urlWebhook(token))}">Copiar</button></div>
      <small>Envía un POST con <code>{"text": "tu mensaje"}</code>. Quien tenga esta dirección puede publicar: no la compartas fuera del equipo.</small></div>`;

  async function pintar() {
    el.querySelectorAll('.pest-modal .pestana').forEach((b) => b.classList.toggle('activa', b.dataset.p === pestana));
    cuerpo.innerHTML = '<div class="vacio"><div class="giro" style="margin:auto"></div></div>';
    try {
      if (pestana === 'apps') {
        const lista = await B.webhooks();
        cuerpo.innerHTML = `<p class="nota-import">Una aplicación publica mensajes en Charla desde otra herramienta: Zapier, GoHighLevel, el Conector, un script. Funciona igual que los webhooks entrantes de Slack.</p>
          <ul class="lista-auto">${lista.map((w) => `<li><span class="av-dm">${avatar({ nombre: w.nombre, bot: true }, true)}</span><span class="datos"><b>${esc(w.nombre)}</b><small>Publica en ${nombreCanal(w.channel_id)}${w.descripcion ? ` · ${esc(w.descripcion)}` : ''} · ${w.creado_por ? `la conectó ${quien(w.creado_por)}` : 'conectada por el administrador'} · último uso: ${fecha(w.ultimo_uso)}</small></span>
            ${w.token ? `<button class="enlace" data-ver="${esc(w.token)}">Ver dirección</button><button class="enlace peligro" data-borrar-app="${w.id}" data-nombre="${esc(w.nombre)}">Desconectar</button>` : ''}</li>`).join('') || '<li class="vacio">Todavía no hay aplicaciones en tus conversaciones.</li>'}</ul>
          <div class="caja-clave"></div>
          <form class="form-auto" data-f="app"><h4>Conectar una aplicación</h4>
            <div class="dos"><div><label>Nombre (así firma sus mensajes)</label><input class="campo" name="nombre" maxlength="40" placeholder="ej. Reporte de ventas" required></div>
            <div><label>¿Dónde publica?</label><select class="campo" name="canal">${opcionesCanal(true)}</select></div></div>
            <label>Descripción <span class="opcional">(opcional)</span></label><input class="campo" name="desc" maxlength="200" placeholder="Qué avisa y de dónde viene">
            <p class="error" hidden></p><div class="fila-fin"><button class="primario">Conectar</button></div></form>`;
      } else if (pestana === 'salida') {
        const lista = await B.automatizaciones();
        cuerpo.innerHTML = `<p class="nota-import">Cada vez que alguien escribe en el canal, Charla le manda el mensaje a la dirección que indiques (un Zap, un flujo del Conector, GoHighLevel). Sirve para crear tareas, guardar en una hoja o disparar cualquier flujo.</p>
          <ul class="lista-auto">${lista.map((a) => `<li><span class="hash cuadro">${ico('compartir', 'chico')}</span><span class="datos"><b>${esc(a.nombre)}</b><small>Cuando se escribe en ${nombreCanal(a.channel_id)}${a.palabra ? ` algo que diga «${esc(a.palabra)}»` : ''} → ${esc(a.url.replace(/^https:\/\//, '').slice(0, 46))}… · la creó ${quien(a.creado_por)}</small></span>
            ${a.creado_por === S.yo.id ? `<button class="enlace peligro" data-borrar-auto="${a.id}" data-nombre="${esc(a.nombre)}">Quitar</button>` : ''}</li>`).join('') || '<li class="vacio">Todavía no hay automatizaciones en tus canales.</li>'}</ul>
          <form class="form-auto" data-f="salida"><h4>Nueva automatización</h4>
            <div class="dos"><div><label>Nombre</label><input class="campo" name="nombre" maxlength="60" placeholder="ej. Pedidos a la hoja" required></div>
            <div><label>Cuando se escribe en</label><select class="campo" name="canal">${opcionesCanal(false)}</select></div></div>
            <label>Enviar a esta dirección</label><input class="campo" name="url" type="url" placeholder="https://hooks.zapier.com/…" required>
            <label>Solo si el mensaje dice <span class="opcional">(opcional; vacío = todos los mensajes)</span></label><input class="campo" name="palabra" maxlength="80" placeholder="ej. pedido">
            <p class="error" hidden></p><div class="fila-fin"><button class="primario">Crear</button></div></form>`;
      } else {
        const lista = await B.programados();
        cuerpo.innerHTML = `<p class="nota-import">Mensajes tuyos que se van a publicar solos. Para programar uno, escríbelo y toca la flecha que está al lado del botón de enviar.</p>
          <ul class="lista-auto">${lista.map((p) => `<li><span class="hash cuadro">${ico('reloj', 'chico')}</span><span class="datos"><b>${esc(p.texto.slice(0, 120))}</b><small>${esc(cuandoLegible(p.enviar_en))} · en ${nombreCanal(p.channel_id)}${p.parent_id ? ' (en un hilo)' : ''}${p.repetir ? ` · ${esc(REPETIR[p.repetir].toLowerCase())}` : ''}</small></span>
            <button class="enlace peligro" data-borrar-prog="${p.id}">Cancelar</button></li>`).join('') || '<li class="vacio">No tienes mensajes programados.</li>'}</ul>`;
      }
    } catch (e) { cuerpo.innerHTML = `<p class="error">${esc(e.message)}</p>`; }
  }
  pintar();
  el.addEventListener('click', async (e) => {
    if (e.target.closest('[data-cerrar]')) return cerrarModal();
    const p = e.target.closest('[data-p]'); if (p) { pestana = p.dataset.p; return pintar(); }
    const cp = e.target.closest('[data-copiar]'); if (cp) return copiar(cp.dataset.copiar, 'Dirección copiada.');
    const ver = e.target.closest('[data-ver]'); if (ver) { $('.caja-clave', cuerpo).innerHTML = tarjetaClave(ver.dataset.ver); return; }
    const ba = e.target.closest('[data-borrar-app]'); const bs = e.target.closest('[data-borrar-auto]'); const bp = e.target.closest('[data-borrar-prog]');
    try {
      if (ba) { if (!confirm(`¿Desconectar ${ba.dataset.nombre}? Su dirección deja de funcionar; los mensajes que ya publicó quedan.`)) return; await B.borrarWebhook(ba.dataset.borrarApp); }
      else if (bs) { if (!confirm(`¿Quitar la automatización ${bs.dataset.nombre}?`)) return; await B.borrarAutomatizacion(bs.dataset.borrarAuto); }
      else if (bp) await B.borrarProgramado(bp.dataset.borrarProg);
      else return;
      pintar();
    } catch (err) { aviso(err.message); }
  });
  el.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target; const err = $('.error', f); err.hidden = true;
    try {
      if (f.dataset.f === 'app') {
        const token = await B.crearWebhook(await canalElegido(f.canal.value), f.nombre.value.trim(), f.desc.value.trim());
        await pintar(); $('.caja-clave', cuerpo).innerHTML = tarjetaClave(token);
      } else {
        const url = f.url.value.trim();
        if (!/^https:\/\/\S+$/.test(url)) throw new Error('La dirección tiene que empezar con https://');
        await B.crearAutomatizacion(f.canal.value, f.nombre.value.trim(), url, f.palabra.value.trim());
        pintar();
      }
    } catch (ex) { err.hidden = false; err.textContent = ex.message; }
  });
}

// ---------- aplicaciones (bots) ----------
// Una aplicación publica mensajes automáticos (alertas, reportes, recordatorios). Al abrirla
// se ve todo lo que publicó donde yo puedo leer, como el chat de una app en Slack.
async function traerBots() {
  try { S.bots = (await B.bots()).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')); } catch { S.bots = []; }
  if ($('#listaApps')) pintarLateral();
}
async function abrirApp(nombre) {
  const app = { ...(S.bots.find((x) => x.nombre === nombre) || { nombre, canales: [] }), lista: null, pestana: 'mensajes' };
  $('#composerPrincipal')?._soltarVoz?.();
  S.app = app; S.actual = null; S.hilo = null; S.editando = null; $('#hilo').hidden = true;
  $('#shell').classList.remove('menu-abierto');
  pintarLateral(); pintarApp();
  try { app.lista = await B.mensajesDeBot(nombre); } catch (e) { app.lista = []; aviso(e.message); }
  app.lista.forEach((m) => { if (!S.porId.has(m.id)) S.sueltos.set(m.id, { ...m, reacciones: m.reacciones || [] }); });
  app.lista = app.lista.map((m) => buscarMsg(m.id));
  app.canales = [...new Set([...app.canales, ...app.lista.map((m) => m.channel_id)])];
  if (S.app === app) pintarApp({ alFinal: true });
}
function pintarApp({ alFinal = false } = {}) {
  const app = S.app; if (!app) return;
  const bot = { nombre: app.nombre, bot: true };
  $('#cabecera').innerHTML = `<div class="cab-fila"><h2><span class="titulo-app"><span class="av-dm">${avatar(bot, true)}</span>${esc(app.nombre)} <span class="etiqueta-bot">APLICACIÓN</span></span></h2></div>
    <div class="pestanas"><button class="pestana${app.pestana === 'mensajes' ? ' activa' : ''}" data-app-pestana="mensajes">${ico('dm')}Mensajes</button><button class="pestana${app.pestana === 'acerca' ? ' activa' : ''}" data-app-pestana="acerca">${ico('info')}Acerca de</button></div>`;
  const el = $('#mensajes');
  const canales = app.canales.map(canal).filter(Boolean);
  const donde = canales.map((c) => `<a class="mencion canal" data-ir-canal="${c.id}">${esc(tituloCanal(c))}</a>`).join(', ');
  $('#escribiendoPrincipal').textContent = '';
  $('#composerPrincipal').innerHTML = `<div class="barra-unirse nota-app"><p>No se pueden enviar mensajes a esta aplicación.${donde ? ` Lo que publica llega a ${donde}.` : ''}</p></div>`;
  $('#composerPrincipal').querySelectorAll('[data-ir-canal]').forEach((a) => a.addEventListener('click', () => abrirCanal(a.dataset.irCanal)));
  if (app.pestana === 'acerca') {
    ponerLista(el, `<div class="inicio-canal acerca-app">${avatar(bot)}<h3>${esc(app.nombre)}</h3>
      <p>Aplicación conectada a Charla: publica mensajes automáticos (alertas, reportes, recordatorios).</p>
      <h4>Dónde publica</h4><p>${donde || 'Todavía no publicó en ninguna conversación que veas.'}</p>
      ${app.lista?.length ? `<h4>Actividad</h4><p>${app.lista.length} mensajes a tu vista. El último, ${esc(hace(app.lista[app.lista.length - 1].created_at))}.</p>` : ''}</div>`);
    el.querySelectorAll('[data-ir-canal]').forEach((a) => a.addEventListener('click', () => abrirCanal(a.dataset.irCanal)));
    return;
  }
  if (!app.lista) { el.innerHTML = '<div class="vacio"><div class="giro" style="margin:auto"></div></div>'; return; }
  const pegado = alFinal || cercaDelFinal(el); const arriba = el.scrollTop;
  ponerLista(el, app.lista.length ? htmlLista(app.lista, { enApp: true }) : `<div class="inicio-canal"><h3>${esc(app.nombre)}</h3><p>Esta aplicación todavía no publicó nada que puedas ver.</p></div>`);
  resolverArchivos(el);
  if (!pegado) el.scrollTop = arriba;
  fijarAlFinal(el, pegado);
}

// ---------- modales ----------
function modal(html) {
  cerrarModal();
  const fondo = document.createElement('div');
  fondo.className = 'fondo-modal';
  fondo.innerHTML = `<div class="modal">${html}</div>`;
  fondo.addEventListener('mousedown', (e) => { if (e.target === fondo) cerrarModal(); });
  document.body.append(fondo);
  return fondo;
}
function cerrarModal() { document.querySelector('.fondo-modal')?.remove(); }

function abrirBusqueda(inicial = '') {
  const el = modal(`<div class="busqueda-cab">${ico('buscar')}<input class="busqueda-input" placeholder="Buscar en ${esc(CONFIG.nombreEspacio)}" autofocus></div><div class="resultados"><div class="vacio">Escribe al menos 2 letras.</div></div>`);
  const input = $('input', el); const res = $('.resultados', el);
  let t; let encontrados = [];
  input.focus();
  if (inicial) setTimeout(() => { input.value = inicial; input.dispatchEvent(new Event('input')); });
  input.addEventListener('input', () => {
    clearTimeout(t);
    const q = input.value.trim();
    if (q.length < 2) { res.innerHTML = '<div class="vacio">Escribe al menos 2 letras.</div>'; return; }
    t = setTimeout(async () => {
      encontrados = await B.buscar(q).catch(() => []);
      if (input.value.trim() !== q) return;
      const re = new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
      res.innerHTML = encontrados.length ? encontrados.map((m, i) => `<button class="resultado" data-i="${i}"><div class="donde">${esc(tituloCanal(canal(m.channel_id)))}${m.parent_id ? ' · en un hilo' : ''} · ${esc(autor(m).nombre)} · ${esc(hace(m.created_at))}</div><div>${esc(m.texto.slice(0, 220)).replace(re, '<mark>$1</mark>')}</div></button>`).join('')
        : '<div class="vacio">Sin resultados.</div>';
    }, 220);
  });
  res.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-i]'); if (!b) return;
    const m = encontrados[+b.dataset.i]; cerrarModal();
    await cargarCanal(m.channel_id); irAMensaje(m);
  });
}

// Compartir un mensaje en otra conversación: allá llega con el mensaje citado, como en Slack.
function abrirCompartir(m) {
  const el = modal(`<div class="modal-cab"><h3>Compartir este mensaje</h3><button class="icono" data-cerrar>${ico('cerrar')}</button></div>
    <div class="modal-cuerpo compartir"><label>¿Dónde?</label><input class="campo" name="q" placeholder="Busca un canal o una persona" autocomplete="off">
    <div class="resultados destinos"></div>
    <label>Mensaje <span class="opcional">(opcional)</span></label><textarea class="campo alto" name="nota" rows="2" placeholder="Agrega un comentario"></textarea>
    <div class="cita-compartir">${htmlCita(m)}</div>
    <div class="modal-pie"><button type="button" class="secundario" data-cerrar>Cancelar</button><button class="primario" data-enviar disabled>Compartir</button></div></div>`);
  const q = $('[name=q]', el); const res = $('.destinos', el); const enviar = $('[data-enviar]', el);
  let elegido = null; let lista = [];
  const pintar = () => {
    if (elegido) { res.innerHTML = `<div class="destino-elegido">${elegido.html}<button class="icono" data-quitar title="Cambiar">${ico('cerrar', 'chico')}</button></div>`; q.hidden = true; enviar.disabled = false; return; }
    q.hidden = false; enviar.disabled = true;
    const t = sinTildes(q.value.trim());
    const canales = S.canales.filter((c) => !c.es_dm && soyMiembro(c)).sort(porNombre).map((c) => ({ canal: c.id, texto: c.nombre, html: `<span class="hash">${c.es_privado ? ico('candado', 'chico') : '#'}</span><b>${esc(c.nombre)}</b>` }));
    const gente = [...S.usuarios.values()].sort(porNombre).map((u) => ({ usuario: u.id, texto: `${u.nombre} ${u.usuario}`, html: `${avatar(u, true)}<b>${esc(u.nombre)}</b>${u.id === S.yo.id ? '<small>tú</small>' : ''}` }));
    lista = [...canales, ...gente].filter((x) => sinTildes(x.texto).includes(t)).slice(0, 8);
    res.innerHTML = lista.length ? lista.map((x, i) => `<button class="resultado persona" data-i="${i}">${x.html}</button>`).join('') : '<div class="vacio">Nada con ese nombre.</div>';
  };
  pintar(); q.focus();
  q.addEventListener('input', pintar);
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter' && lista[0]) { e.preventDefault(); elegido = lista[0]; pintar(); $('[name=nota]', el).focus(); } });
  el.addEventListener('click', async (e) => {
    if (e.target.closest('[data-cerrar]')) return cerrarModal();
    if (e.target.closest('[data-quitar]')) { elegido = null; pintar(); return q.focus(); }
    const b = e.target.closest('.destinos [data-i]'); if (b) { elegido = lista[+b.dataset.i]; pintar(); return $('[name=nota]', el).focus(); }
    if (!e.target.closest('[data-enviar]') || !elegido) return;
    enviar.disabled = true;
    try {
      let c = elegido.canal ? canal(elegido.canal) : dmCon(elegido.usuario);
      if (!c) { c = await B.abrirDM(elegido.usuario); if (!canal(c.id)) S.canales.push(c); else c = canal(c.id); }
      const nota = $('[name=nota]', el).value.trim();
      const nuevo = await B.enviar(c.id, `${nota ? `${nota}\n` : ''}${enlaceMensaje(m)}`);
      if (S.mensajes.has(c.id)) guardarMensaje(nuevo);
      cerrarModal(); pintarLateral(); if (S.actual?.id === c.id) repintar();
      aviso(`Compartido en ${tituloCanal(c)}.`);
    } catch (err) { enviar.disabled = false; aviso(err.message); }
  });
}

// Todos los archivos de una conversación, del más nuevo al más viejo (pestaña Archivos).
async function abrirArchivos(c) {
  const el = modal(`<div class="modal-cab"><h3>${ico('clip')} Archivos de ${esc(tituloCanal(c))}</h3><button class="icono" data-cerrar>${ico('cerrar')}</button></div>
    <div class="busqueda-cab">${ico('buscar')}<input class="busqueda-input" placeholder="Buscar por nombre"></div><div class="resultados lista-archivos"><div class="vacio"><div class="giro" style="margin:auto"></div></div></div>`);
  $('.modal', el).classList.add('ancho');
  const res = $('.lista-archivos', el); const q = $('input', el);
  let filas = [];
  try {
    const msgs = await B.archivosDeCanal(c.id);
    msgs.forEach((m) => { if (!S.porId.has(m.id)) S.sueltos.set(m.id, { ...m, reacciones: [] }); });
    filas = msgs.flatMap((m) => archivosDe(m).map((f, i) => ({ m, f, i })));
  } catch (e) { res.innerHTML = `<p class="error">${esc(e.message)}</p>`; return; }
  const pintar = () => {
    const t = sinTildes(q.value.trim());
    const lista = filas.filter((x) => sinTildes(x.f.nombre).includes(t));
    res.innerHTML = lista.length ? lista.map(({ m, f, i }) => {
      const clase = claseDe(f); const url = S.urlsArchivo.get(f.ruta);
      const mini = clase === 'imagen' ? `<span class="archivo"><img class="mini" data-adj="${i}" data-ruta="${esc(f.ruta)}"${url ? ` data-listo="1" src="${esc(url)}"` : ''} alt=""></span>` : `<span class="ext tipo-${clase}">${esc((f.nombre.includes('.') ? f.nombre.split('.').pop() : 'arch').slice(0, 4))}</span>`;
      return `<div class="fila-archivo" data-id="${m.id}" data-adj="${i}">${mini}<span class="datos"><b>${esc(f.voz ? 'Nota de voz' : f.nombre)}</b><small>${esc(autor(m).nombre)} · ${esc(dia(m.created_at))} · ${f.duracion ? `${duracionLegible(f.duracion)} · ` : ''}${pesoLegible(f.tamano || 0)}</small></span>
        <button class="enlace" data-accion="ir-msg" data-msg="${m.id}">Ver en el chat</button><a class="icono" data-descarga="${i}" title="Descargar">${ico('importar')}</a></div>`;
    }).join('') : `<div class="vacio">${filas.length ? 'Ningún archivo con ese nombre.' : 'Todavía no hay archivos en esta conversación.'}</div>`;
    ADJ.resolver(res);
  };
  pintar(); q.focus();
  q.addEventListener('input', pintar);
  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-cerrar]')) return cerrarModal();
    const ir = e.target.closest('[data-accion="ir-msg"]'); if (ir) return irAMensajePorId(ir.dataset.msg);
    ADJ.alClic(e);
  });
}

function abrirNuevoCanal() {
  const el = modal(`<div class="modal-cab"><h3>Crear un canal</h3><button class="icono" data-cerrar>${ico('cerrar')}</button></div>
    <form class="modal-cuerpo"><label>Nombre</label><input class="campo" name="nombre" placeholder="ej. lanzamiento-colombia" maxlength="40" required>
    <label>Descripción <span class="opcional">(opcional)</span></label><input class="campo" name="desc" maxlength="140" placeholder="¿De qué se habla aquí?">
    <label>Visibilidad</label>
    <label class="opcion"><input type="radio" name="tipo" value="publico" checked><span><b># Público</b><small>Cualquiera del equipo puede encontrarlo y unirse.</small></span></label>
    <label class="opcion"><input type="radio" name="tipo" value="privado"><span><b>${ico('candado', 'chico')} Privado</b><small>Solo lo ven las personas que agregues.</small></span></label>
    <p class="error" hidden></p><div class="modal-pie"><button type="button" class="secundario" data-cerrar>Cancelar</button><button class="primario">Crear</button></div></form>`);
  const form = $('form', el); const err = $('.error', el);
  el.querySelectorAll('[data-cerrar]').forEach((b) => b.addEventListener('click', cerrarModal));
  form.nombre.focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nombre = slugCanal(form.nombre.value);
    if (!nombre) return;
    try {
      const c = await B.crearCanal(nombre, form.desc.value.trim(), { privado: form.tipo.value === 'privado' });
      if (!canal(c.id)) S.canales.push(c);
      pintarLateral(); await abrirCanal(c.id);
      abrirDetalles(canal(c.id)); // para agregar gente de una vez
    } catch (ex) { err.hidden = false; err.textContent = /duplicate|unique|ya existe/i.test(ex.message) ? `Ya existe un canal llamado ${nombre}.` : ex.message; }
  });
}

// Lista de canales públicos para unirse o salir (como "Explorar canales" de Slack).
function abrirExplorar() {
  const el = modal(`<div class="modal-cab"><h3>Explorar canales</h3><button class="icono" data-cerrar>${ico('cerrar')}</button></div>
    <div class="busqueda-cab">${ico('buscar')}<input class="busqueda-input" placeholder="Buscar un canal"></div><div class="resultados explorar"></div>`);
  const input = $('input', el); const res = $('.resultados', el);
  const pintar = () => {
    const q = sinTildes(input.value.trim());
    const lista = S.canales.filter((c) => !c.es_dm && !c.es_privado && sinTildes(`${c.nombre} ${c.descripcion}`).includes(q)).sort(porNombre);
    res.innerHTML = lista.length ? lista.map((c) => {
      const soy = soyMiembro(c); const n = c.miembros.length;
      return `<div class="fila-canal"><button class="ir" data-ir="${c.id}"><b># ${esc(c.nombre)}</b><small>${soy ? '<span class="unido">✓ Estás</span> · ' : ''}${n} ${n === 1 ? 'miembro' : 'miembros'}${c.descripcion ? ` · ${esc(c.descripcion)}` : ''}</small></button>${soy ? (esGeneral(c) ? '' : `<button class="secundario" data-salir="${c.id}">Salir</button>`) : `<button class="primario" data-unirse="${c.id}">Unirse</button>`}</div>`;
    }).join('') : '<div class="vacio">No hay canales con ese nombre.</div>';
  };
  pintar(); input.focus();
  input.addEventListener('input', pintar);
  el.addEventListener('click', async (e) => {
    if (e.target.closest('[data-cerrar]')) return cerrarModal();
    const ir = e.target.closest('[data-ir]'); if (ir) { cerrarModal(); return abrirCanal(ir.dataset.ir); }
    const u = e.target.closest('[data-unirse]'); const x = e.target.closest('[data-salir]');
    if (!u && !x) return;
    (u || x).disabled = true;
    if (u) await unirse(canal(u.dataset.unirse)); else await salirDeCanal(canal(x.dataset.salir));
    pintar();
  });
}

// Detalles de un canal: nombre, descripción, miembros y salir.
function abrirDetalles(c) {
  if (!c || c.es_dm) return;
  const el = modal('');
  const caja = $('.modal', el);
  const pintar = () => {
    c = canal(c.id) || c;
    const soy = soyMiembro(c);
    const miembros = c.miembros.map(usuario).filter(Boolean).sort(porNombre);
    const fuera = [...S.usuarios.values()].filter((u) => !c.miembros.includes(u.id)).sort(porNombre);
    caja.innerHTML = `<div class="modal-cab"><h3>${c.es_privado ? ico('candado') : '<span class="hash-titulo">#</span>'}${esc(c.nombre)}</h3><button class="icono" data-cerrar>${ico('cerrar')}</button></div>
      <div class="modal-cuerpo detalles">
        ${soy ? `<form><label>Nombre</label><input class="campo" name="nombre" maxlength="40" required value="${esc(c.nombre)}"${esGeneral(c) ? ' disabled' : ''}>
          <label>Descripción</label><input class="campo" name="desc" maxlength="140" placeholder="¿De qué se habla aquí?" value="${esc(c.descripcion || '')}">
          <p class="error" hidden></p><div class="fila-fin"><button class="secundario">Guardar cambios</button></div></form>`
        : `<p class="desc-canal">${esc(c.descripcion || 'Este canal no tiene descripción.')}</p>`}
        <h4>${miembros.length} ${miembros.length === 1 ? 'miembro' : 'miembros'}</h4>
        ${soy && fuera.length ? `<select class="campo" name="agregar"><option value="">Agregar a una persona…</option>${fuera.map((u) => `<option value="${u.id}">${esc(u.nombre)}</option>`).join('')}</select>` : ''}
        <ul class="lista-personas">${miembros.map((u) => `<li>${avatar(u, true)}<span>${esc(u.nombre)}${u.id === S.yo.id ? ' <small>tú</small>' : ''}</span>${soy && u.id !== S.yo.id && !esGeneral(c) ? `<button class="enlace" data-sacar="${u.id}">Sacar</button>` : ''}</li>`).join('')}</ul>
        <div class="modal-pie">${soy ? (esGeneral(c) ? '<span class="nota-import">De general no se puede salir: es el canal de todo el equipo.</span>' : '<button class="secundario peligro" data-salir>Salir del canal</button>') : '<button class="primario" data-unirse>Unirme al canal</button>'}</div>
      </div>`;
  };
  const refrescar = () => { pintar(); pintarLateral(); if (S.actual?.id === c.id) pintarCabecera(); };
  pintar();
  el.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target; const err = $('.error', form);
    const nombre = esGeneral(c) ? c.nombre : slugCanal(form.nombre.value); const descripcion = form.desc.value.trim();
    if (!nombre) return;
    try {
      await B.editarCanal(c.id, nombre, descripcion);
      Object.assign(c, { nombre, descripcion });
      refrescar(); aviso('Canal actualizado.');
    } catch (ex) { err.hidden = false; err.textContent = /duplicate|unique|ya existe/i.test(ex.message) ? `Ya existe un canal llamado ${nombre}.` : ex.message; }
  });
  el.addEventListener('change', async (e) => {
    if (e.target.name !== 'agregar' || !e.target.value) return;
    const id = e.target.value;
    try { await B.agregarAlCanal(c.id, id); if (!c.miembros.includes(id)) c.miembros.push(id); } catch (ex) { aviso(ex.message); }
    refrescar();
  });
  el.addEventListener('click', async (e) => {
    if (e.target.closest('[data-cerrar]')) return cerrarModal();
    if (e.target.closest('[data-unirse]')) { await unirse(c); return pintar(); }
    if (e.target.closest('[data-salir]')) { if (await salirDeCanal(c)) cerrarModal(); return; }
    const b = e.target.closest('[data-sacar]'); if (!b) return;
    const u = usuario(b.dataset.sacar);
    if (!confirm(`¿Sacar a ${u?.nombre || 'esta persona'} de ${c.nombre}?`)) return;
    try { await B.sacarDelCanal(c.id, b.dataset.sacar); c.miembros = c.miembros.filter((id) => id !== b.dataset.sacar); } catch (ex) { aviso(ex.message); }
    refrescar();
  });
}

// Buscador de personas para abrir un mensaje directo.
function abrirNuevoMensaje() {
  const el = modal(`<div class="modal-cab"><h3>Nuevo mensaje</h3><button class="icono" data-cerrar>${ico('cerrar')}</button></div>
    <div class="busqueda-cab">${ico('buscar')}<input class="busqueda-input" placeholder="Busca a una persona"></div><div class="resultados personas"></div>`);
  const input = $('input', el); const res = $('.resultados', el);
  let lista = [];
  const pintar = () => {
    const q = sinTildes(input.value.trim());
    const gente = [...S.usuarios.values()].sort((a, b) => (a.id === S.yo.id) - (b.id === S.yo.id) || porNombre(a, b))
      .map((u) => ({ u, usuario: u.id, nota: u.id === S.yo.id ? 'tú' : `@${u.usuario}`, enLinea: S.enLinea.has(u.id) }));
    // Conversaciones importadas de Slack con quien todavía no entra a Charla.
    const deSlack = S.canales.filter((c) => dmSinContraparte(c) && S.ultimo[c.id]).sort((a, b) => porNombre(personaDM(a), personaDM(b)))
      .map((c) => ({ u: personaDM(c), canal: c.id, nota: 'todavía no entra a Charla' }));
    lista = [...gente, ...deSlack].filter((x) => sinTildes(`${x.u.nombre} ${x.u.usuario || ''}`).includes(q));
    res.innerHTML = lista.length ? lista.map((x, i) => `<button class="resultado persona" data-i="${i}"><span class="av-dm">${avatar(x.u, true)}<span class="punto${x.enLinea ? ' on' : ''}"></span></span><b>${esc(x.u.nombre)}</b><small>${esc(x.nota)}</small></button>`).join('')
      : '<div class="vacio">Nadie con ese nombre.</div>';
  };
  async function elegir(x) {
    if (!x) return;
    cerrarModal();
    let c = x.canal ? canal(x.canal) : dmCon(x.usuario);
    try { if (!c) { c = await B.abrirDM(x.usuario); if (!canal(c.id)) S.canales.push(c); else c = canal(c.id); } } catch (e) { return aviso(e.message); }
    abrirCanal(c.id);
  }
  pintar(); input.focus();
  input.addEventListener('input', pintar);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); elegir(lista[0]); } });
  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-cerrar]')) return cerrarModal();
    const b = e.target.closest('[data-i]'); if (b) elegir(lista[+b.dataset.i]);
  });
}

async function abrirResumen() {
  const c = S.actual;
  const el = modal(`<div class="modal-cab"><h3>${ico('chispa')} Resumen de ${esc(tituloCanal(c))}</h3><button class="icono" data-cerrar>${ico('cerrar')}</button></div>
    <div class="modal-cuerpo resumen"><div class="cargando"><div class="giro"></div>Claude está leyendo las últimas 24 horas…</div></div>`);
  $('[data-cerrar]', el).addEventListener('click', cerrarModal);
  try { const texto = await B.resumir(c.id); $('.resumen', el).innerHTML = formato(texto); }
  catch (err) { $('.resumen', el).innerHTML = `<p class="error">${esc(err.message)}</p>`; }
}

// ---------- tiempo real ----------
// Una respuesta en un hilo que empecé o donde ya respondí me avisa, como en Slack.
function participoEnHilo(m) {
  if (!m.parent_id) return false;
  if (S.porId.get(m.parent_id)?.user_id === S.yo.id) return true;
  return (S.mensajes.get(m.channel_id) || []).some((x) => x.parent_id === m.parent_id && x.user_id === S.yo.id);
}
function avisarEscritorio(m) {
  const c = canal(m.channel_id);
  if (!c || (!c.es_dm && !meMenciona(m.texto) && !participoEnHilo(m))) return; // directos, menciones y respuestas en mis hilos
  const viendo = AV.viendo(m.channel_id);
  AV.alLlegar(m, c); // cuenta la mención y suena, si no lo estoy mirando
  if (viendo) return;
  if (window.charlaEscritorio) {
    window.webkit.messageHandlers.charla.postMessage({ tipo: 'aviso', id: m.id, canal: m.channel_id,
      titulo: c.es_dm ? autor(m).nombre : `${autor(m).nombre} en ${tituloCanal(c)}`, cuerpo: textoCorto(m) || '📎 Archivo' });
    return;
  }
  if (AV.pushActivo()) return; // en este dispositivo el aviso llega por push (también con Charla cerrada)
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const n = new Notification(c.es_dm ? autor(m).nombre : `${autor(m).nombre} en ${tituloCanal(c)}`, { body: textoCorto(m) || '📎 Archivo', tag: m.channel_id, silent: false });
  n.onclick = () => { focus(); irAMensaje(m); n.close(); };
}

let marcarPendiente;
let repintarPendiente;
let recargarCanales;
// Un mensaje con fecha vieja que llega por tiempo real es historial importado
// de Slack: no cuenta como no leído, no avisa y se pinta de a tandas.
const esHistorial = (m) => m.slack_id && Date.now() - new Date(m.created_at) > 10 * 60 * 1000;
const handlers = {
  async onMensaje(tipo, nuevo, viejo) {
    if (tipo === 'DELETE') { const m = quitarMensaje(viejo.id); if (m && m.channel_id === S.actual?.id) repintar(); return; }
    if (tipo === 'INSERT' && esHistorial(nuevo)) {
      if (!canal(nuevo.channel_id)) {
        clearTimeout(recargarCanales);
        recargarCanales = setTimeout(traerCanales, 1500);
        return;
      }
      if (!S.mensajes.has(nuevo.channel_id)) return;
      guardarMensaje(nuevo);
      if (nuevo.channel_id === S.actual?.id && !repintarPendiente) repintarPendiente = setTimeout(() => { repintarPendiente = null; repintar(); }, 800);
      return;
    }
    if (!canal(nuevo.channel_id)) await traerCanales();
    if (tipo === 'INSERT' && nuevo.bot_nombre) alPublicarBot(nuevo);
    if (tipo === 'INSERT' && nuevo.parent_id && S.version >= 11) { if (S.hilo === nuevo.parent_id && AV.viendo(nuevo.channel_id)) leerHilo(nuevo.parent_id); else traerHilosPronto(); }
    if (tipo !== 'INSERT' && S.sueltos.get(nuevo.id)) Object.assign(S.sueltos.get(nuevo.id), nuevo);
    if (tipo === 'INSERT' && ultimoVisto && nuevo.created_at > ultimoVisto) ultimoVisto = nuevo.created_at;
    const yaEstaba = S.porId.has(nuevo.id);
    const m = guardarMensaje(nuevo);
    // Un canal público donde no estoy no suma no leídos ni avisa (solo se ve si lo estoy mirando).
    const mio = canal(m.channel_id); const dentro = mio && soyMiembro(mio);
    if (tipo === 'INSERT' && !yaEstaba && m.user_id !== S.yo.id) {
      const viendo = AV.viendo(m.channel_id);
      if (dentro && !m.parent_id && !viendo) S.noLeidos[m.channel_id] = (S.noLeidos[m.channel_id] || 0) + 1;
      if (dentro && viendo && S.noLeer === m.channel_id) S.noLeidos[m.channel_id] = (S.noLeidos[m.channel_id] || 0) + (m.parent_id ? 0 : 1);
      else if (dentro && viendo) { clearTimeout(marcarPendiente); marcarPendiente = setTimeout(() => B.marcarLeido(m.channel_id).catch(() => {}), 1000); }
      if (dentro) avisarEscritorio(m);
      quitarEscribiendo(m.channel_id, m.parent_id, m.user_id);
      pintarLateral();
    } else if (tipo === 'INSERT' && !yaEstaba && mio?.es_dm) pintarLateral(); // mi mensaje sube la conversación
    if (m.channel_id === S.actual?.id) repintar();
  },
  onReaccion(tipo, nuevo, viejo) {
    const r = tipo === 'DELETE' ? viejo : nuevo;
    const m = buscarMsg(r?.message_id); if (!m) return;
    const i = m.reacciones.findIndex((x) => x.user_id === r.user_id && x.emoji === r.emoji);
    if (tipo === 'INSERT' && i < 0) m.reacciones.push(r);
    else if (tipo === 'DELETE' && i >= 0) m.reacciones.splice(i, 1);
    else return;
    if (m.channel_id === S.actual?.id || S.app) repintar();
  },
  async onCanal(c) {
    if (canal(c.id)) return;
    if (c.es_dm || c.es_privado) return traerCanales();
    S.canales.push(c); pintarLateral();
  },
  onCanalCambio(c) {
    const mio = canal(c.id); if (!mio) return;
    Object.assign(mio, { nombre: c.nombre, descripcion: c.descripcion, es_privado: c.es_privado });
    pintarLateral(); if (S.actual?.id === c.id) pintarCabecera();
  },
  onCanalBorrado(id) { if (canal(id)) { quitarCanal(id); pintarLateral(); } },
  // Alguien entró o salió de un canal (yo incluido, desde otra pestaña o porque me agregaron).
  async onMiembro(tipo, { channel_id, user_id }) {
    const c = canal(channel_id);
    if (tipo === 'INSERT') {
      if (!c) { if (user_id === S.yo.id) await traerCanales(); return; }
      if (c.miembros.includes(user_id)) return;
      c.miembros.push(user_id);
      if (user_id === S.yo.id) S.noLeidos[c.id] = S.noLeidos[c.id] || 0;
    } else {
      if (!c || !c.miembros.includes(user_id)) return;
      c.miembros = c.miembros.filter((id) => id !== user_id);
      if (user_id === S.yo.id) {
        delete S.noLeidos[c.id];
        if (c.es_privado || c.es_dm) { quitarCanal(c.id); pintarLateral(); return; }
      }
    }
    pintarLateral();
    if (S.actual?.id === channel_id) { pintarCabecera(); if (user_id === S.yo.id) pintarPie(); }
  },
  onUsuario(u) { S.usuarios.set(u.id, { ...S.usuarios.get(u.id), ...u }); pintarLateral(); },
  // Mientras estuvo caída la conexión pudieron agregarme a un canal o sacarme de uno.
  async onReconexion() { await traerCanales().catch(() => {}); ponerseAlDia(); traerBots(); traerHilos(); },
  onSlackUsuario(s) { S.slack.set(s.slack_id, s); },
  onPresencia(set) { S.enLinea = set; pintarLateral(); if (S.actual?.es_dm) pintarCabecera(); },
  onEscribiendo({ channel_id, parent_id, user_id }) {
    if (user_id === S.yo.id) return;
    const clave = `${channel_id}:${parent_id || ''}`;
    if (!S.escribiendo.has(clave)) S.escribiendo.set(clave, new Map());
    const mapa = S.escribiendo.get(clave);
    clearTimeout(mapa.get(user_id));
    mapa.set(user_id, setTimeout(() => quitarEscribiendo(channel_id, parent_id, user_id), 5000));
    pintarEscribiendo();
  },
};

// Un mensaje nuevo de una aplicación: aparece en la lista y, si está abierta, en su vista.
function alPublicarBot(m) {
  let b = S.bots.find((x) => x.nombre === m.bot_nombre);
  if (!b) { b = { nombre: m.bot_nombre, ultimo: m.created_at, canales: [] }; S.bots.push(b); S.bots.sort((x, y) => x.nombre.localeCompare(y.nombre, 'es')); pintarLateral(); }
  if (!b.canales.includes(m.channel_id)) b.canales.push(m.channel_id);
  const app = S.app;
  if (app?.nombre === m.bot_nombre && app.lista && !app.lista.some((x) => x.id === m.id)) {
    setTimeout(() => { const real = buscarMsg(m.id) || m; if (!S.porId.has(m.id)) S.sueltos.set(m.id, { ...m, reacciones: [] }); app.lista.push(buscarMsg(m.id) || real); if (S.app === app) pintarApp(); }, 0);
  }
}

function quitarEscribiendo(canalId, parentId, userId) {
  const mapa = S.escribiendo.get(`${canalId}:${parentId || ''}`);
  if (mapa?.has(userId)) { clearTimeout(mapa.get(userId)); mapa.delete(userId); pintarEscribiendo(); }
}
function textoEscribiendo(clave) {
  const nombres = [...(S.escribiendo.get(clave)?.keys() || [])].map((id) => usuario(id)?.nombre).filter(Boolean);
  if (!nombres.length) return '';
  return nombres.length === 1 ? `${nombres[0]} está escribiendo…` : `${nombres.slice(0, -1).join(', ')} y ${nombres.at(-1)} están escribiendo…`;
}
function pintarEscribiendo() {
  const p = $('#escribiendoPrincipal'); if (p && S.actual) p.textContent = textoEscribiendo(`${S.actual.id}:`);
  const h = $('#escribiendoHilo'); const padre = S.hilo && S.porId.get(S.hilo);
  if (h && padre) h.textContent = textoEscribiendo(`${padre.channel_id}:${padre.id}`);
}

// ---------- app de Mac ----------
// La app nativa llama a estas funciones (ver mac/Sources/Charla/main.swift).
window.charlaSesion = async (fragmento) => {
  try { await B.recibirSesion(fragmento); location.reload(); }
  catch (e) { if (!/cancelado/.test(e.message)) pintarEntrada(e.message); }
};
window.charlaIrA = (canalId) => { if (canal(canalId)) abrirCanal(canalId); };

// ---------- arranque ----------
addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && S.yo) { e.preventDefault(); abrirBusqueda(); }
  if (e.key === 'Escape') {
    if (document.querySelector('.selector-emoji')) document.querySelector('.selector-emoji').remove();
    else if (document.querySelector('.visor')) document.querySelector('.visor').remove();
    else if (document.querySelector('.fondo-modal')) cerrarModal();
    else if (S.hilo && !S.editando) { S.hilo = null; $('#hilo').hidden = true; }
  }
});
// Al volver a Charla (ventana, pestaña o después de un rato sin tocarla) se da por leído el chat a la vista.
function marcarActualLeido() {
  if (!S.yo || !S.actual || !AV.viendo(S.actual.id) || S.noLeer === S.actual.id) return;
  if (!S.noLeidos[S.actual.id] && !AV.menciones(S.actual.id)) return;
  S.noLeidos[S.actual.id] = 0; AV.alLeer(S.actual.id); pintarLateral(); B.marcarLeido(S.actual.id).catch(() => {});
}
document.addEventListener('visibilitychange', marcarActualLeido);
addEventListener('focus', marcarActualLeido);
setInterval(() => { if (S.actual) pintarMensajes(); }, 60000); // refresca "hace X min"
document.addEventListener('visibilitychange', () => { if (!document.hidden) ponerseAlDia(); });
addEventListener('focus', ponerseAlDia);
addEventListener('online', ponerseAlDia);
setInterval(ponerseAlDia, 60000);

// ---------- importar desde Slack ----------
function abrirImportar() {
  const el = modal(`<div class="modal-cab"><h3>${ico('importar')} Importar desde Slack</h3><button class="icono" data-cerrar>${ico('cerrar')}</button></div>
    <div class="modal-cuerpo importar"><div class="cargando"><div class="giro"></div>Revisando…</div></div>`);
  const cuerpo = $('.importar', el);
  let activo = true;
  const cerrar = () => { activo = false; cerrarModal(); };
  $('[data-cerrar]', el).addEventListener('click', cerrar);

  const progreso = (r) => {
    const pct = r.total ? Math.round((r.i / r.total) * 100) : 0;
    const que = r.tipo === 'dm' ? `tus mensajes con ${esc(r.actual)}` : r.tipo === 'grupo' ? 'un mensaje grupal' : `#${esc(r.actual ?? '')}`;
    return `<p>${r.hecho ? 'Importación terminada.' : `Importando ${que}…`}</p>
      <div class="barra"><span style="width:${r.hecho ? 100 : pct}%"></span></div>
      <p class="nota-import">${r.i} de ${r.total} conversaciones · ${r.mensajes.toLocaleString('es')} mensajes · ${r.archivos} archivos${r.pesados ? ` · ${r.pesados} archivos de más de 20 MB quedaron como aviso` : ''}</p>
      ${r.errores?.length ? `<details class="nota-import"><summary>${r.errores.length} conversaciones con problemas</summary>${r.errores.map((x) => `<div>${esc(x)}</div>`).join('')}</details>` : ''}`;
  };

  async function importar(accion = 'paso') {
    let r;
    try {
      while (activo) {
        r = await B.importarSlack(accion);
        accion = 'paso';
        cuerpo.innerHTML = progreso(r) + (r.hecho ? '' : '<p class="nota-import">Puedes cerrar esta ventana: la próxima vez sigue donde quedó.</p>');
        if (r.hecho) break;
        if (r.espera) await new Promise((ok) => setTimeout(ok, r.espera * 1000));
      }
    } catch (e) { cuerpo.innerHTML = `<p class="error">${esc(e.message)}</p><div class="modal-pie"><button class="primario" id="reintentar">Reintentar</button></div>`; $('#reintentar', cuerpo).addEventListener('click', () => importar()); return; }
    if (r?.hecho) {
      S.canales = await B.canales(); S.mensajes.clear(); S.porId.clear();
      await traerConversaciones();
      (await B.usuariosSlack().catch(() => [])).forEach((s) => S.slack.set(s.slack_id, s));
      pintarLateral(); if (S.actual) abrirCanal(S.actual.id);
      cuerpo.insertAdjacentHTML('beforeend', `<div class="modal-pie"><button class="secundario" id="otraVez">Importar lo nuevo otra vez</button><button class="primario" data-cerrar>Listo</button></div>`);
      $('#otraVez', cuerpo).addEventListener('click', () => importar('reiniciar'));
      $('[data-cerrar]', cuerpo).addEventListener('click', cerrar);
    }
  }

  async function conectar() {
    const url = await B.urlConectarSlack();
    window.open(url, '_blank');
    cuerpo.innerHTML = `<div class="cargando"><div class="giro"></div>Autoriza Charla en la ventana de Slack que se abrió. Esto sigue solo cuando termines.</div>`;
    const hasta = Date.now() + 10 * 60 * 1000;
    while (activo && Date.now() < hasta) {
      await new Promise((ok) => setTimeout(ok, 2500));
      if (await B.slackConectado().catch(() => false)) return importar('reiniciar');
    }
    if (activo) pantallaInicial(false);
  }

  function pantallaInicial(conectado, r) {
    cuerpo.innerHTML = `<p>Copia a Charla tu historial de Slack: los canales donde estás (públicos y privados), tus mensajes directos y grupales, con hilos, reacciones y archivos de hasta 20 MB.</p>
      <p class="nota-import">Cada persona importa lo suyo. Si alguien ya importó un canal, no se duplica nada. Los mensajes de quienes todavía no entran a Charla aparecen con su nombre de Slack y se les asignan cuando entren.</p>
      ${r?.empezada && !r.hecho ? progreso(r) : ''}
      <div class="modal-pie">${conectado
        ? `<button class="secundario" id="reconectar">Conectar otra cuenta</button><button class="primario" id="empezar">${r?.empezada && !r.hecho ? 'Seguir importando' : r?.hecho ? 'Importar lo nuevo' : 'Empezar'}</button>`
        : '<button class="primario" id="conectar">Conectar con Slack</button>'}</div>`;
    $('#conectar', cuerpo)?.addEventListener('click', conectar);
    $('#reconectar', cuerpo)?.addEventListener('click', conectar);
    $('#empezar', cuerpo)?.addEventListener('click', () => importar(r?.empezada && !r.hecho ? 'paso' : 'reiniciar'));
  }

  B.importarSlack('estado').then((r) => pantallaInicial(r.conectado, r)).catch((e) => { cuerpo.innerHTML = `<p class="error">${esc(e.message)}</p>`; });
}

// Vuelta del "Conectar con Slack" (la abre Slack en una pestaña nueva).
function avisoSlackDeURL() {
  const m = location.hash.match(/^#slack=([\w-]+)/);
  if (!m) return '';
  history.replaceState(null, '', location.pathname + location.search);
  if (m[1] === 'ok') {
    if (window.opener) setTimeout(() => window.close(), 1500);
    return 'Slack quedó conectado. Vuelve a la ventana de Charla donde empezaste: la importación sigue sola.';
  }
  return m[1] === 'cancelado' ? 'Cancelaste la conexión con Slack.' : `No se pudo conectar Slack (${m[1]}).`;
}

async function arrancar() {
  const avisoSlack = avisoSlackDeURL();
  if (avisoSlack) setTimeout(() => aviso(avisoSlack), 600);
  const error = errorDeURL() || avisoSlack;
  try { S.yo = await B.iniciar(); } catch (e) { return pintarEntrada(e.message); }
  if (!S.yo) return pintarEntrada(error);
  const [usuarios, canales, , slack, version] = await Promise.all([B.usuarios(), B.canales(), traerConversaciones(), B.usuariosSlack().catch(() => []), B.version?.().catch(() => 0)]);
  S.version = version || 0;
  usuarios.forEach((u) => S.usuarios.set(u.id, u));
  slack.forEach((s) => S.slack.set(s.slack_id, s));
  S.canales = canales;
  pintarEstructura(); pintarYo(); pintarLateral();
  B.suscribir(handlers);
  ultimoVisto = (await B.ultimaFecha?.().catch(() => null)) || new Date().toISOString();
  // Tocar una notificación abre su chat: con Charla abierta llega un mensaje del proceso de
  // avisos; si estaba cerrada, el chat viene en la dirección (?canal=…).
  navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.tipo === 'ir' && canal(e.data.canal)) abrirCanal(e.data.canal); });
  const pedido = new URLSearchParams(location.search).get('canal');
  const msgPedido = new URLSearchParams(location.search).get('m');
  if (pedido || msgPedido) { const p = new URLSearchParams(location.search); p.delete('canal'); p.delete('m'); history.replaceState(null, '', location.pathname + (p.size ? `?${p}`.replace(/=(&|$)/g, '$1') : '')); }
  let ultimo = null; try { ultimo = localStorage.getItem('charla-ultimo-canal'); } catch { /* */ }
  const inicial = canal(pedido) || canal(ultimo) || canalDeInicio();
  if (inicial) await abrirCanal(inicial.id);
  if (msgPedido) irAMensajePorId(msgPedido.toLowerCase());
  AV.iniciar();
  traerBots();
  traerHilos();
}

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});
arrancar();
