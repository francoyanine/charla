// Ensayo de la migración 011 (como Slack) en un Postgres en memoria (PGlite). No toca Supabase.
//   npm install   (una vez, en esta carpeta)   ·   node sql.test.mjs
import { readFileSync } from 'node:fs';
import { crearBase } from '../notificaciones/base.mjs';
let ok = 0, mal = 0;
function prueba(nombre, cond, detalle = '') { if (cond) ok++; else { mal++; console.log('  ✗', nombre, detalle); } }
async function falla(nombre, f, patron) { try { await f(); mal++; console.log('  ✗', nombre, '(no falló)'); } catch (e) { prueba(nombre, !patron || patron.test(e.message), e.message); } }
const sql = (f) => readFileSync(new URL(`../../supabase/migraciones/${f}`, import.meta.url), 'utf8');

const { db, u, c, como, mensaje, una } = await crearBase();
await db.exec(sql('004_barra_lateral.sql'));
await db.exec(sql('007_avisos_con_miembros.sql'));
// Antes de la 011 la app pregunta la versión y la función no existe.
await falla('sin la 011 no hay versión', () => como('ana', 'select charla_version()'), /does not exist/);
await db.exec(sql('011_como_slack.sql'));
await db.exec(sql('011_como_slack.sql')); // dos veces: no rompe ni duplica
prueba('versión 11', (await como('ana', 'select charla_version() v'))[0].v === 11);
await falla('anon no ve la versión', () => como('anon', 'select charla_version()'), /permission denied/);
for (const k of ['ana', 'beto', 'caro', 'dani']) await db.query(`insert into channel_members (channel_id, user_id) values ($1, $2) on conflict do nothing`, [c.general, u[k]]);

// --- 1. Respuesta que también va al canal
const raiz = await mensaje('ana', 'general', 'Tema del lunes');
const r1 = (await como('beto', `insert into messages (channel_id, user_id, parent_id, texto, en_canal) values ($1, $2, $3, 'respondo y aviso al canal', true) returning id, en_canal`, [c.general, u.beto, raiz]))[0];
prueba('la respuesta guarda en_canal', r1.en_canal === true);
prueba('por defecto en_canal es falso', (await una(`select en_canal from messages where id = $1`, [raiz])).en_canal === false);

// --- 2. Hilos
await db.query(`update hilo_inicio set desde = now() - interval '1 hour'`);
let h = await como('ana', 'select * from mis_hilos()');
await db.query(`update hilo_inicio set desde = now() - interval '1 hour'`);
h = await como('ana', 'select * from mis_hilos()');
prueba('ana ve su hilo con 1 respuesta sin leer', h.length === 1 && h[0].id === raiz && h[0].respuestas === 1 && h[0].sin_leer === 1, JSON.stringify(h));
prueba('beto ve el hilo donde respondió, sin pendientes', (await como('beto', 'select * from mis_hilos()')).some((x) => x.id === raiz && x.sin_leer === 0));
prueba('caro no participó: no lo ve', (await como('caro', 'select * from mis_hilos()')).length === 0);
await como('ana', 'select leer_hilo($1)', [raiz]);
prueba('al leerlo queda en 0', (await como('ana', 'select * from mis_hilos()'))[0].sin_leer === 0);
await mensaje('caro', 'general', 'otra respuesta', { parent_id: raiz });
prueba('una respuesta nueva vuelve a contar', (await como('ana', 'select * from mis_hilos()'))[0].sin_leer === 1);
prueba('y a beto también le cuenta', (await como('beto', 'select * from mis_hilos()'))[0].sin_leer === 1);
const privado = await mensaje('ana', 'equipo', 'hilo privado');
await mensaje('beto', 'equipo', 'resp', { parent_id: privado });
await como('caro', 'select leer_hilo($1)', [privado]);
prueba('no se puede marcar leído un hilo que no veo', (await una(`select count(*)::int n from hilo_lecturas where parent_id = $1`, [privado])).n === 0);
await falla('nadie lee las lecturas de otros', async () => { const f = await como('beto', 'select * from hilo_lecturas'); if (!f.length) throw new Error('permission denied (vacío)'); }, /permission|vacío/);

// --- 3. Aplicaciones (webhooks)
await falla('caro no puede conectar una app a un canal privado donde no está', () => como('caro', `select crear_webhook($1, 'Espía')`, [c.equipo]), /donde estás/);
await falla('nombre muy corto', () => como('ana', `select crear_webhook($1, 'x')`, [c.equipo]), /entre 2 y 40/);
const tok = (await como('ana', `select crear_webhook($1, 'Reportes', 'Reporte diario') t`, [c.equipo]))[0].t;
prueba('devuelve una clave larga', typeof tok === 'string' && tok.length >= 32);
const wa = await como('ana', 'select * from mis_webhooks()');
const wb = await como('beto', 'select * from mis_webhooks()');
prueba('ana ve su clave', wa.find((x) => x.nombre === 'Reportes')?.token === tok);
prueba('beto ve la app pero no la clave', wb.some((x) => x.nombre === 'Reportes' && x.token === null));
prueba('caro no ve apps de un canal donde no está', !(await como('caro', 'select * from mis_webhooks()')).some((x) => x.nombre === 'Reportes'));
await falla('la tabla sigue cerrada', async () => { const f = await como('ana', 'select token from webhooks'); if (!f.length) throw new Error('permission denied (vacío)'); }, /permission|vacío/);
const mid = (await como('anon', `select publicar($1, 'hola desde afuera') id`, [tok]))[0].id;
prueba('la clave publica como aplicación', (await una('select bot_nombre from messages where id = $1', [mid])).bot_nombre === 'Reportes');
await falla('beto no puede desconectar la app de ana', () => como('beto', 'select borrar_webhook($1)', [wa.find((x) => x.nombre === 'Reportes').id]), /quien conectó/);
await como('ana', 'select borrar_webhook($1)', [wa.find((x) => x.nombre === 'Reportes').id]);
await falla('la clave borrada ya no publica', () => como('anon', `select publicar($1, 'x')`, [tok]), /inválido/);

// --- 4. Automatizaciones salientes
await falla('solo https', () => como('ana', `insert into automatizaciones (channel_id, nombre, url) values ($1, 'Zap', 'http://x.com/h')`, [c.equipo]), /check/);
await falla('caro no puede automatizar un canal ajeno', () => como('caro', `insert into automatizaciones (channel_id, nombre, url) values ($1, 'Zap', 'https://hooks.zapier.com/x')`, [c.equipo]), /row-level security/);
await como('ana', `insert into automatizaciones (channel_id, nombre, url) values ($1, 'Todo a Zapier', 'https://hooks.zapier.com/todo')`, [c.equipo]);
await como('ana', `insert into automatizaciones (channel_id, nombre, url, palabra) values ($1, 'Solo urgentes', 'https://hooks.zapier.com/urgente', 'URGENTE')`, [c.equipo]);
await db.exec('delete from net.llamadas');
const m1 = (await como('beto', `insert into messages (channel_id, user_id, texto) values ($1, $2, 'cierre del día') returning id`, [c.equipo, u.beto]))[0].id;
let ll = (await db.query(`select url, body from net.llamadas where url like '%zapier%' order by url`)).rows;
prueba('avisa a la dirección general', ll.length === 1 && ll[0].url.endsWith('/todo') && ll[0].body.texto === 'cierre del día' && ll[0].body.autor === 'Beto Paz' && ll[0].body.canal === 'equipo' && ll[0].body.enlace.endsWith(m1), JSON.stringify(ll));
await como('beto', `insert into messages (channel_id, user_id, texto) values ($1, $2, 'esto es urgente ya')`, [c.equipo, u.beto]);
ll = (await db.query(`select url from net.llamadas where url like '%zapier%'`)).rows;
prueba('con la palabra avisa a las dos', ll.length === 3, JSON.stringify(ll));
await db.exec('delete from net.llamadas');
await mensaje(null, 'equipo', 'soy un bot', { bot_nombre: 'CRM' });
prueba('los mensajes de aplicaciones no disparan (sin bucles)', (await db.query(`select 1 from net.llamadas where url like '%zapier%'`)).rows.length === 0);
prueba('beto ve las automatizaciones del canal', (await como('beto', 'select * from automatizaciones')).length === 2);
prueba('caro no', (await como('caro', 'select * from automatizaciones')).length === 0);
await como('beto', 'delete from automatizaciones');
prueba('solo quien la creó la borra', (await una('select count(*)::int n from automatizaciones')).n === 2);

// --- 5. Mensajes programados
await falla('no se programa en un canal donde no estoy', () => como('caro', `insert into programados (channel_id, texto, enviar_en) values ($1, 'x', now() + interval '1 hour')`, [c.equipo]), /row-level security/);
await falla('no se programa a nombre de otro', () => como('beto', `insert into programados (channel_id, user_id, texto, enviar_en) values ($1, $2, 'x', now() + interval '1 hour')`, [c.equipo, u.ana]), /row-level security/);
await como('ana', `insert into programados (channel_id, texto, enviar_en) values ($1, 'recordatorio de una vez', now() + interval '1 hour')`, [c.equipo]);
await como('ana', `insert into programados (channel_id, texto, enviar_en, repetir) values ($1, 'reporte diario', now() + interval '1 hour', 'diario')`, [c.equipo]);
prueba('ana ve sus 2 programados', (await como('ana', 'select * from programados')).length === 2);
prueba('beto no ve los de ana', (await como('beto', 'select * from programados')).length === 0);
prueba('todavía no toca enviar', (await una('select enviar_programados() n')).n === 0);
await db.exec(`update programados set enviar_en = now() - interval '3 days 5 minutes'`);
prueba('envía los vencidos', (await una('select enviar_programados() n')).n === 2);
prueba('quedan publicados a nombre de ana', (await una(`select count(*)::int n from messages where user_id = $1 and texto in ('recordatorio de una vez', 'reporte diario')`, [u.ana])).n === 2);
const queda = (await db.query('select texto, enviar_en > now() futuro, enviar_en < now() + interval \'1 day\' pronto from programados')).rows;
prueba('el de una vez se borra y el diario queda para la próxima', queda.length === 1 && queda[0].texto === 'reporte diario' && queda[0].futuro && queda[0].pronto, JSON.stringify(queda));
prueba('no se repite el envío', (await una('select enviar_programados() n')).n === 0);
await falla('una persona no puede forzar el envío', () => como('ana', 'select enviar_programados()'), /permission denied/);
await db.exec(`update programados set repetir = 'laborables', enviar_en = '2026-12-11 14:00:00+00'`); // viernes
await db.exec('select enviar_programados()');
const sig = (await una(`select extract(isodow from enviar_en at time zone 'America/Bogota')::int d from programados`)).d;
prueba('laborables no cae en fin de semana', sig >= 1 && sig <= 5, String(sig));
await db.query(`delete from channel_members where channel_id = $1 and user_id = $2`, [c.equipo, u.ana]);
await db.exec(`update programados set repetir = null, enviar_en = now() - interval '1 minute'`);
prueba('si ya no estoy en el canal no se publica', (await una('select enviar_programados() n')).n === 0);

console.log(mal ? `\n${mal} FALLAS (${ok} bien)` : `TODO OK (${ok} pruebas)`);
process.exit(mal ? 1 : 0);
