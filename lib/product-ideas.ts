/**
 * Product ideas (server only): products you could add, each backed by real demand.
 *
 * The AI only proposes and cleans names. Real data decides what is worth adding:
 *  - search volume across India (Google Ads data through DataForSEO) for each idea
 *  - which competitors (EventsAdda, GoKapture) list it
 *  - how often YOUR OWN enquiries ask for it
 * Anything you already have (or already dismissed) is never shown again.
 */
import Anthropic from '@anthropic-ai/sdk';
import type { SupabaseClient } from '@supabase/supabase-js';
import { GENERATOR_MODEL } from '@/lib/page-generator';
import { tokens } from '@/lib/primary-pick';
import { askable, dataForSeoConfigured, fetchSearchVolumes } from '@/lib/dataforseo';

const CACHE_KEY = 'product_competitors';
const SEEN_KEY = 'product_ideas_seen';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

export type Competitor = { name: string; source: 'EventsAdda' | 'GoKapture'; sub?: string };

const keyOf = (s: string) => String(s || '').toLowerCase().trim();
const jacc = (a: Set<string>, b: Set<string>) => { let n = 0; a.forEach((x) => b.has(x) && n++); return a.size + b.size - n ? n / (a.size + b.size - n) : 0; };

/** the same product under another name: the words that differ are only filler ("claw machine" / "claw machine game"), or almost all words match.
 *  A real extra word ("magnet photo booth" / "photo booth") makes it a different product. */
const FILLER = new Set(['game', 'machine', 'zone', 'set', 'setup', 'event', 'station', 'stall', 'activity', 'experience', 'digital', 'interactive', 'india', 'degree', 'new', 'latest', 'rent', 'hire', 'rental', 'service', 'services']);
export function sameProduct(a: string, b: string) {
  const ta = tokens(a), tb = tokens(b);
  if (!ta.size || !tb.size) return false;
  const diff: string[] = [];
  ta.forEach((x) => !tb.has(x) && diff.push(x));
  tb.forEach((x) => !ta.has(x) && diff.push(x));
  if (!diff.length) return true;
  if (diff.every((x) => FILLER.has(x))) return true;
  return ta.size >= 4 && tb.size >= 4 && jacc(ta, tb) >= 0.75;
}

async function getSetting(db: SupabaseClient, key: string) {
  const { data } = await db.from('site_settings').select('id, value').eq('key', key).maybeSingle();
  return data as any;
}
async function putSetting(db: SupabaseClient, key: string, value: any, description: string) {
  const ex = await getSetting(db, key);
  if (ex) await db.from('site_settings').update({ value, updated_at: new Date().toISOString() }).eq('id', ex.id);
  else await db.from('site_settings').insert({ key, value, description });
}

/* ------------------------------------------------------------ competitors */

async function fetchEventsAdda(): Promise<Competitor[]> {
  const res = await fetch('https://eventsadda.com/sitemap.xml', { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
  const xml = await res.text();
  const seen = new Map<string, Competitor>();
  const re = /business_name=([^&<]+)(?:&amp;|&)subcategory=([^&<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    let name = '', sub = '';
    try { name = decodeURIComponent(m[1]).trim(); sub = decodeURIComponent(m[2]).trim(); } catch { continue; }
    if (name.length < 3 || name.length > 70) continue;
    if (!seen.has(keyOf(name))) seen.set(keyOf(name), { name, source: 'EventsAdda', sub });
  }
  return Array.from(seen.values());
}

async function fetchGoKapture(): Promise<Competitor[]> {
  const out = new Map<string, Competitor>();
  for (const map of ['page-sitemap.xml', 'e-landing-page-sitemap.xml']) {
    try {
      const res = await fetch(`https://gokapture.com/${map}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
      const xml = await res.text();
      for (const u of Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g)).map((x) => x[1])) {
        const slug = u.replace(/^https?:\/\/[^/]+\//, '').replace(/\/+$/, '');
        if (!slug || slug.includes('/')) continue;
        const name = slug
          .replace(/-(in|for)-[a-z-]+$/, '').replace(/-gokapture$/, '').replace(/-(for-)?events?$/, '').replace(/-/g, ' ').trim();
        if (name.length < 4 || /\b(about|contact|privacy|terms|career|blog|home|portfolio|clients?|thank)\b/i.test(name)) continue;
        if (!out.has(keyOf(name))) out.set(keyOf(name), { name, source: 'GoKapture' });
      }
    } catch { /* one competitor being unreachable never stops the run */ }
  }
  return Array.from(out.values());
}

/** Competitor product names, read from their public sitemaps and kept for a week. Names only: no text is copied. */
export async function competitorCatalog(db: SupabaseClient, force = false): Promise<Competitor[]> {
  const cached = await getSetting(db, CACHE_KEY);
  const v = cached?.value;
  if (!force && v?.names?.length && Date.now() - new Date(v.at).getTime() < 7 * 86400e3) return v.names as Competitor[];
  const [ea, gk] = await Promise.all([fetchEventsAdda().catch(() => []), fetchGoKapture().catch(() => [])]);
  const names = [...ea, ...gk];
  if (names.length) await putSetting(db, CACHE_KEY, { at: new Date().toISOString(), names }, 'Competitor product names (read from their public sitemaps)');
  return names.length ? names : (v?.names as Competitor[]) || [];
}

/* ------------------------------------------------------------ catalogue */

export async function loadCatalog(db: SupabaseClient) {
  const [{ data: prods }, { data: svcs }] = await Promise.all([
    db.from('events').select('id, title, slug, category').eq('status', 'published').limit(500),
    db.from('services').select('id, title, slug, related_event_ids, is_tech_service').eq('status', 'published'),
  ]);
  const products = ((prods as any[]) || []).map((p) => ({ id: p.id, title: String(p.title).trim(), slug: p.slug, category: p.category || '' }));
  const services = ((svcs as any[]) || []).filter((s) => !s.is_tech_service).map((s) => ({ slug: s.slug as string, title: String(s.title).trim(), count: ((s.related_event_ids as string[]) || []).length }));
  return { products, services };
}

/* ------------------------------------------------------------ step 1: find */

const SYSTEM = `You help an event entertainment rental company in India (Retreat Arcade: interactive games, 360-degree and instant-print photo booths, VR simulators, AI experiences, arcade machines, team-building activities, brand activations for corporate events, weddings, college fests and birthdays) decide which products to add to its catalogue.

You receive: the company's existing products, its services, a list of product names seen on competitor sites, and a few extra instructions. For EVERY competitor name and for your own extra ideas, return one clean entry.

Rules
- name: a short generic product name a customer would search ("Claw Machine", "Caricature Artist", "Cold Fire Machine"). Not a company name, no city, no price, no "rental".
- fit: "core" if it is an interactive game, photo or video booth, VR or AI experience, arcade or activity, or a display or tech item for events; "extra" if it is another event rental or experience that fits the same customers (mascots, caricature artists, special effects, casino tables, stage shows, inflatables, food counters); "off" if it is not something this company would rent (sarees, cakes, invitation cards, makeup, catering supplies).
- service_slug: the ONE best matching service slug from the list, or "" if none fits.
- search_phrase: what a customer would type to find it, in lowercase, 2 to 5 words ("claw machine rental").
- duplicate_of: if the company ALREADY has this same product under any name, copy that existing product's title EXACTLY; otherwise "".
- Different competitor names that mean the same product must share the same name.
- Never invent prices, specifications or claims.`;

const SCHEMA = {
  type: 'object',
  properties: { items: { type: 'array', items: { type: 'object', properties: { source_name: { type: 'string' }, name: { type: 'string' }, category: { type: 'string' }, service_slug: { type: 'string' }, fit: { type: 'string' }, search_phrase: { type: 'string' }, duplicate_of: { type: 'string' } }, required: ['source_name', 'name', 'category', 'service_slug', 'fit', 'search_phrase', 'duplicate_of'], additionalProperties: false } } },
  required: ['items'],
  additionalProperties: false,
} as const;

export async function findIdeas(db: SupabaseClient, opts: { refreshCompetitors?: boolean; chunk?: number } = {}) {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set');
  const probe = await db.from('product_ideas').select('id').limit(1);
  if (probe.error) throw new Error('Run AUTO_PAGES_STEP12.sql in Supabase first.');

  const { products, services } = await loadCatalog(db);
  const competitors = await competitorCatalog(db, !!opts.refreshCompetitors);
  const seen = new Set<string>(((await getSetting(db, SEEN_KEY))?.value?.keys as string[]) || []);
  // competitor names not looked at yet, those from both competitors first
  const todo = competitors.filter((c) => !seen.has(keyOf(c.name)));
  const batch = todo.slice(0, opts.chunk || 55);
  const { data: existingIdeas } = await db.from('product_ideas').select('name').limit(2000);
  const ideaNames = ((existingIdeas as any[]) || []).map((r) => r.name);

  const first = seen.size === 0;
  const client = new Anthropic();
  const res: any = await client.messages.create({
    model: GENERATOR_MODEL,
    max_tokens: 9000,
    system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA as any } } as any,
    messages: [{ role: 'user', content: JSON.stringify({
      existing_products: products.map((p) => p.title),
      services: services.map((s) => ({ slug: s.slug, title: s.title })),
      competitor_names: batch.map((c) => c.name),
      also_suggest: `${first ? 20 : 10} more popular event products or experiences in India that customers rent and that are NOT in existing_products, competitor_names or already_suggested. Use source_name "(own idea)".`,
      already_suggested: ideaNames.slice(0, 300),
    }) }],
  } as any);
  const block = res.content.find((b: any) => b.type === 'text');
  if (!block) throw new Error('Claude returned no text');
  const items = (JSON.parse(block.text).items as any[]) || [];

  const bySource = new Map(batch.map((c) => [keyOf(c.name), c]));
  const slugs = new Set(services.map((s) => s.slug));
  const merged = new Map<string, any>();
  for (const it of items) {
    const name = String(it.name || '').trim();
    if (name.length < 3 || name.length > 60) continue;
    const k = keyOf(name);
    const comp = bySource.get(keyOf(it.source_name));
    const row = merged.get(k) || { name, category: String(it.category || '').trim(), service_slug: slugs.has(it.service_slug) ? it.service_slug : '', fit: ['core', 'extra', 'off'].includes(it.fit) ? it.fit : 'extra', search_phrase: String(it.search_phrase || name).toLowerCase().trim(), competitors: new Set<string>(), source: comp ? 'competitor' : 'ai', duplicate_of: String(it.duplicate_of || '').trim() };
    if (comp) row.competitors.add(comp.source);
    merged.set(k, row);
  }

  let saved = 0, have = 0;
  const catalogTitles = products.map((p) => p.title);
  for (const r of Array.from(merged.values())) {
    const dup = catalogTitles.find((t) => keyOf(t) === keyOf(r.duplicate_of)) || catalogTitles.find((t) => sameProduct(t, r.name));
    const base = { name: r.name, category: r.category, service_slug: r.service_slug || null, fit: r.fit, search_phrase: r.search_phrase, source: r.source, competitors: Array.from(r.competitors), updated_at: new Date().toISOString() };
    const { data: ex } = await db.from('product_ideas').select('id, status, competitors').eq('name_key', keyOf(r.name)).maybeSingle();
    if (ex) {
      // already known: only add the competitors that also list it
      const comps = Array.from(new Set([...(((ex as any).competitors as string[]) || []), ...Array.from(r.competitors)]));
      await db.from('product_ideas').update({ competitors: comps, updated_at: base.updated_at }).eq('id', (ex as any).id);
      continue;
    }
    const status = dup ? 'have' : 'new';
    const ins = await db.from('product_ideas').insert({ ...base, status, existing_match: dup || null });
    if (!ins.error) { saved++; if (dup) have++; }
  }
  const newSeen = Array.from(new Set([...Array.from(seen), ...batch.map((c) => keyOf(c.name))]));
  await putSetting(db, SEEN_KEY, { keys: newSeen }, 'Competitor product names already looked at');
  return { looked: batch.length, remaining: Math.max(todo.length - batch.length, 0), saved, alreadyHave: have, competitorNames: competitors.length };
}

/* ------------------------------------------------------------ step 2: demand + score */

const log10 = (n: number) => Math.log(n) / Math.LN10;

export async function scoreIdeas(db: SupabaseClient, opts: { limit?: number } = {}) {
  if (!dataForSeoConfigured()) throw new Error('DataForSEO is not connected (add DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD in Vercel).');
  const { products, services } = await loadCatalog(db);
  const { data: rows } = await db.from('product_ideas').select('*').eq('status', 'new').limit(opts.limit || 60);
  const list = (rows as any[]) || [];
  if (!list.length) return { scored: 0, remaining: 0 };

  // demand: the same product asked for in a few ways, the best one counts
  const variantsOf = (r: any) => Array.from(new Set([r.search_phrase, `${r.name} rental`, `${r.name} on rent`, `${r.name} for events`].map((x) => String(x).toLowerCase().trim()))).filter(askable);
  const phrases = Array.from(new Set(list.flatMap(variantsOf)));
  const vols = await fetchSearchVolumes(phrases);
  const vol = new Map(vols.map((v) => [keyOf(v.keyword), v]));

  // your own enquiries: how often a customer asked for it
  const { data: enq } = await db.from('contact_enquiries').select('message, event_type').order('created_at', { ascending: false }).limit(1500);
  const enqTokens = ((enq as any[]) || []).map((e) => tokens(`${e.event_type || ''} ${e.message || ''}`));

  const thin = new Map(services.map((s) => [s.slug, s.count]));
  const median = (() => { const c = services.map((s) => s.count).sort((a, b) => a - b); return c[Math.floor(c.length / 2)] || 0; })();

  let scored = 0;
  for (const r of list) {
    const variants: Record<string, number> = {};
    let best: any = null;
    for (const p of variantsOf(r)) {
      const v = vol.get(p);
      variants[p] = v?.volume ?? 0;
      if (v && (!best || (v.volume ?? 0) > (best.volume ?? 0))) best = v;
    }
    const volume = best?.volume ?? 0;
    const cpc = best?.cpc ?? 0;
    const competition = best?.competition ?? 0;
    const nameTokens = tokens(r.name);
    const mentions = nameTokens.size ? enqTokens.filter((t) => Array.from(nameTokens).every((w) => t.has(w))).length : 0;
    const comps: string[] = r.competitors || [];
    const thinService = r.service_slug && (thin.get(r.service_slug) ?? 99) < median;

    const demand = Math.min(100, 25 * log10(volume + 1));
    const score = Math.max(0, Math.min(100, Math.round(demand * 0.6 + Math.min(10, cpc * 20) + Math.min(20, comps.length * 10) + Math.min(36, mentions * 12) + (thinService ? 5 : 0) - (competition / 100) * 10)));

    const why = [
      volume ? `${volume.toLocaleString('en-IN')} searches a month in India` : 'few searches',
      comps.length ? `offered by ${comps.join(' and ')}` : '',
      mentions ? `asked for in ${mentions} of your enquir${mentions > 1 ? 'ies' : 'y'}` : '',
      r.service_slug ? `fits ${services.find((s) => s.slug === r.service_slug)?.title || r.service_slug} (${thin.get(r.service_slug) ?? 0} products now${thinService ? ', a thin area' : ''})` : '',
    ].filter(Boolean).join(' · ');

    // show only ideas with real evidence: searches, an enquiry, or both competitors
    const strong = volume >= 30 || mentions >= 1 || comps.length >= 2;
    const dup = products.find((p) => sameProduct(p.title, r.name));
    const status = dup ? 'have' : strong ? 'scored' : 'weak';
    const up = await db.from('product_ideas').update({ volume, variants, competition: Math.round(competition), cpc, enquiry_mentions: mentions, score, why, status, existing_match: dup?.title || r.existing_match || null, updated_at: new Date().toISOString() }).eq('id', r.id);
    if (!up.error) scored++;
  }
  const { count } = await db.from('product_ideas').select('id', { count: 'exact', head: true }).eq('status', 'new');
  return { scored, remaining: count || 0 };
}

/* ------------------------------------------------------------ list */

export async function listIdeas(db: SupabaseClient) {
  const probe = await db.from('product_ideas').select('id').limit(1);
  if (probe.error) return { ready: false as const };
  const { products, services } = await loadCatalog(db);
  const { data } = await db.from('product_ideas').select('*').order('score', { ascending: false, nullsFirst: false }).limit(1500);
  const rows = (data as any[]) || [];
  // a product you added since is marked as added; nothing you have is ever suggested
  const upd: Promise<any>[] = [];
  for (const r of rows) {
    if (['scored', 'weak', 'new'].includes(r.status)) {
      const dup = products.find((p) => sameProduct(p.title, r.name));
      if (dup) { r.status = 'added'; r.existing_match = dup.title; upd.push(Promise.resolve(db.from('product_ideas').update({ status: 'added', existing_match: dup.title }).eq('id', r.id))); }
    }
  }
  await Promise.all(upd);
  const cache = (await getSetting(db, CACHE_KEY))?.value;
  const seen = ((await getSetting(db, SEEN_KEY))?.value?.keys as string[]) || [];
  return {
    ready: true as const,
    ideas: rows,
    services,
    productCount: products.length,
    dataForSeo: dataForSeoConfigured(),
    competitors: { names: (cache?.names as any[])?.length || 0, looked: seen.length, at: cache?.at || null },
  };
}
