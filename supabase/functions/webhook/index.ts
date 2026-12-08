// Función "webhook": publica en una conversación de Charla desde afuera (Zapier, GoHighLevel,
// GitHub Actions, scripts), con archivos adjuntos. La clave del webhook decide dónde se
// publica y con qué nombre de aplicación (tabla webhooks; se crean desde la app, en
// Automatizaciones, o por SQL).
//
// Se publica desde el panel de Supabase con "Verify JWT" APAGADO: así sirve la misma
// dirección que se pega en cualquier herramienta, igual que un webhook entrante de Slack.
//
//   POST {SUPABASE_URL}/functions/v1/webhook?token=<clave>
//   body (JSON): { texto }  o, con el formato de Slack, { text, blocks?, attachments? }
//                { adjuntos?: [{ nombre, tipo, base64, titulo? }] }
//   La clave también puede ir en el cuerpo ({ token }), como antes.
//
// Publica el texto y, si hay adjuntos, un mensaje por archivo. Los archivos van al bucket
// privado "archivos".
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const LIMITE = 25 * 1024 * 1024;
const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { 'Content-Type': 'application/json' } });

// Texto de un mensaje con el formato de Slack (text + blocks + attachments).
function textoDeSlack(c: Record<string, unknown>): string {
  const partes: string[] = [];
  const agregar = (t: unknown) => { if (typeof t === 'string' && t.trim() && !partes.includes(t.trim())) partes.push(t.trim()); };
  agregar(c.texto ?? c.text);
  for (const b of (Array.isArray(c.blocks) ? c.blocks : []) as Record<string, any>[]) {
    if (b?.type === 'header') agregar(b.text?.text ? `*${b.text.text}*` : '');
    else if (b?.type === 'section') { agregar(b.text?.text); for (const f of b.fields ?? []) agregar(f?.text); }
    else if (b?.type === 'context') agregar((b.elements ?? []).map((e: any) => e?.text).filter(Boolean).join(' · '));
    else if (b?.type === 'divider') partes.push('———');
  }
  for (const a of (Array.isArray(c.attachments) ? c.attachments : []) as Record<string, any>[]) {
    agregar(a?.pretext);
    agregar(a?.title ? (a.title_link ? `<${a.title_link}|${a.title}>` : `*${a.title}*`) : '');
    agregar(a?.text);
    for (const f of a?.fields ?? []) agregar(f?.title ? `*${f.title}:* ${f.value ?? ''}` : f?.value);
  }
  return partes.join('\n');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type' } });
  if (req.method !== 'POST') return json({ error: 'Usa POST' }, 405);
  try {
    // Slack acepta JSON directo o un formulario con el campo "payload": se aceptan los dos.
    const crudo = await req.text();
    let cuerpo: Record<string, unknown> = {};
    try { cuerpo = JSON.parse(crudo); } catch {
      const p = new URLSearchParams(crudo).get('payload');
      if (p) { try { cuerpo = JSON.parse(p); } catch { /* queda vacío */ } } else if (crudo.trim()) cuerpo = { texto: crudo };
    }
    const token = new URL(req.url).searchParams.get('token') ?? cuerpo.token;
    const texto = textoDeSlack(cuerpo);
    const adjuntos = (Array.isArray(cuerpo.adjuntos) ? cuerpo.adjuntos : []) as Record<string, string>[];
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    const { data: w } = await sb.from('webhooks').select('channel_id, nombre').eq('token', String(token ?? '')).maybeSingle();
    if (!w) return json({ error: 'Token inválido' }, 401);
    if (!texto && !adjuntos.length) return json({ error: 'Falta el texto (campo "texto" o "text")' }, 400);
    // Para la lista de aplicaciones de la app; si la columna aún no existe, no pasa nada.
    sb.from('webhooks').update({ ultimo_uso: new Date().toISOString() }).eq('token', String(token)).then(() => {}, () => {});

    const ids: string[] = [];
    const insertar = async (fila: Record<string, unknown>) => {
      const { data, error } = await sb.from('messages')
        .insert({ channel_id: w.channel_id, bot_nombre: w.nombre, ...fila }).select('id').single();
      if (error) throw new Error(error.message);
      ids.push(data.id);
    };

    if (texto) await insertar({ texto: texto.slice(0, 8000) });

    for (const a of adjuntos) {
      const bytes = Uint8Array.from(atob(a.base64), (c) => c.charCodeAt(0));
      if (bytes.length > LIMITE) throw new Error(`${a.nombre} pesa más de 25 MB`);
      const limpio = String(a.nombre).normalize('NFD').replace(/[^\w.-]+/g, '_');
      const ruta = `${w.channel_id}/${crypto.randomUUID()}-${limpio}`;
      const tipo = a.tipo || 'application/octet-stream';
      const { error } = await sb.storage.from('archivos').upload(ruta, bytes, { contentType: tipo });
      if (error) throw new Error(`No se pudo subir ${a.nombre}: ${error.message}`);
      await insertar({ texto: a.titulo ?? '', archivo: { nombre: a.nombre, tipo, tamano: bytes.length, ruta } });
    }

    return json({ ok: true, mensajes: ids.length });
  } catch (e) {
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
