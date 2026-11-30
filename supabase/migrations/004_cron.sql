-- Cada 30 minutos: generar las próximas 3 semanas de sesiones (con las horas fijas) y crear recordatorios.
create extension if not exists pg_cron;
select cron.schedule('nf-tick', '*/30 * * * *', $$select public.cron_tick()$$);
select public.cron_tick();
