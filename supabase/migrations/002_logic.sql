-- NF Performance: reglas de negocio en el servidor.
-- Los clientes NO pueden escribir directamente en reservas, citas, bonos ni lista de espera:
-- solo a través de estas funciones, que comprueban cupo, plazas, horarios y permisos.

-- ---------- utilidades ----------
create function app_tz() returns text language sql stable set search_path = public as
$$ select coalesce((select timezone from settings where id = 1), 'Europe/Madrid') $$;

create function starts_at(d date, t text) returns timestamptz language sql stable set search_path = public as
$$ select (d + t::time) at time zone app_tz() $$;

create function local_today() returns date language sql stable set search_path = public as
$$ select (now() at time zone app_tz())::date $$;

create function hhmm_to_min(t text) returns int language sql immutable as
$$ select split_part(t, ':', 1)::int * 60 + split_part(t, ':', 2)::int $$;

create function is_admin() returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from profiles where id = auth.uid() and role = 'admin' and active) $$;

create function is_member() returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from profiles where id = auth.uid() and active) $$;

-- ¿Existe ya alguna administradora? (lo usa la pantalla de primer arranque)
create function has_admin() returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from profiles where role = 'admin') $$;

create function notify(p_user uuid, p_title text, p_body text) returns void language sql security definer set search_path = public as
$$ insert into notifications (user_id, title, body) values (p_user, p_title, p_body) $$;

create function fmt_when(d date, t text) returns text language sql immutable as
$$ select to_char(d, 'DD/MM') || ' a las ' || t $$;

-- Usuario sobre el que se actúa: uno mismo, u otro si quien llama es administradora.
create function actor(p_user uuid) returns uuid language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Tienes que iniciar sesión'; end if;
  if not is_member() then raise exception 'Tu cuenta no está activa'; end if;
  if p_user is null or p_user = auth.uid() then return auth.uid(); end if;
  if not is_admin() then raise exception 'No tienes permiso'; end if;
  return p_user;
end $$;

-- ---------- cupo semanal y bonos ----------
create function week_used(p_user uuid, p_date date) returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from bookings b join sessions s on s.id = b.session_id
  where b.user_id = p_user and b.status = 'confirmada' and b.user_bono_id is null and s.status <> 'gratuita'
    and s.date >= date_trunc('week', p_date)::date and s.date < date_trunc('week', p_date)::date + 7
$$;

create function active_bono(p_user uuid, p_scope text, p_date date) returns uuid language sql stable security definer set search_path = public as $$
  select id from user_bonos
  where user_id = p_user and scope = p_scope and remaining > 0 and (expires_at is null or expires_at >= p_date)
  order by expires_at nulls last, purchased_at limit 1
$$;

-- 'ok' = entra en el plan, 'bono' = necesita gastar bono de sesiones, 'none' = no puede
create function quota_check(p_user uuid, p_date date) returns text language plpgsql stable security definer set search_path = public as $$
declare p plans;
begin
  select pl.* into p from profiles pr join plans pl on pl.id = pr.plan_id where pr.id = p_user;
  if p.id is not null and p.weekly is null then return 'ok'; end if;
  if p.id is not null and week_used(p_user, p_date) < p.weekly then return 'ok'; end if;
  if active_bono(p_user, 'entreno', p_date) is not null then return 'bono'; end if;
  return 'none';
end $$;

-- ---------- contadores de plazas ----------
create function trg_booking_counts() returns trigger language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  for sid in select distinct x from unnest(array[case when tg_op <> 'INSERT' then old.session_id end,
                                                case when tg_op <> 'DELETE' then new.session_id end]) x where x is not null loop
    update sessions set taken = (select count(*) from bookings where session_id = sid and status = 'confirmada') where id = sid;
  end loop;
  return null;
end $$;
create trigger booking_counts after insert or update or delete on bookings for each row execute function trg_booking_counts();

create function trg_waitlist_counts() returns trigger language plpgsql security definer set search_path = public as $$
declare sid uuid := coalesce(new.session_id, old.session_id);
begin
  update sessions set waiting = (select count(*) from waitlist where session_id = sid) where id = sid;
  return null;
end $$;
create trigger waitlist_counts after insert or delete on waitlist for each row execute function trg_waitlist_counts();

-- ---------- horas fijas ----------
-- Reserva las horas fijas de todos los clientes activos en las sesiones futuras (respetando plazas).
create function sync_fixed() returns void language sql security definer set search_path = public as $$
  insert into bookings (session_id, user_id, source, status)
  select session_id, user_id, 'fijo', 'confirmada' from (
    select s.id session_id, f.user_id, s.capacity, s.taken,
           row_number() over (partition by s.id order by p.created_at) rn
    from fixed_slots f
    join profiles p on p.id = f.user_id and p.active
    join sessions s on s.kind = 'grupo' and s.status <> 'cerrada' and s.date >= local_today()
                   and extract(isodow from s.date) = f.weekday and s.time = f.time
    where starts_at(s.date, s.time) > now()
      and not exists (select 1 from bookings b where b.session_id = s.id and b.user_id = f.user_id)
  ) x where x.taken + x.rn <= x.capacity
  on conflict do nothing
$$;

-- ---------- generación de semanas ----------
create function _ensure_week(p_monday date) returns boolean language plpgsql security definer set search_path = public as $$
begin
  p_monday := date_trunc('week', p_monday)::date;
  insert into generated_weeks values (p_monday) on conflict do nothing;
  if not found then return false; end if;
  insert into sessions (template_id, kind, date, time, duration, title, monitor_id, capacity)
  select id, 'grupo', p_monday + weekday - 1, time, duration, title, monitor_id, capacity from templates;
  perform sync_fixed();
  return true;
end $$;

create function ensure_week(p_monday date) returns boolean language plpgsql security definer set search_path = public as $$
begin
  if not is_member() then raise exception 'Tu cuenta no está activa'; end if;
  if p_monday < local_today() - 400 or p_monday > local_today() + 200 then return false; end if;
  return _ensure_week(p_monday);
end $$;

-- ---------- lista de espera ----------
create function promote_waitlist(p_session uuid) returns void language plpgsql security definer set search_path = public as $$
declare s sessions; w record; q text;
begin
  select * into s from sessions where id = p_session for update;
  if not found or s.status = 'cerrada' or s.kind <> 'grupo' or starts_at(s.date, s.time) <= now() then return; end if;
  for w in select * from waitlist where session_id = s.id order by created_at loop
    exit when (select taken from sessions where id = s.id) >= s.capacity;
    delete from waitlist where session_id = s.id and user_id = w.user_id;
    if not exists (select 1 from profiles where id = w.user_id and active) then continue; end if;
    q := case when s.status = 'gratuita' then 'ok' else quota_check(w.user_id, s.date) end;
    if q = 'ok' then
      insert into bookings (session_id, user_id, source, status) values (s.id, w.user_id, 'manual', 'confirmada')
      on conflict (session_id, user_id) do update set status = 'confirmada', user_bono_id = null;
      perform notify(w.user_id, '¡Tienes plaza!', format('Se ha liberado una plaza en %s el %s y ya estás apuntado/a. Si no puedes venir, cancélala para dejar sitio a otra persona.', s.title, fmt_when(s.date, s.time)));
    else
      perform notify(w.user_id, 'Se ha liberado una plaza', format('Hay plaza en %s el %s, pero ya has usado las sesiones de tu plan esa semana. Puedes reservarla con un bono si queda sitio.', s.title, fmt_when(s.date, s.time)));
    end if;
  end loop;
end $$;

create function join_waitlist(p_session uuid) returns void language plpgsql security definer set search_path = public as $$
declare v_user uuid := actor(null); s sessions;
begin
  select * into s from sessions where id = p_session;
  if not found or s.kind <> 'grupo' then raise exception 'Sesión no encontrada'; end if;
  if s.status = 'cerrada' then raise exception 'Hora cerrada'; end if;
  if starts_at(s.date, s.time) <= now() then raise exception 'La sesión ya ha empezado'; end if;
  if exists (select 1 from bookings where session_id = s.id and user_id = v_user and status = 'confirmada') then raise exception 'Ya tienes esta sesión reservada'; end if;
  if s.taken < s.capacity then raise exception 'Quedan plazas: puedes reservarla directamente'; end if;
  insert into waitlist (session_id, user_id) values (s.id, v_user) on conflict do nothing;
end $$;

create function leave_waitlist(p_session uuid) returns void language sql security definer set search_path = public as $$
  delete from waitlist where session_id = p_session and user_id = actor(null)
$$;

-- ---------- reservas de clases ----------
-- Devuelve 'ok' o 'bono'. Errores especiales: NEEDS_BONO (hay que confirmar gasto de bono), COMPLETA.
create function book_session(p_session uuid, p_use_bono boolean default false, p_user uuid default null, p_force boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare v_user uuid := actor(p_user); v_admin boolean := is_admin(); s sessions; b bookings; q text; v_bono uuid;
begin
  select * into s from sessions where id = p_session for update;
  if not found then raise exception 'Sesión no encontrada'; end if;
  if not exists (select 1 from profiles where id = v_user and active) then raise exception 'Usuario dado de baja'; end if;
  if s.status = 'cerrada' then raise exception 'Hora cerrada'; end if;
  if s.kind = 'individual' then raise exception 'Es un entreno individual'; end if;
  if starts_at(s.date, s.time) <= now() then raise exception 'La sesión ya ha empezado'; end if;
  select * into b from bookings where session_id = s.id and user_id = v_user;
  if b.status = 'confirmada' then raise exception 'Ya tienes esta sesión reservada'; end if;
  if s.taken >= s.capacity then raise exception 'COMPLETA'; end if;
  if s.status <> 'gratuita' then
    q := quota_check(v_user, s.date);
    if q = 'bono' and p_use_bono then
      v_bono := active_bono(v_user, 'entreno', s.date);
      update user_bonos set remaining = remaining - 1 where id = v_bono;
    elsif q = 'bono' and not (v_admin and p_force) then raise exception 'NEEDS_BONO';
    elsif q = 'none' and not (v_admin and p_force) then
      raise exception 'Ya se han usado todas las sesiones del plan esa semana y no hay bono de sesiones';
    end if;
  end if;
  insert into bookings (session_id, user_id, source, status, user_bono_id)
  values (s.id, v_user, coalesce(b.source, 'manual'), 'confirmada', v_bono)
  on conflict (session_id, user_id) do update set status = 'confirmada', user_bono_id = excluded.user_bono_id;
  delete from waitlist where session_id = s.id and user_id = v_user;
  return case when v_bono is not null then 'bono' else 'ok' end;
end $$;

-- Cancelar (o desbloquear, si es hora fija) una reserva.
create function release_booking(p_booking uuid) returns void language plpgsql security definer set search_path = public as $$
declare b bookings; s sessions; v_admin boolean := is_admin(); v_hours int;
begin
  perform actor(null);
  select * into b from bookings where id = p_booking for update;
  if not found then raise exception 'Reserva no encontrada'; end if;
  if b.user_id <> auth.uid() and not v_admin then raise exception 'No tienes permiso'; end if;
  if b.status <> 'confirmada' then raise exception 'La reserva ya no está activa'; end if;
  select * into s from sessions where id = b.session_id for update;
  if starts_at(s.date, s.time) <= now() then raise exception 'La sesión ya ha empezado'; end if;
  select cancel_hours into v_hours from settings where id = 1;
  if not v_admin and starts_at(s.date, s.time) - now() < make_interval(hours => v_hours) then
    raise exception 'Solo se puede cancelar o desbloquear hasta % h antes', v_hours;
  end if;
  if b.user_bono_id is not null then update user_bonos set remaining = least(total, remaining + 1) where id = b.user_bono_id; end if;
  update bookings set status = case when source = 'fijo' then 'liberada' else 'cancelada' end, user_bono_id = null where id = b.id;
  if b.user_id <> auth.uid() then
    perform notify(b.user_id, 'Cambio en tu reserva', format('El centro te ha quitado de %s el %s.', s.title, fmt_when(s.date, s.time)));
  end if;
  if s.kind = 'individual' then delete from sessions where id = s.id; return; end if;
  perform promote_waitlist(s.id);
end $$;

-- ---------- entreno personal (planes con "individual") ----------
create function book_personal(p_date date, p_time text, p_monitor uuid default null, p_use_bono boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_user uuid := actor(null); st settings; q text; v_bono uuid; v_sid uuid; m int := hhmm_to_min(p_time);
begin
  if not exists (select 1 from profiles pr join plans pl on pl.id = pr.plan_id where pr.id = v_user and pl.individual) then
    raise exception 'Tu plan no incluye entreno personal';
  end if;
  select * into st from settings where id = 1;
  if not (extract(isodow from p_date)::int = any (st.open_days)) then raise exception 'El centro está cerrado ese día'; end if;
  if m < st.open_hour * 60 or m + 60 > st.close_hour * 60 or m % 60 <> 0 then raise exception 'Hora fuera del horario'; end if;
  if starts_at(p_date, p_time) <= now() then raise exception 'Esa hora ya ha pasado'; end if;
  perform pg_advisory_xact_lock(hashtext('personal' || p_date));
  if exists (select 1 from sessions where date = p_date and m < hhmm_to_min(time) + duration and hhmm_to_min(time) < m + 60) then
    raise exception 'Esa hora ya no está libre';
  end if;
  if p_monitor is not null and not exists (select 1 from monitors where id = p_monitor) then raise exception 'Monitor no encontrado'; end if;
  q := quota_check(v_user, p_date);
  if q = 'bono' and p_use_bono then
    v_bono := active_bono(v_user, 'entreno', p_date);
    update user_bonos set remaining = remaining - 1 where id = v_bono;
  elsif q = 'bono' then raise exception 'NEEDS_BONO';
  elsif q = 'none' then raise exception 'Ya has usado todas las sesiones de tu plan esa semana';
  end if;
  insert into sessions (kind, date, time, duration, title, monitor_id, capacity)
  values ('individual', p_date, p_time, 60, 'Entreno personal', p_monitor, 1) returning id into v_sid;
  insert into bookings (session_id, user_id, source, status, user_bono_id) values (v_sid, v_user, 'manual', 'confirmada', v_bono);
  return v_sid;
end $$;

-- ---------- citas (quiromasaje, presoterapia…) ----------
create function book_appointment(p_service uuid, p_date date, p_time text, p_use_bono boolean default false,
                                 p_user uuid default null, p_paid boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_user uuid := actor(p_user); v_admin boolean := is_admin(); sv services; st settings; v_bono uuid; v_id uuid; m int := hhmm_to_min(p_time);
begin
  select * into sv from services where id = p_service;
  if not found then raise exception 'Servicio no encontrado'; end if;
  if not exists (select 1 from profiles where id = v_user and active) then raise exception 'Usuario dado de baja'; end if;
  select * into st from settings where id = 1;
  if not v_admin then
    if not (extract(isodow from p_date)::int = any (st.open_days)) then raise exception 'El centro está cerrado ese día'; end if;
    if m < st.open_hour * 60 or m + sv.duration > st.close_hour * 60 then raise exception 'Hora fuera del horario'; end if;
    if starts_at(p_date, p_time) <= now() then raise exception 'Esa hora ya ha pasado'; end if;
  end if;
  perform pg_advisory_xact_lock(hashtext(p_service::text || p_date));
  if exists (select 1 from appointments where service_id = p_service and date = p_date and status = 'confirmada'
             and m < hhmm_to_min(time) + duration and hhmm_to_min(time) < m + sv.duration) then
    raise exception 'Ese hueco ya no está libre';
  end if;
  if p_use_bono then
    v_bono := active_bono(v_user, p_service::text, p_date);
    if v_bono is null then raise exception 'No tienes bono disponible para %', sv.name; end if;
    update user_bonos set remaining = remaining - 1 where id = v_bono;
  end if;
  insert into appointments (service_id, service_name, user_id, date, time, duration, price, paid, user_bono_id)
  values (sv.id, sv.name, v_user, p_date, p_time, sv.duration, sv.price, v_admin and p_paid, v_bono) returning id into v_id;
  return v_id;
end $$;

create function cancel_appointment(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare a appointments; v_admin boolean := is_admin(); v_hours int;
begin
  perform actor(null);
  select * into a from appointments where id = p_id for update;
  if not found then raise exception 'Cita no encontrada'; end if;
  if a.user_id <> auth.uid() and not v_admin then raise exception 'No tienes permiso'; end if;
  if a.status <> 'confirmada' then raise exception 'La cita ya está cancelada'; end if;
  select cancel_hours into v_hours from settings where id = 1;
  if not v_admin then
    if starts_at(a.date, a.time) - now() < make_interval(hours => v_hours) then
      raise exception 'Solo se puede cancelar hasta % h antes', v_hours;
    end if;
    if a.paid and a.user_bono_id is null then raise exception 'Esta cita ya está pagada: para cancelarla, habla con el centro'; end if;
  end if;
  if a.user_bono_id is not null then update user_bonos set remaining = least(total, remaining + 1) where id = a.user_bono_id; end if;
  update appointments set status = 'cancelada', user_bono_id = null where id = a.id;
  if a.user_id <> auth.uid() then
    perform notify(a.user_id, 'Cita cancelada', format('El centro ha cancelado tu cita de %s del %s.', a.service_name, fmt_when(a.date, a.time)));
  end if;
end $$;

-- Huecos ocupados de los servicios (sin datos personales) para que los clientes vean lo libre.
create function service_busy(p_from date, p_to date)
returns table (service_id uuid, s_date date, s_time text, s_duration int) language sql stable security definer set search_path = public as $$
  select a.service_id, a.date, a.time, a.duration from appointments a
  where is_member() and status = 'confirmada' and date between p_from and p_to
$$;

-- ---------- administración ----------
create function require_admin() returns void language plpgsql stable security definer set search_path = public as $$
begin if not is_admin() then raise exception 'Solo la administración puede hacer esto'; end if; end $$;

-- Guardar ficha de un usuario (el alta/baja de la cuenta de acceso se hace en la función "admin-users").
create function admin_set_user(p_user uuid, p_name text, p_phone text, p_role text, p_plan uuid, p_active boolean,
                               p_notes text, p_fixed jsonb) returns void language plpgsql security definer set search_path = public as $$
declare v_weekly int; v_count int := coalesce(jsonb_array_length(p_fixed), 0);
begin
  perform require_admin();
  if p_user = auth.uid() and (p_role <> 'admin' or not p_active) then raise exception 'No puedes quitarte a ti misma el acceso de administración'; end if;
  select weekly into v_weekly from plans where id = p_plan;
  if p_plan is not null and v_weekly is not null and v_count > v_weekly then
    raise exception 'El plan permite % sesiones por semana y has marcado % horas fijas', v_weekly, v_count;
  end if;
  update profiles set name = p_name, phone = coalesce(p_phone, ''), role = p_role, plan_id = p_plan, active = p_active, notes = coalesce(p_notes, '')
  where id = p_user;
  if not found then raise exception 'Usuario no encontrado'; end if;
  delete from fixed_slots where user_id = p_user;
  insert into fixed_slots (user_id, weekday, time)
  select p_user, (e->>'weekday')::int, e->>'time' from jsonb_array_elements(coalesce(p_fixed, '[]')) e on conflict do nothing;
  -- quitar reservas fijas futuras que ya no corresponden
  update user_bonos ub set remaining = least(total, remaining + 1) from bookings b, sessions s
  where b.user_bono_id = ub.id and b.user_id = p_user and b.source = 'fijo' and b.status = 'confirmada' and s.id = b.session_id
    and starts_at(s.date, s.time) > now()
    and (not p_active or not exists (select 1 from fixed_slots f where f.user_id = p_user and f.weekday = extract(isodow from s.date) and f.time = s.time));
  delete from bookings b using sessions s
  where s.id = b.session_id and b.user_id = p_user and b.source = 'fijo' and starts_at(s.date, s.time) > now()
    and (not p_active or not exists (select 1 from fixed_slots f where f.user_id = p_user and f.weekday = extract(isodow from s.date) and f.time = s.time));
  perform sync_fixed();
end $$;

create function admin_sell_bono(p_user uuid, p_type uuid, p_paid boolean) returns uuid language plpgsql security definer set search_path = public as $$
declare t bono_types; v_id uuid;
begin
  perform require_admin();
  select * into t from bono_types where id = p_type;
  if not found then raise exception 'Tipo de bono no encontrado'; end if;
  insert into user_bonos (user_id, bono_type_id, name, scope, total, remaining, price, paid, purchased_at, expires_at)
  values (p_user, t.id, t.name, t.scope, t.uses, t.uses, t.price, p_paid, local_today(),
          case when t.validity_days is null then null else local_today() + t.validity_days end)
  returning id into v_id;
  perform notify(p_user, 'Nuevo bono', format('Tienes un nuevo bono: %s (%s usos).', t.name, t.uses));
  return v_id;
end $$;

-- Clases del horario semanal: crear/editar propaga a las sesiones futuras ya generadas.
create function admin_save_template(p_id uuid, p_weekday int, p_time text, p_duration int, p_title text, p_monitor uuid, p_capacity int)
returns uuid language plpgsql security definer set search_path = public as $$
declare t templates; v_moved boolean := false; w date;
begin
  perform require_admin();
  if p_id is null then
    insert into templates (weekday, time, duration, title, monitor_id, capacity)
    values (p_weekday, p_time, p_duration, p_title, p_monitor, p_capacity) returning * into t;
    v_moved := true;
  else
    select * into t from templates where id = p_id for update;
    if not found then raise exception 'Clase no encontrada'; end if;
    v_moved := t.weekday <> p_weekday or t.time <> p_time;
    update templates set weekday = p_weekday, time = p_time, duration = p_duration, title = p_title, monitor_id = p_monitor, capacity = p_capacity
    where id = p_id returning * into t;
    if v_moved then
      delete from sessions where template_id = t.id and starts_at(date, time) > now();   -- el trigger avisa y devuelve bonos
    else
      update sessions set duration = t.duration, title = t.title, monitor_id = t.monitor_id, capacity = greatest(t.capacity, taken)
      where template_id = t.id and starts_at(date, time) > now();
    end if;
  end if;
  if v_moved then
    for w in select monday from generated_weeks loop
      if starts_at(w + t.weekday - 1, t.time) > now() then
        insert into sessions (template_id, kind, date, time, duration, title, monitor_id, capacity)
        values (t.id, 'grupo', w + t.weekday - 1, t.time, t.duration, t.title, t.monitor_id, t.capacity);
      end if;
    end loop;
  end if;
  perform sync_fixed();
  return t.id;
end $$;

create function admin_delete_template(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform require_admin();
  delete from sessions where template_id = p_id and starts_at(date, time) > now();
  delete from templates where id = p_id;
end $$;

-- ---------- triggers de sesiones (cambios hechos por administración) ----------
create function trg_session_before_update() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.capacity <> old.capacity and new.capacity < new.taken then
    raise exception 'Hay % personas apuntadas: no puedes bajar a % plazas', new.taken, new.capacity;
  end if;
  return new;
end $$;
create trigger session_before_update before update on sessions for each row execute function trg_session_before_update();

create function trg_session_after_update() returns trigger language plpgsql security definer set search_path = public as $$
declare b record;
begin
  if new.status = 'cerrada' and old.status <> 'cerrada' then
    for b in select * from bookings where session_id = new.id and status = 'confirmada' loop
      if b.user_bono_id is not null then update user_bonos set remaining = least(total, remaining + 1) where id = b.user_bono_id; end if;
      perform notify(b.user_id, 'Sesión cancelada', format('%s del %s se ha cerrado. Tu reserva queda anulada.', new.title, fmt_when(new.date, new.time)));
      if b.source = 'fijo' then delete from bookings where id = b.id;   -- volverá si se reabre
      else update bookings set status = 'anulada', user_bono_id = null where id = b.id; end if;
    end loop;
    delete from waitlist where session_id = new.id;
  elsif old.status = 'cerrada' and new.status <> 'cerrada' then
    perform sync_fixed();
    perform promote_waitlist(new.id);
  elsif new.capacity > old.capacity then
    perform promote_waitlist(new.id);
  end if;
  if (new.date <> old.date or new.time <> old.time) and new.status <> 'cerrada' then
    for b in select user_id from bookings where session_id = new.id and status = 'confirmada' loop
      perform notify(b.user_id, 'Cambio de horario', format('%s pasa del %s al %s.', new.title, fmt_when(old.date, old.time), fmt_when(new.date, new.time)));
    end loop;
  end if;
  return null;
end $$;
create trigger session_after_update after update of status, capacity, date, time on sessions
  for each row execute function trg_session_after_update();

create function trg_session_before_delete() returns trigger language plpgsql security definer set search_path = public as $$
declare b record;
begin
  for b in select * from bookings where session_id = old.id and status = 'confirmada' loop
    if b.user_bono_id is not null then update user_bonos set remaining = least(total, remaining + 1) where id = b.user_bono_id; end if;
    if starts_at(old.date, old.time) > now() then
      perform notify(b.user_id, 'Sesión cancelada', format('%s del %s se ha cancelado.', old.title, fmt_when(old.date, old.time)));
    end if;
  end loop;
  return old;
end $$;
create trigger session_before_delete before delete on sessions for each row execute function trg_session_before_delete();

-- Si se crea una sesión puntual nueva, colocar horas fijas que coincidan
create function trg_session_after_insert() returns trigger language plpgsql security definer set search_path = public as $$
begin perform sync_fixed(); return null; end $$;
create trigger session_after_insert after insert on sessions for each statement execute function trg_session_after_insert();

-- ---------- recordatorios (dentro de la app) ----------
create function create_reminders() returns void language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select b.id, b.user_id, s.title, s.date, s.time from bookings b join sessions s on s.id = b.session_id
           where b.status = 'confirmada' and not b.reminded and s.status <> 'cerrada'
             and s.date between local_today() and local_today() + 1
             and starts_at(s.date, s.time) between now() and now() + interval '24 hours' loop
    perform notify(r.user_id, 'Recordatorio', format('Tienes %s el %s.', r.title, fmt_when(r.date, r.time)));
    update bookings set reminded = true where id = r.id;
  end loop;
  for r in select a.id, a.user_id, a.service_name, a.date, a.time from appointments a
           where a.status = 'confirmada' and not a.reminded and a.date between local_today() and local_today() + 1
             and starts_at(a.date, a.time) between now() and now() + interval '24 hours' loop
    perform notify(r.user_id, 'Recordatorio', format('Tienes cita de %s el %s.', r.service_name, fmt_when(r.date, r.time)));
    update appointments set reminded = true where id = r.id;
  end loop;
end $$;

create function mark_notifications_read() returns void language sql security definer set search_path = public as $$
  update notifications set read_at = now() where user_id = auth.uid() and read_at is null
$$;

-- Tarea periódica: generar las próximas semanas (para que las horas fijas existan) y crear recordatorios.
create function cron_tick() returns void language plpgsql security definer set search_path = public as $$
begin
  perform _ensure_week(local_today());
  perform _ensure_week(local_today() + 7);
  perform _ensure_week(local_today() + 14);
  perform create_reminders();
end $$;

-- ---------- permisos de ejecución ----------
-- Por defecto Postgres deja ejecutar cualquier función a cualquiera: se cierran las internas.
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  app_tz(), starts_at(date, text), local_today(), hhmm_to_min(text), is_admin(), is_member(), fmt_when(date, text),
  ensure_week(date), join_waitlist(uuid), leave_waitlist(uuid),
  book_session(uuid, boolean, uuid, boolean), release_booking(uuid), book_personal(date, text, uuid, boolean),
  book_appointment(uuid, date, text, boolean, uuid, boolean), cancel_appointment(uuid), service_busy(date, date),
  admin_set_user(uuid, text, text, text, uuid, boolean, text, jsonb), admin_sell_bono(uuid, uuid, boolean),
  admin_save_template(uuid, int, text, int, text, uuid, int), admin_delete_template(uuid), mark_notifications_read()
to authenticated;
grant execute on function has_admin() to anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
