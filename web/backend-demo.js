// Backend de demostración: guarda todo en localStorage y usa BroadcastChannel
// para que dos pestañas del mismo navegador se vean en tiempo real.
// Cada pestaña puede entrar como una persona distinta.

const CLAVE = 'charla-demo-v3';
const CLAVE_YO = 'charla-demo-yo';
const LIMITE_ARCHIVO = 1.5 * 1024 * 1024;

const EQUIPO = [
  { id: 'u-diego', nombre: 'Diego', usuario: 'diego' },
  { id: 'u-franco', nombre: 'Franco', usuario: 'franco' },
  { id: 'u-valentina', nombre: 'Valentina', usuario: 'valentina' },
  { id: 'u-tomas', nombre: 'Tomás', usuario: 'tomas' },
  { id: 'u-camila', nombre: 'Camila', usuario: 'camila' },
];

const uid = () => crypto.randomUUID();
const hace = (min) => new Date(Date.now() - min * 60000).toISOString();

function semilla() {
  const todos = EQUIPO.map((u) => u.id);
  const c = (nombre, descripcion, miembros, extra = {}) => ({ id: uid(), nombre, descripcion, es_dm: false, es_privado: false, miembros, created_at: hace(60 * 24 * 30), ...extra });
  const dm = (a, b) => ({ id: uid(), nombre: `dm:${[a, b].sort().join(':')}`, descripcion: '', es_dm: true, es_privado: false, miembros: [...new Set([a, b])], created_at: hace(60 * 24 * 20) });
  const general = c('general', 'Anuncios y conversación de todo el equipo', todos);
  const marketing = c('marketing', 'Campañas, creativos y resultados', ['u-diego', 'u-franco', 'u-camila', 'u-valentina']);
  const alertas = c('alertas-crm', 'Avisos automáticos del CRM', todos);
  const random = c('random', 'Lo que no es trabajo', ['u-diego', 'u-valentina', 'u-tomas']);
  const ventas = c('ventas', 'Cierres y seguimiento de llamadas', ['u-diego', 'u-tomas']);
  const finanzas = c('finanzas', 'Caja y pagos', ['u-diego', 'u-franco'], { es_privado: true });
  const direccion = c('direccion', 'Solo socios', ['u-diego'], { es_privado: true });
  const francoDiego = dm('u-franco', 'u-diego'); const francoCamila = dm('u-franco', 'u-camila');
  const valeTomas = dm('u-valentina', 'u-tomas'); const francoTomas = dm('u-franco', 'u-tomas'); // este último, sin mensajes
  const m = (canal, user_id, texto, min, extra = {}) => ({ id: uid(), channel_id: canal.id, user_id, bot_nombre: null, parent_id: null, texto, archivo: null, editado: false, created_at: hace(min), ...extra });
  const bienvenida = m(general, 'u-diego', '¡Bienvenidos a *Charla*! 🎉 Este es nuestro reemplazo de Slack: mismo flujo, sin pagar por usuario. Cualquier cosa que eche de menos, avísenle a @franco.', 60 * 26);
  const mensajes = [
    bienvenida,
    m(general, 'u-valentina', 'Se ve muy bien. ¿Los hilos funcionan igual que en Slack?', 60 * 25),
    m(general, 'u-franco', 'Sí: pasa el mouse sobre un mensaje y toca 💬. Las respuestas quedan en el panel de la derecha.', 60 * 25 - 3, { parent_id: bienvenida.id }),
    m(general, 'u-tomas', 'Probando las reacciones 👀', 60 * 2),
    m(marketing, 'u-camila', 'Subí los 3 creativos nuevos del retiro. El que mejor rinde es el del testimonio, `CPA` USD 18.', 60 * 5),
    m(marketing, 'u-franco', 'Buenísimo. Lo duplicamos mañana con presupuesto x2 y vemos si aguanta el costo.', 60 * 4),
    m(alertas, null, '⚠️ 3 oportunidades llevan más de 48 h sin moverse en *Ventas Front*.', 90, { bot_nombre: 'CRM' }),
    m(alertas, null, 'Reporte diario listo: <https://example.com/reporte|ver el reporte> · 12 agendas, 3 ventas.', 30, { bot_nombre: 'Reportes NNK' }),
    m(francoDiego, null, 'Recordatorio: la llamada con el equipo empieza en 10 minutos.', 20, { bot_nombre: 'Recordatorios' }),
    m(random, 'u-valentina', '¿Alguien sabe de un buen café cerca de la oficina? ☕', 60 * 30),
    m(ventas, 'u-tomas', 'Hoy cerramos 2 de 5 llamadas. Mañana hay 7 agendadas.', 60 * 3),
    m(finanzas, 'u-diego', 'Ya quedó pagada la pauta de noviembre.', 60 * 7),
    m(direccion, 'u-diego', 'Notas de la reunión de socios.', 60 * 50),
    m(francoDiego, 'u-diego', '¿Cómo va la migración desde Slack?', 60 * 6),
    m(francoDiego, 'u-franco', 'Bien: esta semana pasamos a todo el equipo.', 60 * 6 - 2),
    m(francoCamila, 'u-camila', 'Te dejé los creativos en la carpeta.', 60 * 28),
    m(valeTomas, 'u-tomas', '¿Almorzamos?', 60 * 9),
  ];
  const reacciones = [
    { message_id: bienvenida.id, user_id: 'u-valentina', emoji: '🎉' },
    { message_id: bienvenida.id, user_id: 'u-tomas', emoji: '🎉' },
    { message_id: bienvenida.id, user_id: 'u-camila', emoji: '❤️' },
  ];
  return { usuarios: EQUIPO.map((u) => ({ ...u, email: `${u.usuario}@demo`, avatar_url: null, created_at: hace(60 * 24 * 30) })),
    canales: [general, marketing, alertas, random, ventas, finanzas, direccion, francoDiego, francoCamila, valeTomas, francoTomas], mensajes, reacciones,
    // Los mensajes directos de ejemplo ya están leídos: la demo abre sin avisos pendientes.
    lecturas: Object.fromEntries([francoDiego, francoCamila, valeTomas].flatMap((d) => d.miembros.map((u) => [`${d.id}:${u}`, new Date().toISOString()]))), cerrados: {} };
}

function leer() {
  try { return JSON.parse(localStorage.getItem(CLAVE)); } catch { return null; }
}

export function crear() {
  let db = leer() || semilla();
  let yo = null;
  let h = null;
  const vistos = new Map();
  const bc = 'BroadcastChannel' in window ? new BroadcastChannel('charla-demo') : null;

  function guardar() {
    try { localStorage.setItem(CLAVE, JSON.stringify(db)); }
    catch { throw new Error('El navegador se quedó sin espacio para la demo. Borra algunos archivos.'); }
  }
  guardar();

  function despachar(ev) {
    if (!h) return;
    if (ev.t === 'msg') h.onMensaje(ev.tipo, ev.nuevo, ev.viejo);
    else if (ev.t === 'reac') h.onReaccion(ev.tipo, ev.nuevo, ev.viejo);
    else if (ev.t === 'canal') { if (puedeVer(ev.c)) h.onCanal(ev.c); }
    else if (ev.t === 'canalcambio') { if (puedeVer(ev.c)) h.onCanalCambio(ev.c); }
    else if (ev.t === 'miembro') h.onMiembro(ev.tipo, ev.fila);
    else if (ev.t === 'esc') h.onEscribiendo(ev.p);
    else if (ev.t === 'hola') { if (ev.id) vistos.set(ev.id, Date.now()); presencia(); }
    else if (ev.t === 'adios') { vistos.delete(ev.id); presencia(); }
  }
  function emitir(ev) { guardar(); bc?.postMessage(ev); despachar(ev); }
  function presencia() {
    const ahora = Date.now();
    const set = new Set([...vistos].filter(([, t]) => ahora - t < 25000).map(([id]) => id));
    if (yo) set.add(yo.id);
    h?.onPresencia(set);
  }
  if (bc) bc.onmessage = (e) => {
    const ev = e.data;
    if (['msg', 'reac', 'canal', 'canalcambio', 'miembro'].includes(ev.t)) db = leer() || db;
    if (ev.t === 'hola' && ev.responder && yo) bc.postMessage({ t: 'hola', id: yo.id });
    despachar(ev);
  };

  const conReacciones = (m) => ({ ...m, reacciones: db.reacciones.filter((r) => r.message_id === m.id).map((r) => ({ ...r })) });
  // Igual que el servidor: los públicos los ve todo el equipo; privados y DMs, solo sus miembros.
  const puedeVer = (c) => (!c.es_dm && !c.es_privado) || c.miembros.includes(yo.id);
  const buscarCanal = (id) => { const c = db.canales.find((x) => x.id === id); if (!c) throw new Error('Ese canal ya no existe.'); return c; };
  const leerArchivo = (f) => new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = mal; r.readAsDataURL(f); });

  return {
    modo: 'demo',
    async iniciar() {
      const id = sessionStorage.getItem(CLAVE_YO);
      yo = db.usuarios.find((u) => u.id === id) || null;
      return yo;
    },
    usuariosDemo: () => db.usuarios,
    async entrarDemo(id) { sessionStorage.setItem(CLAVE_YO, id); location.reload(); },
    async entrar() {},
    async salir() { bc?.postMessage({ t: 'adios', id: yo?.id }); sessionStorage.removeItem(CLAVE_YO); location.reload(); },
    async usuarios() { return db.usuarios; },
    async canales() { return db.canales.filter(puedeVer); },
    async crearCanal(nombre, descripcion, { privado = false, miembros = [] } = {}) {
      if (db.canales.some((c) => c.nombre === nombre)) throw new Error(`Ya existe #${nombre}`);
      const c = { id: uid(), nombre, descripcion, es_dm: false, es_privado: privado, miembros: [...new Set([yo.id, ...miembros])], creado_por: yo.id, created_at: new Date().toISOString() };
      db.canales.push(c);
      emitir({ t: 'canal', c });
      return c;
    },
    async editarCanal(id, nombre, descripcion) {
      const c = buscarCanal(id);
      if (db.canales.some((x) => x.nombre === nombre && x.id !== id)) throw new Error(`Ya existe #${nombre}`);
      Object.assign(c, { nombre, descripcion });
      emitir({ t: 'canalcambio', c });
    },
    async unirse(canalId) { return this.agregarAlCanal(canalId, yo.id); },
    async agregarAlCanal(canalId, userId) {
      const c = buscarCanal(canalId);
      if (c.miembros.includes(userId)) return;
      c.miembros.push(userId);
      emitir({ t: 'miembro', tipo: 'INSERT', fila: { channel_id: canalId, user_id: userId } });
    },
    async sacarDelCanal(canalId, userId) {
      const c = buscarCanal(canalId);
      if (c.nombre === 'general') throw new Error('De general no se puede salir.');
      c.miembros = c.miembros.filter((id) => id !== userId);
      emitir({ t: 'miembro', tipo: 'DELETE', fila: { channel_id: canalId, user_id: userId } });
    },
    async cerrarDM(canalId, hasta) {
      db.cerrados[`${canalId}:${yo.id}`] = hasta;
      db.lecturas[`${canalId}:${yo.id}`] = new Date().toISOString();
      guardar();
    },
    async abrirDM(otro) {
      const [a, b] = [yo.id, otro].sort();
      const nombre = `dm:${a}:${b}`;
      let c = db.canales.find((x) => x.nombre === nombre);
      if (!c) {
        c = { id: uid(), nombre, descripcion: '', es_dm: true, es_privado: false, miembros: [...new Set([a, b])], creado_por: yo.id, created_at: new Date().toISOString() };
        db.canales.push(c);
        emitir({ t: 'canal', c });
      }
      return c;
    },
    async mensajes(canalId) {
      return db.mensajes.filter((m) => m.channel_id === canalId).map(conReacciones);
    },
    async enviar(canalId, texto, { parentId = null, archivo = null, archivos = [], alAvance = () => {}, enCanal = false } = {}) {
      const lista = archivo ? [{ file: archivo }, ...archivos] : archivos;
      const subidos = [];
      for (const [i, a] of lista.entries()) {
        if (a.file.size > LIMITE_ARCHIVO) throw new Error('En la demo los archivos pueden pesar hasta 1,5 MB (con el servidor real, 25 MB).');
        subidos.push({ nombre: a.file.name, tipo: a.file.type, tamano: a.file.size, ruta: await leerArchivo(a.file), ...(a.meta || {}) });
        alAvance((i + 1) / lista.length);
      }
      const adj = subidos.length ? { ...subidos[0], ...(subidos.length > 1 ? { otros: subidos.slice(1) } : {}) } : null;
      const m = { id: uid(), channel_id: canalId, user_id: yo.id, bot_nombre: null, parent_id: parentId, texto, archivo: adj, editado: false, en_canal: Boolean(enCanal && parentId), created_at: new Date().toISOString() };
      db.mensajes.push(m);
      emitir({ t: 'msg', tipo: 'INSERT', nuevo: m });
      return { ...m, reacciones: [] };
    },
    async editar(id, texto) {
      const m = db.mensajes.find((x) => x.id === id);
      if (!m || m.user_id !== yo.id) return;
      Object.assign(m, { texto, editado: true });
      emitir({ t: 'msg', tipo: 'UPDATE', nuevo: m });
    },
    async borrar(id) {
      const m = db.mensajes.find((x) => x.id === id);
      if (!m || m.user_id !== yo.id) return;
      const ids = new Set([id, ...db.mensajes.filter((x) => x.parent_id === id).map((x) => x.id)]);
      db.mensajes = db.mensajes.filter((x) => !ids.has(x.id));
      db.reacciones = db.reacciones.filter((r) => !ids.has(r.message_id));
      emitir({ t: 'msg', tipo: 'DELETE', viejo: { id } });
    },
    async reaccionar(messageId, emoji) {
      const i = db.reacciones.findIndex((r) => r.message_id === messageId && r.user_id === yo.id && r.emoji === emoji);
      if (i >= 0) {
        const [r] = db.reacciones.splice(i, 1);
        emitir({ t: 'reac', tipo: 'DELETE', viejo: r });
      } else {
        const r = { message_id: messageId, user_id: yo.id, emoji };
        db.reacciones.push(r);
        emitir({ t: 'reac', tipo: 'INSERT', nuevo: r });
      }
    },
    async marcarLeido(canalId) {
      if (!db.canales.find((c) => c.id === canalId)?.miembros.includes(yo.id)) return;
      db.lecturas[`${canalId}:${yo.id}`] = new Date().toISOString();
      guardar();
    },
    async conversaciones() {
      const res = { noLeidos: {}, ultimo: {}, cerrado: {} };
      for (const c of db.canales.filter((x) => x.miembros.includes(yo.id))) {
        const suyos = db.mensajes.filter((m) => m.channel_id === c.id);
        const desde = db.lecturas[`${c.id}:${yo.id}`] || '';
        res.noLeidos[c.id] = suyos.filter((m) => !m.parent_id && m.user_id !== yo.id && m.created_at > desde).length;
        if (suyos.length) res.ultimo[c.id] = suyos.reduce((a, m) => (m.created_at > a ? m.created_at : a), '');
        if (db.cerrados[`${c.id}:${yo.id}`]) res.cerrado[c.id] = db.cerrados[`${c.id}:${yo.id}`];
      }
      return res;
    },
    async usuariosSlack() { return []; },
    // Menciones sin leer por canal, con la misma regla que el servidor.
    async avisos() {
      const re = new RegExp(`(^|[\\s(])@(${[yo.usuario, 'canal', 'todos', 'aqui'].map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})($|[^a-zA-Z0-9_])`, 'i');
      return db.canales.filter((c) => c.miembros.includes(yo.id) && !c.es_dm).map((c) => {
        const desde = db.lecturas[`${c.id}:${yo.id}`] || '';
        return { channel_id: c.id, directos: 0, menciones: db.mensajes.filter((m) => m.channel_id === c.id && m.user_id !== yo.id && m.created_at > desde && re.test(m.texto || '')).length };
      }).filter((f) => f.menciones);
    },
    // En la demo no hay servidor de avisos; las pruebas automáticas conectan uno local.
    ...(window.__charlaPushPrueba ? {
      async clavePush() { return (await (await fetch(window.__charlaPushPrueba.funcion)).json()).clave; },
      async guardarSuscripcion(s, dispositivo) { await window.__charlaPushPrueba.guardar(s, dispositivo, yo); },
      async quitarSuscripcion(endpoint) { await window.__charlaPushPrueba.quitar?.(endpoint, yo); },
      async probarAviso() { return window.__charlaPushPrueba.probar(yo); },
    } : {}),
    async ultimaFecha() { return db.mensajes.reduce((a, m) => (m.created_at > a ? m.created_at : a), ''); },
    async novedades(desde, tope = 300) {
      db = leer() || db;
      const visibles = new Set(db.canales.filter(puedeVer).map((c) => c.id));
      return db.mensajes.filter((m) => visibles.has(m.channel_id) && m.created_at > desde)
        .sort((a, b) => a.created_at.localeCompare(b.created_at)).slice(0, tope).map(conReacciones);
    },
    async mensaje(id) { const m = db.mensajes.find((x) => x.id === id); return m && puedeVer(buscarCanal(m.channel_id)) ? conReacciones(m) : null; },
    async marcarNoLeido(canalId, desde) { db.lecturas[`${canalId}:${yo.id}`] = new Date(new Date(desde).getTime() - 1).toISOString(); guardar(); },
    async archivosDeCanal(canalId) {
      return db.mensajes.filter((m) => m.channel_id === canalId && m.archivo).sort((a, b) => b.created_at.localeCompare(a.created_at));
    },
    async bots() {
      const visibles = new Set(db.canales.filter(puedeVer).map((c) => c.id)); const mapa = new Map();
      for (const m of db.mensajes.filter((x) => x.bot_nombre && visibles.has(x.channel_id)).sort((a, b) => b.created_at.localeCompare(a.created_at))) {
        if (!mapa.has(m.bot_nombre)) mapa.set(m.bot_nombre, { nombre: m.bot_nombre, ultimo: m.created_at, canales: [] });
        const b = mapa.get(m.bot_nombre); if (!b.canales.includes(m.channel_id)) b.canales.push(m.channel_id);
      }
      return [...mapa.values()];
    },
    async mensajesDeBot(nombre) {
      const visibles = new Set(db.canales.filter(puedeVer).map((c) => c.id));
      return db.mensajes.filter((m) => m.bot_nombre === nombre && visibles.has(m.channel_id)).sort((a, b) => a.created_at.localeCompare(b.created_at)).map(conReacciones);
    },
    // En la demo no hay servidor que lea páginas; las pruebas pueden poner uno de mentira.
    async vistaPrevia(url) { return window.__charlaVistaPrevia ? window.__charlaVistaPrevia(url) : null; },
    // ---------- como Slack: lo mismo que la migración 011, guardado en el navegador ----------
    async version() { return 11; },
    async hilos() {
      const visibles = new Set(db.canales.filter(puedeVer).map((c) => c.id)); db.hilosLeidos ||= {};
      return db.mensajes.filter((p) => !p.parent_id && visibles.has(p.channel_id)).map((p) => {
        const resp = db.mensajes.filter((r) => r.parent_id === p.id).sort((a, b) => a.created_at.localeCompare(b.created_at));
        if (!resp.length || !(p.user_id === yo.id || resp.some((r) => r.user_id === yo.id))) return null;
        const mia = resp.filter((r) => r.user_id === yo.id).pop()?.created_at || '';
        const desde = [db.hilosLeidos[`${p.id}:${yo.id}`] || '', mia].sort().pop();
        const u = resp[resp.length - 1];
        return { ...p, respuestas: resp.length, ultima: u.created_at, ultima_user: u.user_id, ultima_texto: u.texto, sin_leer: resp.filter((r) => r.user_id !== yo.id && r.created_at > desde).length };
      }).filter(Boolean).sort((a, b) => b.ultima.localeCompare(a.ultima));
    },
    async leerHilo(padreId) { db.hilosLeidos ||= {}; db.hilosLeidos[`${padreId}:${yo.id}`] = new Date().toISOString(); guardar(); },
    urlWebhook(token) { return `https://ejemplo.supabase.co/functions/v1/webhook?token=${token}`; },
    async webhooks() { return (db.webhooks ||= []).filter((w) => buscarCanal(w.channel_id).miembros.includes(yo.id)).map((w) => ({ ...w, token: w.creado_por === yo.id ? w.token : null })); },
    async crearWebhook(canalId, nombre, descripcion) {
      const w = { id: uid(), token: uid().replace(/-/g, '') + uid().replace(/-/g, ''), channel_id: canalId, nombre, descripcion, creado_por: yo.id, created_at: new Date().toISOString(), ultimo_uso: null };
      (db.webhooks ||= []).push(w); guardar(); return w.token;
    },
    async borrarWebhook(id) { db.webhooks = (db.webhooks || []).filter((w) => w.id !== id); guardar(); },
    // Para probar una aplicación en la demo: window.__charlaWebhook(token, 'texto')
    __publicar(token, texto) {
      const w = (db.webhooks || []).find((x) => x.token === token); if (!w) throw new Error('Token inválido');
      const m = { id: uid(), channel_id: w.channel_id, user_id: null, bot_nombre: w.nombre, parent_id: null, texto, archivo: null, editado: false, created_at: new Date().toISOString() };
      w.ultimo_uso = m.created_at; db.mensajes.push(m); emitir({ t: 'msg', tipo: 'INSERT', nuevo: m });
    },
    async automatizaciones() { return (db.automatizaciones ||= []).filter((a) => buscarCanal(a.channel_id).miembros.includes(yo.id)); },
    async crearAutomatizacion(canalId, nombre, url, palabra) {
      if (!/^https:\/\/\S+$/.test(url)) throw new Error('La dirección tiene que empezar con https://');
      (db.automatizaciones ||= []).push({ id: uid(), channel_id: canalId, nombre, url, palabra: palabra || '', creado_por: yo.id, created_at: new Date().toISOString() }); guardar();
    },
    async borrarAutomatizacion(id) { db.automatizaciones = (db.automatizaciones || []).filter((a) => a.id !== id || a.creado_por !== yo.id); guardar(); },
    async programados() { return (db.programados ||= []).filter((p) => p.user_id === yo.id).sort((a, b) => a.enviar_en.localeCompare(b.enviar_en)); },
    async programar(canalId, texto, cuando, { repetir = null, parentId = null } = {}) {
      (db.programados ||= []).push({ id: uid(), channel_id: canalId, user_id: yo.id, parent_id: parentId, texto, enviar_en: new Date(cuando).toISOString(), repetir, created_at: new Date().toISOString() }); guardar();
    },
    async borrarProgramado(id) { db.programados = (db.programados || []).filter((p) => p.id !== id); guardar(); },
    // El "reloj" de la demo: publica lo vencido (en el servidor lo hace la base cada minuto).
    __reloj() {
      const ahora = new Date().toISOString();
      for (const p of (db.programados || []).filter((x) => x.user_id === yo?.id && x.enviar_en <= ahora)) {
        const m = { id: uid(), channel_id: p.channel_id, user_id: p.user_id, bot_nombre: null, parent_id: p.parent_id, texto: p.texto, archivo: null, editado: false, created_at: ahora };
        db.mensajes.push(m);
        if (p.repetir) p.enviar_en = new Date(new Date(p.enviar_en).getTime() + (p.repetir === 'semanal' ? 7 : 1) * 864e5).toISOString();
        else db.programados = db.programados.filter((x) => x.id !== p.id);
        emitir({ t: 'msg', tipo: 'INSERT', nuevo: m });
      }
    },
    async buscar(q) {
      const visibles = new Set(db.canales.filter(puedeVer).map((c) => c.id));
      const t = q.toLowerCase();
      return db.mensajes.filter((m) => visibles.has(m.channel_id) && m.texto.toLowerCase().includes(t))
        .sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 50);
    },
    async urlArchivo(archivo) { return archivo.ruta; },
    escribiendo(canalId, parentId) { bc?.postMessage({ t: 'esc', p: { channel_id: canalId, parent_id: parentId, user_id: yo.id } }); },
    async resumir(canalId) {
      await new Promise((r) => setTimeout(r, 700));
      const ult = db.mensajes.filter((m) => m.channel_id === canalId).slice(-6);
      const nom = (m) => db.usuarios.find((u) => u.id === m.user_id)?.nombre || m.bot_nombre || 'Alguien';
      return 'Esto es la demo. Con el servidor conectado, Claude (Haiku) lee los mensajes de las últimas 24 horas y escribe aquí un resumen con decisiones, pendientes y quién quedó a cargo de qué.\n\nLo último del canal:\n'
        + (ult.length ? ult.map((m) => `- ${nom(m)}: ${m.texto.slice(0, 120)}`).join('\n') : '- Todavía no hay mensajes.');
    },
    suscribir(handlers) {
      h = handlers;
      setInterval(() => this.__reloj(), 5000);
      window.__charlaWebhook = (token, texto) => this.__publicar(token, texto);
      bc?.postMessage({ t: 'hola', id: yo.id, responder: true });
      setInterval(() => { bc?.postMessage({ t: 'hola', id: yo.id }); presencia(); }, 10000);
      addEventListener('pagehide', () => bc?.postMessage({ t: 'adios', id: yo.id }));
      presencia();
    },
  };
}
