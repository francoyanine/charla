-- Charla 011: lo que faltaba para trabajar como en Slack.
--   1. Respuestas de un hilo que también se publican en el canal.
--   2. Vista "Hilos": los hilos donde participo y cuántas respuestas no leí.
--   3. Aplicaciones (webhooks entrantes) que el equipo crea y borra desde la app.
--   4. Automatizaciones: avisar a otra herramienta (Zapier, Conector, GHL…) cuando
--      se publica un mensaje en un canal.
--   5. Mensajes programados y recurrentes.
--
-- Pegar entero en Supabase → SQL Editor → Run. Se puede correr más de una vez.
-- Solo agrega: no cambia ni borra nada de lo que ya existe. La app publicada funciona
-- igual antes y después; lo nuevo aparece cuando esta migración está corrida.

-- La app pregunta esto para saber qué funciones mostrar.
create or replace function public.charla_version() returns int
language sql immutable as $$ select 11 $$;
revoke execute on function public.charla_version() from public, anon;
grant execute on function public.charla_version() to authenticated;

-- ---------- 1. Respuestas que también van al canal ----------
alter table public.messages add column if not exists en_canal boolean not null default false;

-- ---------- 2. Hilos ----------
create index if not exists messages_respuestas_fecha on public.messages (created_at desc) where parent_id is not null;

create table if not exists public.hilo_lecturas (
  user_id uuid not null references public.profiles (id) on delete cascade,
  parent_id uuid not null references public.messages (id) on delete cascade,
  leido_en timestamptz not null default now(),
  primary key (user_id, parent_id)
);
-- Desde cuándo cuenta cada persona las respuestas sin leer (la primera vez que abre Hilos):
-- así el historial viejo no aparece todo como pendiente.
create table if not exists public.hilo_inicio (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  desde timestamptz not null default now()
);
alter table public.hilo_lecturas enable row level security;  -- sin políticas: solo por las funciones
alter table public.hilo_inicio enable row level security;

create or replace function public.leer_hilo(p_padre uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from messages m where m.id = p_padre and public.puede_ver(m.channel_id)) then return; end if;
  insert into hilo_lecturas (user_id, parent_id, leido_en) values (auth.uid(), p_padre, now())
  on conflict (user_id, parent_id) do update set leido_en = now();
end $$;
revoke execute on function public.leer_hilo(uuid) from public, anon;
grant execute on function public.leer_hilo(uuid) to authenticated;

-- Hilos con actividad en los últimos 45 días donde escribí (el mensaje original o una respuesta).
create or replace function public.mis_hilos()
returns table (id uuid, channel_id uuid, user_id uuid, bot_nombre text, slack_autor text, texto text, archivo jsonb, created_at timestamptz,
               respuestas int, ultima timestamptz, ultima_user uuid, ultima_texto text, sin_leer int)
language plpgsql security definer set search_path = public as $$
declare yo uuid := auth.uid(); v_desde timestamptz;
begin
  if not public.es_del_equipo() then return; end if;
  insert into hilo_inicio (user_id) values (yo) on conflict do nothing;
  select h.desde into v_desde from hilo_inicio h where h.user_id = yo;
  return query
  with recientes as (
    select r.parent_id, r.user_id, r.created_at from messages r
     where r.parent_id is not null and r.created_at > now() - interval '45 days'
  ), mios as (
    select distinct x.parent_id as pid from recientes x join messages p on p.id = x.parent_id
     where (x.user_id = yo or p.user_id = yo) and public.puede_ver(p.channel_id)
  )
  select p.id, p.channel_id, p.user_id, p.bot_nombre, p.slack_autor, p.texto, p.archivo, p.created_at,
         (select count(*)::int from messages r where r.parent_id = p.id),
         u.created_at, u.user_id, u.texto,
         (select count(*)::int from messages r
           where r.parent_id = p.id and r.user_id is distinct from yo
             and r.created_at > greatest(v_desde,
                   coalesce((select l.leido_en from hilo_lecturas l where l.user_id = yo and l.parent_id = p.id), '-infinity'),
                   coalesce((select max(r2.created_at) from messages r2 where r2.parent_id = p.id and r2.user_id = yo), '-infinity')))
    from mios join messages p on p.id = mios.pid
    join lateral (select r.created_at, r.user_id, r.texto from messages r where r.parent_id = p.id order by r.created_at desc limit 1) u on true
   order by u.created_at desc
   limit 60;
end $$;
revoke execute on function public.mis_hilos() from public, anon;
grant execute on function public.mis_hilos() to authenticated;

-- ---------- 3. Aplicaciones: webhooks entrantes administrables ----------
alter table public.webhooks add column if not exists id uuid not null default gen_random_uuid();
alter table public.webhooks add column if not exists descripcion text not null default '';
alter table public.webhooks add column if not exists creado_por uuid references public.profiles (id) on delete set null;
alter table public.webhooks add column if not exists ultimo_uso timestamptz;
create unique index if not exists webhooks_id on public.webhooks (id);

-- Crea una aplicación que publica en una conversación donde estoy. Devuelve su clave.
create or replace function public.crear_webhook(p_canal uuid, p_nombre text, p_descripcion text default '') returns text
language plpgsql security definer set search_path = public as $$
declare n text := btrim(coalesce(p_nombre, '')); t text;
begin
  if not public.es_del_equipo() or not public.es_miembro(p_canal) then raise exception 'Solo puedes conectar aplicaciones a conversaciones donde estás.'; end if;
  if length(n) < 2 or length(n) > 40 then raise exception 'El nombre de la aplicación debe tener entre 2 y 40 letras.'; end if;
  insert into webhooks (channel_id, nombre, descripcion, creado_por)
  values (p_canal, n, left(coalesce(p_descripcion, ''), 200), auth.uid()) returning token into t;
  return t;
end $$;

-- Las aplicaciones de las conversaciones donde estoy. La clave solo la ve quien la creó.
create or replace function public.mis_webhooks()
returns table (id uuid, nombre text, descripcion text, channel_id uuid, creado_por uuid, created_at timestamptz, ultimo_uso timestamptz, token text)
language sql stable security definer set search_path = public as $$
  select w.id, w.nombre, w.descripcion, w.channel_id, w.creado_por, w.created_at, w.ultimo_uso,
         case when w.creado_por = auth.uid() then w.token end
    from webhooks w
   where public.es_del_equipo() and public.es_miembro(w.channel_id)
   order by w.nombre, w.created_at
$$;

create or replace function public.borrar_webhook(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from webhooks w where w.id = p_id and w.creado_por = auth.uid();
  if not found then raise exception 'Solo quien conectó la aplicación puede desconectarla.'; end if;
end $$;

revoke execute on function public.crear_webhook(uuid, text, text), public.mis_webhooks(), public.borrar_webhook(uuid) from public, anon;
grant execute on function public.crear_webhook(uuid, text, text), public.mis_webhooks(), public.borrar_webhook(uuid) to authenticated;

-- ---------- 4. Automatizaciones: avisar afuera cuando se publica en un canal ----------
create table if not exists public.automatizaciones (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.channels (id) on delete cascade,
  nombre text not null check (length(btrim(nombre)) between 2 and 60),
  url text not null check (url ~ '^https://[^\s]+$' and length(url) <= 600),
  palabra text not null default '' check (length(palabra) <= 80),
  creado_por uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists automatizaciones_canal on public.automatizaciones (channel_id);
alter table public.automatizaciones enable row level security;
drop policy if exists "ver automatizaciones" on public.automatizaciones;
drop policy if exists "crear automatizaciones" on public.automatizaciones;
drop policy if exists "borrar automatizaciones" on public.automatizaciones;
create policy "ver automatizaciones" on public.automatizaciones for select to authenticated
  using (public.es_del_equipo() and public.es_miembro(channel_id));
create policy "crear automatizaciones" on public.automatizaciones for insert to authenticated
  with check (creado_por = auth.uid() and public.es_del_equipo() and public.es_miembro(channel_id));
create policy "borrar automatizaciones" on public.automatizaciones for delete to authenticated
  using (creado_por = auth.uid());
grant select, insert, delete on public.automatizaciones to authenticated;

-- Por cada mensaje de una persona (los de aplicaciones no, para no hacer bucles) se llama a
-- las direcciones conectadas a ese canal. Si la llamada falla, el mensaje se publica igual.
create or replace function public._automatizar() returns trigger
language plpgsql security definer set search_path = public as $$
declare a record; cuerpo jsonb;
begin
  if new.bot_nombre is not null or new.user_id is null or new.slack_id is not null then return new; end if;
  if not exists (select 1 from automatizaciones where channel_id = new.channel_id) then return new; end if;
  if to_regproc('net.http_post') is null then return new; end if;
  select jsonb_build_object(
    'canal', c.nombre, 'canal_id', c.id, 'autor', p.nombre, 'autor_email', p.email,
    'texto', new.texto, 'mensaje_id', new.id, 'hilo_id', new.parent_id, 'fecha', new.created_at,
    'tiene_archivo', new.archivo is not null,
    'enlace', 'https://francoyanine.github.io/charla/?m=' || new.id)
    into cuerpo
    from channels c left join profiles p on p.id = new.user_id where c.id = new.channel_id;
  for a in select * from automatizaciones where channel_id = new.channel_id
              and (palabra = '' or new.texto ilike '%' || replace(replace(palabra, '%', '\%'), '_', '\_') || '%') loop
    begin
      perform net.http_post(url := a.url, body := cuerpo || jsonb_build_object('automatizacion', a.nombre),
                            headers := '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds := 5000);
    exception when others then null;
    end;
  end loop;
  return new;
end $$;
drop trigger if exists al_insertar_mensaje_automatizar on public.messages;
create trigger al_insertar_mensaje_automatizar after insert on public.messages
for each row execute function public._automatizar();

-- ---------- 5. Mensajes programados y recurrentes ----------
create table if not exists public.programados (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.channels (id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  parent_id uuid references public.messages (id) on delete cascade,
  texto text not null check (length(btrim(texto)) between 1 and 8000),
  enviar_en timestamptz not null,
  repetir text check (repetir in ('diario', 'laborables', 'semanal', 'mensual')),
  created_at timestamptz not null default now()
);
create index if not exists programados_fecha on public.programados (enviar_en);
alter table public.programados enable row level security;
drop policy if exists "ver mis programados" on public.programados;
drop policy if exists "programar" on public.programados;
drop policy if exists "borrar mis programados" on public.programados;
create policy "ver mis programados" on public.programados for select to authenticated using (user_id = auth.uid());
create policy "programar" on public.programados for insert to authenticated
  with check (user_id = auth.uid() and public.es_del_equipo() and public.es_miembro(channel_id) and enviar_en > now() - interval '1 minute');
create policy "borrar mis programados" on public.programados for delete to authenticated using (user_id = auth.uid());
grant select, insert, delete on public.programados to authenticated;

-- Publica lo que ya venció. Lo llama el reloj de la base de datos cada minuto.
create or replace function public.enviar_programados() returns int
language plpgsql security definer set search_path = public as $$
declare p record; n int := 0; sig timestamptz;
begin
  for p in select * from programados where enviar_en <= now() order by enviar_en limit 100 for update skip locked loop
    if exists (select 1 from channel_members m where m.channel_id = p.channel_id and m.user_id = p.user_id) then
      insert into messages (channel_id, user_id, parent_id, texto) values (p.channel_id, p.user_id, p.parent_id, p.texto);
      n := n + 1;
    end if;
    if p.repetir is null then
      delete from programados where id = p.id;
    else
      sig := p.enviar_en;
      loop
        sig := sig + case p.repetir when 'semanal' then interval '7 days' when 'mensual' then interval '1 month' else interval '1 day' end;
        -- "laborables": se salta sábado y domingo (hora de Bogotá, donde trabaja el equipo).
        continue when p.repetir = 'laborables' and extract(isodow from sig at time zone 'America/Bogota') in (6, 7);
        exit when sig > now();
      end loop;
      update programados set enviar_en = sig where id = p.id;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function public.enviar_programados() from public, anon, authenticated;

-- El reloj (pg_cron). Si en este proyecto no se puede activar, lo demás queda igual y el
-- resultado de esta consulta lo dice.
do $$
begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'charla-programados';
  perform cron.schedule('charla-programados', '* * * * *', 'select public.enviar_programados()');
exception when others then
  raise notice 'No se pudo activar el reloj de mensajes programados: %', sqlerrm;
end $$;

-- Tiempo real para lo nuevo (la app se entera sola de los cambios).
do $$
begin
  alter publication supabase_realtime add table public.programados;
exception when others then null;
end $$;

select 'Charla 011 lista' as estado,
       (select count(*) from public.webhooks) as aplicaciones,
       exists (select 1 from pg_extension where extname = 'pg_cron') as reloj_activo,
       to_regproc('net.http_post') is not null as puede_avisar_afuera;
