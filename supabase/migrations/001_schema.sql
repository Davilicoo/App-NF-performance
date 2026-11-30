-- NF Performance: tablas
create table settings (
  id int primary key default 1 check (id = 1),
  center_name text not null default 'NF Performance',
  open_hour int not null default 7 check (open_hour between 0 and 23),
  close_hour int not null default 22 check (close_hour between 1 and 24),
  open_days int[] not null default '{1,2,3,4,5,6}',
  cancel_hours int not null default 2 check (cancel_hours between 0 and 72),
  online_payments boolean not null default false,
  timezone text not null default 'Europe/Madrid'
);
insert into settings default values;

create table plans (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  weekly int check (weekly is null or weekly >= 0),       -- null = ilimitado
  individual boolean not null default false,                -- puede reservar entreno personal
  color text not null default '#888888',
  sort int not null default 0
);
insert into plans (name, weekly, individual, color, sort) values
  ('Platino', 2, false, '#8a94a6', 1), ('Bronce', 3, false, '#b87333', 2), ('Plata', 4, false, '#a8a9ad', 3),
  ('Oro', null, false, '#d4a017', 4), ('Premium', null, true, '#121212', 5);

create table services (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  price numeric(10,2) not null check (price >= 0),
  duration int not null check (duration between 5 and 480)
);
insert into services (name, price, duration) values ('Quiromasaje', 35, 60), ('Presoterapia', 15, 30);

create table monitors (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  specialty text not null default '',
  photo text not null default ''
);

create table profiles (
  id uuid primary key references auth.users on delete cascade,
  name text not null,
  email text not null default '',
  phone text not null default '',
  role text not null default 'cliente' check (role in ('admin', 'cliente')),
  plan_id uuid references plans on delete set null,
  active boolean not null default true,
  notes text not null default '',
  created_at timestamptz not null default now()
);

create table fixed_slots (
  user_id uuid not null references profiles on delete cascade,
  weekday int not null check (weekday between 1 and 7),
  time text not null check (time ~ '^\d{2}:\d{2}$'),
  primary key (user_id, weekday, time)
);

create table templates (
  id uuid primary key default gen_random_uuid(),
  weekday int not null check (weekday between 1 and 7),
  time text not null check (time ~ '^\d{2}:\d{2}$'),
  duration int not null default 60 check (duration between 5 and 480),
  title text not null,
  monitor_id uuid references monitors on delete set null,
  capacity int not null check (capacity > 0)
);

create table generated_weeks (monday date primary key);

create table sessions (
  id uuid primary key default gen_random_uuid(),
  template_id uuid references templates on delete set null,
  kind text not null default 'grupo' check (kind in ('grupo', 'individual')),
  date date not null,
  time text not null check (time ~ '^\d{2}:\d{2}$'),
  duration int not null check (duration between 5 and 480),
  title text not null,
  monitor_id uuid references monitors on delete set null,
  capacity int not null check (capacity > 0),
  status text not null default 'normal' check (status in ('normal', 'gratuita', 'cerrada')),
  taken int not null default 0,      -- mantenido por trigger
  waiting int not null default 0     -- mantenido por trigger
);
create index sessions_date_idx on sessions (date);

create table bono_types (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  scope text not null,               -- 'entreno' o id de servicio
  uses int not null check (uses > 0),
  price numeric(10,2) not null check (price >= 0),
  validity_days int check (validity_days > 0)
);

create table user_bonos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles on delete cascade,
  bono_type_id uuid references bono_types on delete set null,
  name text not null,
  scope text not null,
  total int not null check (total > 0),
  remaining int not null check (remaining >= 0 and remaining <= total),
  price numeric(10,2) not null,
  paid boolean not null default false,
  purchased_at date not null default current_date,
  expires_at date
);
create index user_bonos_user_idx on user_bonos (user_id);

create table bookings (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references sessions on delete cascade,
  user_id uuid not null references profiles on delete cascade,
  source text not null default 'manual' check (source in ('manual', 'fijo')),
  status text not null default 'confirmada' check (status in ('confirmada', 'liberada', 'cancelada', 'anulada')),
  user_bono_id uuid references user_bonos on delete set null,
  reminded boolean not null default false,
  created_at timestamptz not null default now(),
  unique (session_id, user_id)
);
create index bookings_user_idx on bookings (user_id);

create table waitlist (
  session_id uuid not null references sessions on delete cascade,
  user_id uuid not null references profiles on delete cascade,
  created_at timestamptz not null default now(),
  primary key (session_id, user_id)
);

create table appointments (
  id uuid primary key default gen_random_uuid(),
  service_id uuid references services on delete set null,
  service_name text not null,
  user_id uuid not null references profiles on delete cascade,
  date date not null,
  time text not null check (time ~ '^\d{2}:\d{2}$'),
  duration int not null,
  price numeric(10,2) not null,
  paid boolean not null default false,
  user_bono_id uuid references user_bonos on delete set null,
  status text not null default 'confirmada' check (status in ('confirmada', 'cancelada')),
  reminded boolean not null default false,
  created_at timestamptz not null default now()
);
create index appointments_date_idx on appointments (date);
create index appointments_user_idx on appointments (user_id);

create table news (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text not null,
  image text not null default '',
  pinned boolean not null default false,
  date date not null default current_date
);

create table notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles on delete cascade,
  title text not null,
  body text not null default '',
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index notifications_user_idx on notifications (user_id, created_at desc);

create table payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references profiles on delete set null,
  kind text not null check (kind in ('appointment', 'user_bono', 'bono')),
  ref_id uuid not null,
  amount numeric(10,2) not null,
  status text not null default 'pendiente' check (status in ('pendiente', 'pagado', 'fallido')),
  stripe_session_id text unique,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
