-- One Gemini call per uploaded photo: the analyze-photo Edge Function caches
-- its answer here (service role only; no API access).
create table public.photo_checks (
  photo_path text primary key,
  result     jsonb not null,
  model      text,
  checked_at timestamptz not null default now()
);
alter table public.photo_checks enable row level security;
revoke all on public.photo_checks from anon, authenticated;
