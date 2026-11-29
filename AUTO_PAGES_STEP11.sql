-- STEP 11: Full or Light cities.
-- Paste into Supabase > SQL Editor > Run. Safe to run more than once.
-- Every existing city stays 'full' (nothing changes for them).
--   full  = city page + service pages + product pages
--   light = city page + service pages only (no product-in-city pages); can be upgraded to full at any time

alter table public.locations add column if not exists page_mode text not null default 'full';

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'locations_page_mode_check') then
    alter table public.locations add constraint locations_page_mode_check check (page_mode in ('full', 'light'));
  end if;
end $$;
