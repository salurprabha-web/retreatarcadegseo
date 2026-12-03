-- STEP 13: Product ideas, robust version. Run STEP12 first.
-- Paste into Supabase > SQL Editor > Run. Safe to run more than once.

-- more evidence on each idea
alter table public.product_ideas add column if not exists kind text not null default 'product';      -- product | service | performer | other
alter table public.product_ideas add column if not exists sources text[] not null default '{}';      -- competitor domains, 'google', 'ai', 'enquiry'
alter table public.product_ideas add column if not exists confidence text;                           -- high | medium | low
alter table public.product_ideas add column if not exists hire_volume integer;                       -- searches that mean "hire it"
alter table public.product_ideas add column if not exists monthly jsonb;                             -- last 12 months of searches
alter table public.product_ideas add column if not exists trend text;                                -- rising | flat | falling
alter table public.product_ideas add column if not exists peak_months integer[] not null default '{}';
alter table public.product_ideas add column if not exists price_seen jsonb;                          -- {min, max, where} competitor prices seen (information only)
alter table public.product_ideas add column if not exists related jsonb;                             -- related searches Google shows
alter table public.product_ideas add column if not exists competitor_urls jsonb;                     -- {domain: url}
alter table public.product_ideas add column if not exists feasibility text;                          -- can | check | cannot (your decision)
alter table public.product_ideas add column if not exists notes text;                                -- your notes: cost, lead time...

-- competitor websites: found in Google, then approved or ignored by you
create table if not exists public.competitor_sites (
  domain text primary key,
  status text not null default 'suggested',     -- suggested | approved | ignored
  hits integer not null default 0,              -- how many of your product searches it appeared in
  sample_phrase text,
  names_count integer not null default 0,
  last_read timestamptz,
  note text,
  created_at timestamptz not null default now()
);
alter table public.competitor_sites enable row level security;
-- no public policies on purpose: only the server (service role) reads or writes this table

insert into public.competitor_sites (domain, status) values ('eventsadda.com', 'approved'), ('gokapture.com', 'approved')
on conflict (domain) do nothing;
