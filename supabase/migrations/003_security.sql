-- NF Performance: seguridad por filas (RLS).
-- Regla general: los clientes leen lo público del centro y lo suyo; solo administración escribe.
-- Las reservas, citas, bonos y lista de espera de los clientes se modifican SOLO mediante las funciones de 002_logic.sql.

alter table settings enable row level security;
alter table plans enable row level security;
alter table services enable row level security;
alter table monitors enable row level security;
alter table profiles enable row level security;
alter table fixed_slots enable row level security;
alter table templates enable row level security;
alter table generated_weeks enable row level security;
alter table sessions enable row level security;
alter table bono_types enable row level security;
alter table user_bonos enable row level security;
alter table bookings enable row level security;
alter table waitlist enable row level security;
alter table appointments enable row level security;
alter table news enable row level security;
alter table notifications enable row level security;
alter table payments enable row level security;

-- Catálogo del centro: lo leen los miembros activos, lo escribe administración.
do $$
declare t text;
begin
  foreach t in array array['settings', 'plans', 'services', 'monitors', 'templates', 'generated_weeks', 'sessions', 'bono_types', 'news'] loop
    execute format('create policy "%1$s: leer miembros" on %1$I for select to authenticated using (is_member())', t);
    execute format('create policy "%1$s: admin inserta" on %1$I for insert to authenticated with check (is_admin())', t);
    execute format('create policy "%1$s: admin modifica" on %1$I for update to authenticated using (is_admin()) with check (is_admin())', t);
    execute format('create policy "%1$s: admin borra" on %1$I for delete to authenticated using (is_admin())', t);
  end loop;
end $$;
-- settings: una sola fila, no se crea ni se borra
drop policy "settings: admin inserta" on settings;
drop policy "settings: admin borra" on settings;

-- Datos personales: cada cliente ve lo suyo; administración ve todo.
create policy "profiles: propio o admin" on profiles for select to authenticated using (id = auth.uid() or is_admin());
create policy "fixed_slots: propio o admin" on fixed_slots for select to authenticated using (user_id = auth.uid() or is_admin());
create policy "user_bonos: propio o admin" on user_bonos for select to authenticated using (user_id = auth.uid() or is_admin());
create policy "bookings: propio o admin" on bookings for select to authenticated using (user_id = auth.uid() or is_admin());
create policy "waitlist: propio o admin" on waitlist for select to authenticated using (user_id = auth.uid() or is_admin());
create policy "appointments: propio o admin" on appointments for select to authenticated using (user_id = auth.uid() or is_admin());
create policy "notifications: propio" on notifications for select to authenticated using (user_id = auth.uid());
create policy "payments: propio o admin" on payments for select to authenticated using (user_id = auth.uid() or is_admin());

-- Escrituras directas de administración (marcar cobrado, quitar bono…)
create policy "user_bonos: admin modifica" on user_bonos for update to authenticated using (is_admin()) with check (is_admin());
create policy "user_bonos: admin borra" on user_bonos for delete to authenticated using (is_admin());
create policy "appointments: admin modifica" on appointments for update to authenticated using (is_admin()) with check (is_admin());
create policy "notifications: admin inserta" on notifications for insert to authenticated with check (is_admin());

-- Nadie (ni anónimos) toca nada sin sesión iniciada
revoke all on all tables in schema public from anon;
