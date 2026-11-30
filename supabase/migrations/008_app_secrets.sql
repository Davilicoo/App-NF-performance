-- Valores privados que solo leen las funciones del servidor (service_role). Sin políticas: nadie más puede verlos.
-- 'bootstrap_code': código para crear la primera cuenta de administración. Se borra al usarlo.
-- El valor NO se guarda en el repositorio; se inserta directamente en la base de datos.
create table app_secrets (key text primary key, value text not null);
alter table app_secrets enable row level security;
revoke all on app_secrets from anon, authenticated;
