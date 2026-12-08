-- Regalín: tabla de sorteos y almacenamiento de fotos.
-- Se puede correr tal cual en el SQL Editor de Supabase o con `supabase db push`.

-- Cada sorteo es un documento JSON. "version" evita que dos guardados simultáneos se pisen.
create table if not exists public.regalin_events (
  id          text primary key check (id ~ '^[a-z0-9]{8}$'),
  doc         jsonb not null,
  version     integer not null default 1,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Seguridad: RLS activado y SIN políticas => nadie de afuera puede leer ni escribir.
-- Solo la función "regalin" (que usa la clave de servicio) accede a la tabla.
alter table public.regalin_events enable row level security;
revoke all on table public.regalin_events from anon, authenticated;
grant select, insert, update, delete on table public.regalin_events to service_role;

create index if not exists regalin_events_updated_at_idx on public.regalin_events (updated_at);

-- Fotos de las listas de deseos: bucket público para LEER (los nombres son aleatorios de 16 letras),
-- sin políticas de escritura => solo la función puede subir. Máximo 2.5 MB y solo imágenes.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('regalin-fotos', 'regalin-fotos', true, 2621440, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
