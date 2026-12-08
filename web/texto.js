// Texto de los mensajes: formato como el de Slack (negrita, cursiva, tachado, código,
// citas, listas), enlaces en todas sus formas, menciones y canales.
// Son funciones puras: reciben el texto y un contexto, devuelven HTML seguro.

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
// Dirección de un mensaje de Charla: …/charla/?m=<id del mensaje>
const RE_MSG = new RegExp(`[?&#]m=(${UUID})`, 'i');
// Una dirección termina antes de la puntuación que cierra la frase.
const RE_URL = /(?:https?:\/\/|www\.)[^\s<>]+[^\s<>.,;:!?)\]'"»*_~]/gi;
const RE_CORREO = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;

const conProtocolo = (u) => (/^https?:\/\//i.test(u) ? u : `https://${u}`);
// Solo http(s) y mailto: nada de javascript: ni data:.
export function urlSegura(u) {
  const limpio = String(u || '').trim().replace(/&amp;/g, '&');
  if (/^mailto:[^\s]+$/i.test(limpio)) return limpio;
  try { const x = new URL(conProtocolo(limpio)); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; }
}
export const idDeMensaje = (url) => (String(url).match(RE_MSG) || [])[1]?.toLowerCase() || null;

// Dirección corta para mostrar: sin protocolo y recortada, como hace Slack con las largas.
function etiquetaUrl(u) {
  const t = u.replace(/&amp;/g, '&');
  return esc(t.length > 90 ? `${t.slice(0, 70)}…${t.slice(-12)}` : t);
}

function htmlEnlace(url, etiqueta, ctx) {
  const segura = urlSegura(url);
  if (!segura) return etiqueta ?? esc(url);
  const msg = ctx.esCharla?.(segura) ? idDeMensaje(segura) : null;
  if (msg) return `<a class="enlace-msg" href="${esc(segura)}" data-msg="${msg}">${etiqueta ?? 'Ver mensaje'}</a>`;
  return `<a href="${esc(segura)}" target="_blank" rel="noopener noreferrer">${etiqueta ?? etiquetaUrl(url)}</a>`;
}

// Negrita, cursiva y tachado dentro de una línea ya escapada.
function enLinea(s) {
  return s.replace(/(^|[\s(>])\*([^*\n]+)\*(?=$|[\s).,!?:;<])/g, '$1<strong>$2</strong>')
    .replace(/(^|[\s(>])_([^_\n]+)_(?=$|[\s).,!?:;<])/g, '$1<em>$2</em>')
    .replace(/(^|[\s(>])~([^~\n]+)~(?=$|[\s).,!?:;<])/g, '$1<del>$2</del>');
}

/**
 * ctx: { yoId, usuarioPorHandle(h) -> {id}, canalPorNombre(n) -> {id}, grupos: ['canal', …], esCharla(url) }
 */
export function formato(t, ctx = {}) {
  let s = esc(t);
  const guardados = [];
  const guardar = (html) => `\u0000${guardados.push(html) - 1}\u0000`;

  s = s.replace(/```([\s\S]*?)```/g, (_, c) => guardar(`<pre>${c.replace(/^\n|\n$/g, '')}</pre>`));
  s = s.replace(/`([^`\n]+)`/g, (_, c) => guardar(`<code>${c}</code>`));
  // <https://…|texto> (así llegan los mensajes de Slack y de sus webhooks) y <https://…>
  s = s.replace(/&lt;((?:https?:\/\/|mailto:)[^|\s]+?)(?:\|([^\n]+?))?&gt;/g, (m, u, txt) => (urlSegura(u) ? guardar(htmlEnlace(u, txt ? enLinea(txt) : null, ctx)) : m));
  // [texto](https://…)
  s = s.replace(/\[([^\]\n]+)\]\(((?:https?:\/\/|www\.|mailto:)[^\s)]+)\)/g, (m, txt, u) => (urlSegura(u) ? guardar(htmlEnlace(u, enLinea(txt), ctx)) : m));
  s = s.replace(RE_URL, (u) => guardar(htmlEnlace(u, null, ctx)));
  s = s.replace(RE_CORREO, (c) => guardar(`<a href="mailto:${c}">${c}</a>`));

  s = enLinea(s);

  s = s.replace(/(^|[\s(])@([a-z0-9._-]+)/gi, (m, pre, h) => {
    const k = h.toLowerCase();
    const u = ctx.usuarioPorHandle?.(k);
    const grupo = (ctx.grupos || []).includes(k);
    if (!u && !grupo) return m;
    const mia = grupo || u?.id === ctx.yoId;
    return `${pre}<span class="mencion${mia ? ' mia' : ''}"${u ? ` data-persona="${esc(u.id)}"` : ''}>@${h}</span>`;
  });
  s = s.replace(/(^|[\s(])#([a-z0-9][a-z0-9_-]*)/gi, (m, pre, n) => {
    const c = ctx.canalPorNombre?.(n.toLowerCase());
    return c ? `${pre}<a class="mencion canal" data-ir-canal="${esc(c.id)}">#${n}</a>` : m;
  });

  // Bloques: citas (> texto) y listas (•, -, 1.) agrupan las líneas seguidas.
  const lineas = s.split('\n');
  let html = ''; let abierto = null;
  const cerrar = () => { if (abierto) { html += `</${abierto}>`; abierto = null; } };
  lineas.forEach((l, i) => {
    let tipo = null; let cuerpo = l; let m;
    if ((m = l.match(/^&gt; ?(.*)$/))) { tipo = 'blockquote'; cuerpo = m[1]; }
    else if ((m = l.match(/^\s*(?:•|-|\*) (.*)$/))) { tipo = 'ul'; cuerpo = m[1]; }
    else if ((m = l.match(/^\s*\d{1,3}[.)] (.*)$/))) { tipo = 'ol'; cuerpo = m[1]; }
    if (tipo !== abierto) {
      cerrar();
      if (tipo) { html += `<${tipo}>`; abierto = tipo; }
    }
    if (tipo === 'ul' || tipo === 'ol') html += `<li>${cuerpo}</li>`;
    else if (tipo === 'blockquote') html += `${cuerpo}<br>`;
    else html += cuerpo + (i < lineas.length - 1 && !/^\u0000\d+\u0000$/.test(l) ? '<br>' : '');
  });
  cerrar();
  html = html.replace(/<br><(blockquote|ul|ol)>/g, '<$1>').replace(/<br><\/blockquote>/g, '</blockquote>');
  return html.replace(/\u0000(\d+)\u0000/g, (_, i) => guardados[i]);
}

// Direcciones del texto (sin las que van dentro de código), en orden y sin repetir.
export function enlacesDe(t) {
  const limpio = String(t || '').replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]+`/g, ' ');
  const vistos = new Set(); const res = [];
  for (const m of limpio.matchAll(RE_URL)) {
    const u = urlSegura(m[0].replace(/\|.*$/, '').replace(/[>)\]]+$/, ''));
    if (u && !vistos.has(u)) { vistos.add(u); res.push(u); }
  }
  return res;
}

// Mensaje de solo emojis (hasta 3): Slack los muestra grandes.
export function soloEmojis(t) {
  const s = String(t || '').trim();
  if (!s || s.length > 40) return false;
  const partes = s.match(/\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}])*|[\u{1F1E6}-\u{1F1FF}]{2}/gu) || [];
  return partes.length > 0 && partes.length <= 3 && partes.join('') === s.replace(/\s+/g, '');
}

// Qué mostrar de una dirección conocida sin preguntarle a nadie: video de YouTube,
// Vimeo o Loom (se reproducen dentro de Charla) o una imagen directa.
export function incrustable(url) {
  let u; try { u = new URL(url); } catch { return null; }
  const h = u.hostname.replace(/^www\.|^m\./, '');
  let m;
  if (h === 'youtu.be' && (m = u.pathname.match(/^\/([\w-]{11})/))) return yt(m[1], u);
  if (h === 'youtube.com') {
    if (u.pathname === '/watch' && /^[\w-]{11}$/.test(u.searchParams.get('v') || '')) return yt(u.searchParams.get('v'), u);
    if ((m = u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{11})/))) return yt(m[1], u);
  }
  if (h === 'loom.com' && (m = u.pathname.match(/^\/share\/([0-9a-f]{32})/))) return { tipo: 'video', sitio: 'Loom', marco: `https://www.loom.com/embed/${m[1]}`, miniatura: `https://cdn.loom.com/sessions/thumbnails/${m[1]}-with-play.gif` };
  if (h === 'vimeo.com' && (m = u.pathname.match(/^\/(\d{6,})/))) return { tipo: 'video', sitio: 'Vimeo', marco: `https://player.vimeo.com/video/${m[1]}?autoplay=1` };
  if (/\.(png|jpe?g|gif|webp|avif)$/i.test(u.pathname)) return { tipo: 'imagen', src: u.href };
  return null;
}
function yt(id, u) {
  const t = parseInt(u.searchParams.get('t') || u.searchParams.get('start') || '0', 10) || 0;
  return { tipo: 'video', sitio: 'YouTube', marco: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1${t ? `&start=${t}` : ''}`, miniatura: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` };
}
