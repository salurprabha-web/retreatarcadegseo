-- STEP 12: Product ideas (AI suggests products to add, backed by real search demand).
-- Paste into Supabase > SQL Editor > Run. Safe to run more than once.

create table if not exists public.product_ideas (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  name_key text generated always as (lower(btrim(name))) stored,
  category text,
  service_slug text,
  fit text not null default 'core',            -- core | extra | off (off = not event entertainment)
  search_phrase text,
  source text not null default 'competitor',   -- competitor | ai | enquiry
  competitors text[] not null default '{}',    -- which competitors list it
  volume integer,                              -- monthly searches in India (best phrase)
  variants jsonb not null default '{}'::jsonb, -- phrase -> monthly searches
  competition integer,                         -- 0-100
  cpc numeric,                                 -- what advertisers pay per click (buying intent)
  enquiry_mentions integer not null default 0, -- your own enquiries that mention it
  score integer,
  why text,
  status text not null default 'new',          -- new | scored | weak | added | have | dismissed
  existing_match text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists product_ideas_key_uidx on public.product_ideas (name_key);
create index if not exists product_ideas_status_idx on public.product_ideas (status, score desc);

alter table public.product_ideas enable row level security;
-- no public policies on purpose: only the server (service role) reads or writes this table
