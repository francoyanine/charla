// Función "vista-previa": lee una página y devuelve su título, descripción e imagen, para
// mostrar la tarjeta del enlace debajo del mensaje (como hace Slack).
//
// Se publica desde el panel de Supabase (Edge Functions → vista-previa → Code) con
// "Verify JWT" ENCENDIDO: solo la llama la app, con la sesión de quien está mirando.
//
//   POST { url }  →  { titulo, descripcion, imagen, sitio, icono }   (o { nada: true })
//
// Solo lee páginas públicas de internet: no sigue direcciones internas ni de la red local.
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'private, max-age=3600' } });

const MAX_BYTES = 400_000;
const cache = new Map<string, { t: number; v: unknown }>();

function esPublica(u: URL): boolean {
  if (!/^https?:$/.test(u.protocol)) return false;
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || !h.includes('.')) return false;
  if (h.includes(':') || h.startsWith('[')) return false; // IPv6 literal
  const ip = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ip) {
    const [a, b] = [Number(ip[1]), Number(ip[2])];
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224) return false;
  }
  return true;
}

const entidades: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const limpiar = (s: string | undefined, tope: number) =>
  (s || '').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&(\w+);/g, (m, n) => entidades[n] ?? m).replace(/\s+/g, ' ').trim().slice(0, tope);

function meta(html: string, ...nombres: string[]): string {
  for (const n of nombres) {
    const re1 = new RegExp(`<meta[^>]+(?:property|name)=["']${n}["'][^>]*content=["']([^"']*)["']`, 'i');
    const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${n}["']`, 'i');
    const m = html.match(re1) || html.match(re2);
    if (m?.[1]) return m[1];
  }
  return '';
}
const absoluta = (ruta: string, base: URL) => { try { const u = new URL(ruta, base); return /^https?:$/.test(u.protocol) ? u.href : ''; } catch { return ''; } };

// Sigue las redirecciones a mano para revisar cada salto.
async function traer(inicial: URL): Promise<{ res: Response; url: URL } | null> {
  let url = inicial;
  for (let i = 0; i < 4; i++) {
    if (!esPublica(url)) return null;
    const res = await fetch(url, {
      redirect: 'manual', signal: AbortSignal.timeout(6000),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CharlaBot/1.0; vista previa de enlaces)', Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'es,en;q=0.8' },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      await res.body?.cancel();
      url = new URL(res.headers.get('location')!, url);
      continue;
    }
    return { res, url };
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Usa POST' }, 405);
  try {
    const { url } = await req.json().catch(() => ({}));
    let u: URL;
    try { u = new URL(String(url)); } catch { return json({ nada: true }); }
    if (!esPublica(u)) return json({ nada: true });

    const guardada = cache.get(u.href);
    if (guardada && Date.now() - guardada.t < 3600_000) return json(guardada.v);

    const r = await traer(u);
    let v: unknown = { nada: true };
    if (r && r.res.ok && /text\/html|application\/xhtml/i.test(r.res.headers.get('content-type') || '')) {
      // Solo el comienzo de la página: ahí están el título y las etiquetas.
      const lector = r.res.body!.getReader(); const trozos: Uint8Array[] = []; let total = 0;
      while (total < MAX_BYTES) { const { done, value } = await lector.read(); if (done) break; trozos.push(value); total += value.length; }
      await lector.cancel().catch(() => {});
      const bytes = new Uint8Array(total); let i = 0; for (const t of trozos) { bytes.set(t.subarray(0, Math.min(t.length, total - i)), i); i += t.length; }
      const html = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      const titulo = limpiar(meta(html, 'og:title', 'twitter:title') || html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1], 200);
      const descripcion = limpiar(meta(html, 'og:description', 'twitter:description', 'description'), 320);
      const imagen = absoluta(limpiar(meta(html, 'og:image:secure_url', 'og:image', 'twitter:image'), 1000), r.url);
      const sitio = limpiar(meta(html, 'og:site_name'), 60) || r.url.hostname.replace(/^www\./, '');
      const ico = html.match(/<link[^>]+rel=["'][^"']*icon[^"']*["'][^>]*href=["']([^"']+)["']/i)?.[1] || html.match(/<link[^>]+href=["']([^"']+)["'][^>]*rel=["'][^"']*icon[^"']*["']/i)?.[1];
      const icono = absoluta(ico || '/favicon.ico', r.url);
      if (titulo) v = { titulo, descripcion, imagen, sitio, icono };
    } else if (r) await r.res.body?.cancel();

    if (cache.size > 500) cache.clear();
    cache.set(u.href, { t: Date.now(), v });
    return json(v);
  } catch {
    return json({ nada: true });
  }
});
