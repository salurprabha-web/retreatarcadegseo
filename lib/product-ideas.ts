/**
 * Product ideas (server only): products you could add, each backed by real demand.
 *
 * Sources (all real data except the last one):
 *  1. competitor websites found in Google India for your own product searches (you approve each one)
 *  2. Google Ads keyword ideas around your products: what people really search, with monthly searches
 *  3. your own enquiries
 *  4. the AI's own ideas, kept small and clearly labelled
 *
 * The AI only cleans names and sorts them. Real data decides what is worth adding:
 * monthly searches in India, buying intent, trend and season, competitors that offer it, enquiries that ask for it.
 * Anything you already have (or already answered "have it" or "not interested") is never shown again.
 * Every step saves as it goes, is safe to repeat, and stops at the budget you set.
 */
import Anthropic from '@anthropic-ai/sdk';
import type { SupabaseClient } from '@supabase/supabase-js';
import { GENERATOR_MODEL } from '@/lib/page-generator';
import { tokens } from '@/lib/primary-pick';
import { askable, dataForSeoConfigured, fetchKeywordIdeas, fetchSearchVolumes, fetchSerpDomains, fetchSerpInsights } from '@/lib/dataforseo';

const NAMES_KEY = 'product_competitor_names';
const SEEN_KEY = 'product_ideas_seen';
const RUNS_KEY = 'product_ideas_runs';
const SETTINGS_KEY = 'product_ideas_settings';
const AUTO_KEY = 'product_ideas_auto';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const keyOf = (s: string) => String(s || '').toLowerCase().trim();
const jacc = (a: Set<string>, b: Set<string>) => { let n = 0; a.forEach((x) => b.has(x) && n++); return a.size + b.size - n ? n / (a.size + b.size - n) : 0; };
const log10 = (n: number) => Math.log(n) / Math.LN10;

/** same product under another name: the words that differ are only filler ("claw machine" / "claw machine game"), or almost all words match.
 *  A real extra word ("magnet photo booth" / "photo booth") makes it a different product. */
const FILLER = new Set(['game', 'machine', 'zone', 'set', 'setup', 'event', 'station', 'stall', 'activity', 'experience', 'digital', 'interactive', 'india', 'degree', 'new', 'latest', 'rent', 'hire', 'rental', 'service', 'services', 'ride', 'rides']);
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

/** a whole category you already cover with several products ("Photo Booth" when you have many photo booths) is not a new product */
export function coveredCategory(name: string, titles: string[]) {
  const t = tokens(name);
  if (t.size === 0 || t.size > 2) return 0;
  // a name made only of filler words ("Interactive Games") is a heading, not a product
  if (Array.from(t).every((w) => FILLER.has(w))) return 99;
  return titles.filter((x) => { const tx = tokens(x); return Array.from(t).every((w) => tx.has(w)); }).length;
}

/* ------------------------------------------------------------ settings, run log, budget */

async function getSetting(db: SupabaseClient, key: string) {
  const { data } = await db.from('site_settings').select('id, value').eq('key', key).maybeSingle();
  return data as any;
}
async function putSetting(db: SupabaseClient, key: string, value: any, description: string) {
  const ex = await getSetting(db, key);
  if (ex) await db.from('site_settings').update({ value, updated_at: new Date().toISOString() }).eq('id', ex.id);
  else await db.from('site_settings').insert({ key, value, description });
}

export type IdeaSettings = { budget: number; monthly: boolean };
export async function getIdeaSettings(db: SupabaseClient): Promise<IdeaSettings> {
  const v = (await getSetting(db, SETTINGS_KEY))?.value || {};
  return { budget: typeof v.budget === 'number' && v.budget > 0 ? v.budget : 2, monthly: v.monthly !== false };
}
export async function saveIdeaSettings(db: SupabaseClient, s: Partial<IdeaSettings>) {
  const cur = await getIdeaSettings(db);
  const next = { budget: Math.min(Math.max(Number(s.budget ?? cur.budget) || cur.budget, 0.25), 25), monthly: s.monthly ?? cur.monthly };
  await putSetting(db, SETTINGS_KEY, next, 'Product ideas: budget per run and monthly automatic run');
  return next;
}

export type RunStep = { name: string; label: string; ok: boolean; summary: string };
export type IdeaRun = { id: string; at: string; trigger: 'manual' | 'schedule'; steps: RunStep[]; cost: number; problems: string[]; newIdeas: number };

export async function readRuns(db: SupabaseClient): Promise<IdeaRun[]> {
  const v = (await getSetting(db, RUNS_KEY))?.value;
  return Array.isArray(v?.runs) ? v.runs : [];
}
export async function startRun(db: SupabaseClient, trigger: 'manual' | 'schedule' = 'manual') {
  const run: IdeaRun = { id: `${Date.now()}`, at: new Date().toISOString(), trigger, steps: [], cost: 0, problems: [], newIdeas: 0 };
  await putSetting(db, RUNS_KEY, { runs: [run, ...(await readRuns(db))].slice(0, 20) }, 'History of the product idea runs');
  return run.id;
}
async function updateRun(db: SupabaseClient, runId: string, fn: (r: IdeaRun) => void) {
  const runs = await readRuns(db);
  const r = runs.find((x) => x.id === runId);
  if (!r) return;
  fn(r);
  await putSetting(db, RUNS_KEY, { runs }, 'History of the product idea runs');
}
/** estimated costs in US dollars (DataForSEO and Claude price lists, rounded up) */
const COST = { volumes: 0.08, ideas: 0.08, serp: 0.004, ai: 0.2 };

async function spend(db: SupabaseClient, runId: string | undefined, usd: number, label: string) {
  if (!runId) return;
  const { budget } = await getIdeaSettings(db);
  const run = (await readRuns(db)).find((x) => x.id === runId);
  const spent = run?.cost || 0;
  if (spent + usd > budget) throw new Error(`Budget reached: ${label} would bring this run to about $${(spent + usd).toFixed(2)} (limit $${budget.toFixed(2)}). Everything done so far is saved. Raise the budget or run again later.`);
  await updateRun(db, runId, (r) => { r.cost = Math.round((r.cost + usd) * 1000) / 1000; });
}
export async function logStep(db: SupabaseClient, runId: string | undefined, step: RunStep, extra: { newIdeas?: number } = {}) {
  if (!runId) return;
  await updateRun(db, runId, (r) => {
    r.steps.push(step);
    if (!step.ok) r.problems.push(`${step.label}: ${step.summary}`);
    if (extra.newIdeas) r.newIdeas += extra.newIdeas;
  });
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

/* ------------------------------------------------------------ 1. competitors: discover and read */

export type CompetitorName = { name: string; sub?: string; url?: string };
const EXCLUDE = ['retreatarcade.in', 'justdial.com', 'indiamart.com', 'sulekha.com', 'facebook.com', 'instagram.com', 'youtube.com', 'linkedin.com', 'pinterest.com', 'wikipedia.org', 'quora.com', 'amazon.in', 'amazon.com', 'flipkart.com', 'olx.in', 'urbancompany.com', 'weddingwire.in', 'wedmegood.com', 'bookmyshow.com', 'reddit.com', 'twitter.com', 'x.com', 'medium.com', 'tripadvisor.in', 'tripadvisor.com', 'myntra.com', 'meesho.com', 'eventbrite.com', 'eventbrite.in', 'google.com', 'lbb.in', 'timesofindia.indiatimes.com', 'thehindu.com', 'nobroker.in', 'magicbricks.com', 'shaadisaga.com', 'weddingbazaar.com', 'quikr.com', 'zomato.com', 'swiggy.com', 'practo.com', 'naukri.com', 'indeed.com', 'glassdoor.co.in', 'wix.com', 'wordpress.com', 'blogspot.com', 'tumblr.com', 'weebly.com'];
const excluded = (d: string) => EXCLUDE.some((x) => d === x || d.endsWith('.' + x));

export async function listCompetitors(db: SupabaseClient) {
  const { data } = await db.from('competitor_sites').select('*').order('hits', { ascending: false }).limit(200);
  return (data as any[]) || [];
}

/** Which websites rank in Google India for your own product searches. New ones are only suggested: you approve them. */
export async function discoverCompetitors(db: SupabaseClient, runId?: string) {
  if (!dataForSeoConfigured()) throw new Error('DataForSEO is not connected.');
  const { products, services } = await loadCatalog(db);
  const phrases = Array.from(new Set([
    ...services.map((s) => `${s.title.replace(/\b(rentals?|services?|solutions?)\b/gi, '').replace(/\s+/g, ' ').trim()} rental`),
    ...products.slice(0, 40).map((p) => `${p.title.replace(/\b(rentals?)\b/gi, '').replace(/\s+/g, ' ').trim()} rental`),
    'photo booth rental for events', 'arcade game rental for events', 'vr game rental for events', 'team building games for corporate events',
  ].map((p) => p.toLowerCase().trim()))).filter(askable).slice(0, 25);
  await spend(db, runId, phrases.length * COST.serp, 'looking for competitors');
  const hits = new Map<string, { n: number; phrase: string }>();
  for (let i = 0; i < phrases.length; i += 5) {
    await Promise.all(phrases.slice(i, i + 5).map(async (p) => {
      try { for (const d of await fetchSerpDomains(p)) { if (excluded(d.domain)) continue; const h = hits.get(d.domain) || { n: 0, phrase: p }; h.n++; hits.set(d.domain, h); } } catch { /* one phrase failing never stops the rest */ }
    }));
  }
  const { data: have } = await db.from('competitor_sites').select('domain, status');
  const known = new Map(((have as any[]) || []).map((r) => [r.domain, r.status]));
  let added = 0;
  for (const [domain, h] of Array.from(hits.entries())) {
    if (h.n < 2) continue; // seen once: probably not a real competitor
    if (known.has(domain)) { await db.from('competitor_sites').update({ hits: h.n, sample_phrase: h.phrase }).eq('domain', domain); continue; }
    const ins = await db.from('competitor_sites').insert({ domain, status: 'suggested', hits: h.n, sample_phrase: h.phrase });
    if (!ins.error) added++;
  }
  return { searched: phrases.length, found: hits.size, added };
}

const SKIP_PATH = /\/(blog|news|tag|category|categories|author|wp-|page\/|feed|privacy|terms|contact|about|careers?|portfolio|clients?|gallery|thank|cart|checkout|login|account|cities|locations?|faq|sitemap|search)\b|\/\d{4}\/\d{2}\//i;

async function getText(url: string, ms = 25000) {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`${res.status}`);
  return res.text();
}

/** A competitor's product names from its public sitemap (names only). Respects robots.txt and keeps requests few and slow. */
export async function readSite(domain: string): Promise<CompetitorName[]> {
  const base = `https://${domain}`;
  let robots = '';
  try { robots = await getText(`${base}/robots.txt`, 10000); } catch { /* none */ }
  // a site that asks all robots to stay out is left alone
  if (/user-agent:\s*\*[\s\S]{0,200}?disallow:\s*\/\s*($|\n)/i.test(robots)) return [];
  const maps = Array.from(robots.matchAll(/sitemap:\s*(\S+)/gi)).map((m) => m[1]);
  const queue = maps.length ? maps : [`${base}/sitemap.xml`, `${base}/sitemap_index.xml`, `${base}/wp-sitemap.xml`];
  const files: string[] = [];
  const urls: string[] = [];
  for (const m of queue) {
    if (files.length >= 10) break;
    try {
      const xml = await getText(m);
      files.push(m);
      const locs = Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g)).map((x) => x[1].replace(/&amp;/g, '&'));
      if (/<sitemapindex/i.test(xml)) {
        for (const child of locs.filter((l) => !/post|blog|news|tag|category|author|attachment|product_cat/i.test(l)).slice(0, 8)) {
          await new Promise((r) => setTimeout(r, 300));
          try { urls.push(...Array.from((await getText(child)).matchAll(/<loc>([^<]+)<\/loc>/g)).map((x) => x[1].replace(/&amp;/g, '&'))); } catch { /* skip */ }
        }
      } else urls.push(...locs);
      if (urls.length) break;
    } catch { /* try the next address */ }
  }
  const out = new Map<string, CompetitorName>();
  for (const u of urls) {
    let name = '', sub = '';
    const bn = u.match(/business_name=([^&]+)(?:&subcategory=([^&]+))?/);
    if (bn) { try { name = decodeURIComponent(bn[1]).trim(); sub = bn[2] ? decodeURIComponent(bn[2]).trim() : ''; } catch { continue; } }
    else {
      let path = '';
      try { const url = new URL(u); path = url.pathname; if (url.search) continue; /* listing and filter pages */ } catch { continue; }
      if (!path || path === '/' || SKIP_PATH.test(path)) continue;
      const seg = path.replace(/\/+$/, '').split('/').pop() || '';
      if (!seg || /^\d+$/.test(seg) || seg.length < 4) continue;
      name = seg.replace(/\.(html?|aspx|php)$/i, '').replace(/-(in|for)-[a-z-]+$/, '').replace(/-(rentals?|hire|on-rent)$/, '').replace(/-/g, ' ').trim();
    }
    if (name.length < 4 || name.length > 60 || name.split(/\s+/).length > 7) continue;
    if (/^(index|home|services?|subservices|customers?|businesslist|vendorcart|cart|search|login|register|sitemap|thank you|casestudy)$/i.test(name) || /\bpages?$/i.test(name)) continue;
    if (!out.has(keyOf(name))) out.set(keyOf(name), { name, sub, url: u });
    if (out.size >= 600) break;
  }
  return Array.from(out.values());
}

/** reads the approved competitors that are due (older than a week, or all when forced); a few at a time */
export async function readCompetitors(db: SupabaseClient, opts: { force?: boolean; max?: number } = {}) {
  const sites = (await listCompetitors(db)).filter((s) => s.status === 'approved');
  const store = ((await getSetting(db, NAMES_KEY))?.value || {}) as Record<string, { at: string; names: CompetitorName[] }>;
  const due = sites.filter((s) => opts.force || !store[s.domain] || Date.now() - new Date(store[s.domain].at).getTime() > 7 * 86400e3);
  const todo = due.slice(0, opts.max || 3);
  const notes: string[] = [];
  for (const s of todo) {
    try {
      const names = await readSite(s.domain);
      if (names.length) store[s.domain] = { at: new Date().toISOString(), names };
      await db.from('competitor_sites').update({ names_count: names.length, last_read: new Date().toISOString(), note: names.length ? null : 'No product pages could be read (blocked or no sitemap)' }).eq('domain', s.domain);
      notes.push(`${s.domain}: ${names.length}`);
    } catch (e: any) { notes.push(`${s.domain}: failed`); }
  }
  if (todo.length) await putSetting(db, NAMES_KEY, store, 'Competitor product names (read from their public sitemaps)');
  return { read: todo.length, remaining: Math.max(due.length - todo.length, 0), notes };
}

async function allCompetitorNames(db: SupabaseClient) {
  const store = ((await getSetting(db, NAMES_KEY))?.value || {}) as Record<string, { at: string; names: CompetitorName[] }>;
  const sites = (await listCompetitors(db)).filter((s) => s.status === 'approved').map((s) => s.domain);
  const out: (CompetitorName & { domain: string })[] = [];
  for (const d of sites) for (const n of store[d]?.names || []) out.push({ ...n, domain: d });
  return out;
}

/* ------------------------------------------------------------ 2. AI cleaning (names only) */

const SYSTEM = `You help an event entertainment rental company in India (Retreat Arcade: interactive games, 360-degree and instant-print photo booths, VR simulators, AI experiences, arcade machines, team-building activities, brand activations for corporate events, weddings, college fests and birthdays) decide which products to add to its catalogue.

You receive the company's existing products, its services, and a list of names or real Google searches. For EVERY item return one clean entry.

Rules
- name: a short generic product name a customer would search ("Claw Machine", "Cold Fire Machine"). Not a company name, no city, no price, no "rental".
- kind: "product" (something rented and set up at an event), "service" (planning, decoration, catering, transport), "performer" (a person or act: anchor, DJ, singer, magician, artist) or "other".
- fit: "core" if it is an interactive game, photo or video booth, VR or AI experience, arcade or activity, or a display or tech item for events; "extra" if it is another rental or experience for the same customers (mascots, special effects, casino tables, stage props, inflatables); "off" if the company would not rent it (sarees, cakes, invitation cards, makeup, food).
- service_slug: the ONE best matching service slug from the list, or "".
- search_phrase: what a customer types to find it, lowercase, 2 to 5 words ("claw machine rental"). When given real searches, use the best real search.
- duplicate_of: if the company ALREADY has this same product under any name, copy that existing product's title EXACTLY; otherwise "".
- Different items that mean the same product must share the same name.
- Never invent prices, specifications or claims.`;

const SCHEMA = {
  type: 'object',
  properties: { items: { type: 'array', items: { type: 'object', properties: { source_name: { type: 'string' }, name: { type: 'string' }, category: { type: 'string' }, kind: { type: 'string' }, service_slug: { type: 'string' }, fit: { type: 'string' }, search_phrase: { type: 'string' }, duplicate_of: { type: 'string' } }, required: ['source_name', 'name', 'category', 'kind', 'service_slug', 'fit', 'search_phrase', 'duplicate_of'], additionalProperties: false } } },
  required: ['items'],
  additionalProperties: false,
} as const;

type Raw = { source_name: string; name: string; category: string; kind: string; service_slug: string; fit: string; search_phrase: string; duplicate_of: string };

async function askAi(payload: any): Promise<Raw[]> {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set');
  const client = new Anthropic();
  const res: any = await client.messages.create({
    model: GENERATOR_MODEL,
    max_tokens: 9000,
    system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA as any } } as any,
    messages: [{ role: 'user', content: JSON.stringify(payload) }],
  } as any);
  const block = res.content.find((b: any) => b.type === 'text');
  if (!block) throw new Error('Claude returned no text');
  return (JSON.parse(block.text).items as Raw[]) || [];
}

/** saves cleaned items: merges with ideas already known (never a second copy), inherits "have" and "not interested", hides what you own */
async function saveItems(db: SupabaseClient, items: Raw[], origin: { source: string; domainOf: (r: Raw) => { domain?: string; url?: string } | null }) {
  const { products, services } = await loadCatalog(db);
  const slugs = new Set(services.map((s) => s.slug));
  const { data: known } = await db.from('product_ideas').select('id, name, status, competitors, sources, competitor_urls').limit(3000);
  const ideas = (known as any[]) || [];
  const titles = products.map((p) => p.title);
  let saved = 0, have = 0, merged = 0;
  const seenNow = new Set<string>();

  for (const it of items) {
    const name = String(it.name || '').trim();
    if (name.length < 3 || name.length > 60) continue;
    const k = keyOf(name);
    if (seenNow.has(k)) continue;
    seenNow.add(k);
    const src = origin.domainOf(it);
    const existing = ideas.find((x) => keyOf(x.name) === k) || ideas.find((x) => sameProduct(x.name, name));
    if (existing) {
      // the same idea again: only remember that one more source has it
      const competitors = Array.from(new Set([...(existing.competitors || []), ...(src?.domain ? [src.domain] : [])]));
      const sources = Array.from(new Set([...(existing.sources || []), origin.source, ...(src?.domain ? [src.domain] : [])]));
      const urls = { ...(existing.competitor_urls || {}), ...(src?.domain && src.url ? { [src.domain]: src.url } : {}) };
      await db.from('product_ideas').update({ competitors, sources, competitor_urls: urls, updated_at: new Date().toISOString() }).eq('id', existing.id);
      merged++;
      continue;
    }
    const cat = coveredCategory(name, titles);
    const dup = titles.find((t) => keyOf(t) === keyOf(it.duplicate_of || '')) || titles.find((t) => sameProduct(t, name)) || (cat >= 3 ? `a category you already cover with ${cat} products` : undefined);
    const row: any = {
      name, category: String(it.category || '').trim(), service_slug: slugs.has(it.service_slug) ? it.service_slug : null,
      kind: ['product', 'service', 'performer', 'other'].includes(it.kind) ? it.kind : 'product',
      fit: ['core', 'extra', 'off'].includes(it.fit) ? it.fit : 'extra',
      search_phrase: String(it.search_phrase || name).toLowerCase().trim(),
      source: src?.domain ? 'competitor' : origin.source, sources: [origin.source, ...(src?.domain ? [src.domain] : [])],
      competitors: src?.domain ? [src.domain] : [], competitor_urls: src?.domain && src.url ? { [src.domain]: src.url } : {},
      status: dup ? 'have' : 'new', existing_match: dup || null, updated_at: new Date().toISOString(),
    };
    const ins = await db.from('product_ideas').insert(row);
    if (!ins.error) { saved++; if (dup) have++; ideas.push({ id: '', name, status: row.status, competitors: row.competitors, sources: row.sources, competitor_urls: row.competitor_urls }); }
  }
  return { saved, alreadyHave: have, merged };
}

/** the next batch of competitor names (not looked at yet) cleaned by the AI, plus a few of the AI's own ideas */
export async function findIdeas(db: SupabaseClient, opts: { runId?: string; chunk?: number } = {}) {
  const probe = await db.from('product_ideas').select('id').limit(1);
  if (probe.error) throw new Error('Run AUTO_PAGES_STEP12.sql and AUTO_PAGES_STEP13.sql in Supabase first.');
  const { products, services } = await loadCatalog(db);
  const names = await allCompetitorNames(db);
  const seen = new Set<string>(((await getSetting(db, SEEN_KEY))?.value?.keys as string[]) || []);
  const todo = names.filter((c) => !seen.has(keyOf(c.name)));
  const batch = todo.slice(0, opts.chunk || 55);
  await spend(db, opts.runId, COST.ai, 'cleaning competitor names');
  const { data: prev } = await db.from('product_ideas').select('name').limit(2000);
  const first = seen.size === 0;
  const items = await askAi({
    existing_products: products.map((p) => p.title),
    services: services.map((s) => ({ slug: s.slug, title: s.title })),
    items: batch.map((c) => c.name),
    also_suggest: `${first ? 15 : 6} more popular event products or experiences in India that customers rent and that are NOT in existing_products, items or already_suggested. Use source_name "(own idea)".`,
    already_suggested: ((prev as any[]) || []).map((r) => r.name).slice(0, 300),
  });
  const bySource = new Map(batch.map((c) => [keyOf(c.name), c]));
  const res = await saveItems(db, items, {
    source: 'ai',
    domainOf: (r) => { const c = bySource.get(keyOf(r.source_name)); return c ? { domain: c.domain, url: c.url } : null; },
  });
  await putSetting(db, SEEN_KEY, { keys: Array.from(new Set([...Array.from(seen), ...batch.map((c) => keyOf(c.name))])) }, 'Competitor product names already looked at');
  return { looked: batch.length, remaining: Math.max(todo.length - batch.length, 0), ...res };
}

/* ------------------------------------------------------------ 3. Google keyword ideas */

const HIRE = /\b(rental|rentals|rent|hire|on rent|for rent|booking|book)\b/i;
const INFO = /\b(how|what|why|meaning|definition|diy|make|making|free|download|software|app|course|training|job|jobs|salary|buy|price list|wholesale|manufacturer|supplier|for sale|second hand)\b/i;

/** What people really search around your products (Google Ads), cleaned into product ideas by the AI. */
export async function googleIdeas(db: SupabaseClient, runId?: string) {
  if (!dataForSeoConfigured()) throw new Error('DataForSEO is not connected.');
  const { products, services } = await loadCatalog(db);
  const seeds = Array.from(new Set([
    ...services.map((s) => `${s.title.replace(/\b(rentals?|services?|solutions?)\b/gi, '').replace(/\s+/g, ' ').trim()} rental`.toLowerCase()),
    ...products.slice(0, 12).map((p) => `${p.title.replace(/\b(rentals?)\b/gi, '').replace(/\s+/g, ' ').trim()} rental`.toLowerCase()),
    'event games rental', 'party games on rent', 'corporate event activities',
  ].filter(askable))).slice(0, 20);
  await spend(db, runId, COST.ideas, 'Google keyword ideas');
  const rows = await fetchKeywordIdeas(seeds, 700);
  const titles = products.map((p) => p.title);
  const good = rows
    .filter((r) => (r.volume ?? 0) >= 30 && !INFO.test(r.keyword))
    .filter((r) => HIRE.test(r.keyword) || /\b(for|at) (events?|party|parties|wedding|corporate|college|birthday)\b/i.test(r.keyword))
    .filter((r) => !titles.some((t) => sameProduct(t, r.keyword.replace(HIRE, ' ').replace(/\b(for|at|in|near me|events?|party|parties|wedding|corporate)\b/gi, ' '))))
    .sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0))
    .slice(0, 160);
  if (!good.length) return { keywords: rows.length, used: 0, saved: 0, alreadyHave: 0, merged: 0 };
  await spend(db, runId, COST.ai, 'cleaning Google ideas');
  const items = await askAi({
    existing_products: titles,
    services: services.map((s) => ({ slug: s.slug, title: s.title })),
    items: good.map((r) => r.keyword),
    note: 'These are REAL Google searches in India (most searched first). Group searches that mean the same product into one entry and use the best real search as search_phrase and as source_name.',
  });
  const res = await saveItems(db, items, { source: 'google', domainOf: () => null });
  return { keywords: rows.length, used: good.length, ...res };
}

/* ------------------------------------------------------------ 4. demand, trend, intent, enquiries, score */

export function trendOf(monthly?: number[]): { trend: 'rising' | 'flat' | 'falling' | null; peaks: number[] } {
  if (!monthly || monthly.length < 12) return { trend: null, peaks: [] };
  const recent = (monthly[9] + monthly[10] + monthly[11]) / 3;
  const prior = monthly.slice(0, 9).reduce((a, b) => a + b, 0) / 9;
  const trend = prior <= 0 ? null : recent >= prior * 1.25 ? 'rising' : recent <= prior * 0.75 ? 'falling' : 'flat';
  return { trend, peaks: [] };
}
export function peakMonths(monthly?: number[], months?: number[]): number[] {
  if (!monthly || !months || monthly.length < 12) return [];
  const sorted = monthly.slice().sort((a, b) => a - b);
  const median = (sorted[5] + sorted[6]) / 2;
  if (median <= 0) return [];
  const out = monthly.map((v, i) => (v >= median * 1.4 && v >= 30 ? months[i] : 0)).filter(Boolean);
  return Array.from(new Set(out));
}
export function confidenceOf(volume: number, comps: number, mentions: number, fromGoogle: boolean) {
  if (volume >= 100 && (comps >= 1 || mentions >= 1 || fromGoogle)) return 'high';
  if (volume >= 30 || comps >= 2 || mentions >= 1) return 'medium';
  return 'low';
}

export async function scoreIdeas(db: SupabaseClient, opts: { runId?: string; limit?: number } = {}) {
  if (!dataForSeoConfigured()) throw new Error('DataForSEO is not connected (add DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD in Vercel).');
  const { products, services } = await loadCatalog(db);
  const { data: rows } = await db.from('product_ideas').select('*').eq('status', 'new').limit(opts.limit || 60);
  const list = (rows as any[]) || [];
  if (!list.length) return { scored: 0, remaining: 0, strong: 0, weak: 0, have: 0 };
  await spend(db, opts.runId, COST.volumes, 'search volumes');

  const variantsOf = (r: any) => Array.from(new Set([r.search_phrase, `${r.name} rental`, `${r.name} on rent`, `${r.name} hire`, `${r.name} for events`, r.name].map((x) => String(x).toLowerCase().trim()))).filter(askable);
  const phrases = Array.from(new Set(list.flatMap(variantsOf)));
  const vols = await fetchSearchVolumes(phrases);
  const vol = new Map(vols.map((v) => [keyOf(v.keyword), v]));

  const { data: enq } = await db.from('contact_enquiries').select('message, event_type').order('created_at', { ascending: false }).limit(1500);
  const enqTokens = ((enq as any[]) || []).map((e) => tokens(`${e.event_type || ''} ${e.message || ''}`));
  const thin = new Map(services.map((s) => [s.slug, s.count]));
  const median = (() => { const c = services.map((s) => s.count).sort((a, b) => a - b); return c[Math.floor(c.length / 2)] || 0; })();

  let scored = 0;
  const tally: Record<string, number> = {};
  for (const r of list) {
    const variants: Record<string, number> = {};
    let best: any = null, hire = 0;
    for (const p of variantsOf(r)) {
      const v = vol.get(p);
      const n = v?.volume ?? 0;
      variants[p] = n;
      if (HIRE.test(p)) hire = Math.max(hire, n);
      if (v && (!best || n > (best.volume ?? 0))) best = v;
    }
    // demand = searches that mean HIRING it; if only the plain name has searches, a third of them is counted
    const plain = Math.max(variants[keyOf(r.name)] ?? 0, 0);
    const volume = hire > 0 ? hire : Math.round(plain * 0.3);
    const cpc = best?.cpc ?? 0;
    const competition = best?.competition ?? 0;
    const tr = trendOf(best?.monthly);
    const peaks = peakMonths(best?.monthly, best?.months);
    const nameTokens = tokens(r.name), phraseTokens = tokens(r.search_phrase || '');
    const hits = (set: Set<string>) => (set.size ? enqTokens.filter((t) => Array.from(set).every((w) => t.has(w))).length : 0);
    const mentions = Math.max(hits(nameTokens), phraseTokens.size >= 2 ? hits(phraseTokens) : 0);
    const comps: string[] = r.competitors || [];
    const fromGoogle = (r.sources || []).includes('google');
    const thinService = !!r.service_slug && (thin.get(r.service_slug) ?? 99) < median;
    const hireShare = plain > 0 && hire > 0 ? hire / Math.max(plain, hire) : 0;

    const demand = Math.min(100, 25 * log10(volume + 1));
    const score = Math.max(0, Math.min(100, Math.round(demand * 0.6 + Math.min(10, cpc * 20) + Math.min(20, comps.length * 10) + Math.min(36, mentions * 12) + (thinService ? 5 : 0) + (tr.trend === 'rising' ? 4 : 0) + (hireShare >= 0.5 ? 3 : 0) - (competition / 100) * 10)));
    const confidence = confidenceOf(volume, comps.length, mentions, fromGoogle);

    const why = [
      volume ? `${volume.toLocaleString('en-IN')} searches a month in India ${hire > 0 ? 'to hire it' : '(general searches, not hire-specific)'}` : 'few searches',
      hireShare ? `${Math.round(hireShare * 100)}% of all searches for it are about hiring` : '',
      tr.trend === 'rising' ? 'searches are rising' : tr.trend === 'falling' ? 'searches are falling' : '',
      comps.length ? `offered by ${comps.join(', ')}` : '',
      mentions ? `asked for in ${mentions} of your enquir${mentions > 1 ? 'ies' : 'y'}` : '',
      r.service_slug ? `fits ${services.find((s) => s.slug === r.service_slug)?.title || r.service_slug} (${thin.get(r.service_slug) ?? 0} products now${thinService ? ', a thin area' : ''})` : '',
    ].filter(Boolean).join(' · ');

    const strong = volume >= 30 || mentions >= 1 || comps.length >= 2;
    const cat = coveredCategory(r.name, products.map((p) => p.title));
    const dup = products.find((p) => sameProduct(p.title, r.name));
    const dupText = dup?.title || (cat >= 3 ? `a category you already cover with ${cat} products` : null);
    const status = dupText ? 'have' : strong ? 'scored' : 'weak';
    const up = await db.from('product_ideas').update({
      volume, variants, competition: Math.round(competition), cpc, hire_volume: hire, monthly: best?.monthly || null, trend: tr.trend, peak_months: peaks,
      enquiry_mentions: mentions, score, confidence, why, status, existing_match: dupText || r.existing_match || null, updated_at: new Date().toISOString(),
    }).eq('id', r.id);
    if (!up.error) { scored++; tally[status] = (tally[status] || 0) + 1; }
  }
  const { count } = await db.from('product_ideas').select('id', { count: 'exact', head: true }).eq('status', 'new');
  return { scored, remaining: count || 0, strong: tally.scored || 0, weak: tally.weak || 0, have: tally.have || 0 };
}

/** puts every checked idea back in the queue so the demand is measured again with the current method */
export async function recheckAll(db: SupabaseClient) {
  const { data } = await db.from('product_ideas').select('id').in('status', ['scored', 'weak']).limit(3000);
  const ids = ((data as any[]) || []).map((r) => r.id);
  for (let i = 0; i < ids.length; i += 200) await db.from('product_ideas').update({ status: 'new' }).in('id', ids.slice(i, i + 200));
  return { queued: ids.length };
}

/* ------------------------------------------------------------ 5. evidence: related searches and market price */

export async function enrichIdeas(db: SupabaseClient, opts: { runId?: string; limit?: number } = {}) {
  const { data } = await db.from('product_ideas').select('id, name, search_phrase, competitor_urls, related, price_seen').eq('status', 'scored').order('score', { ascending: false }).limit(60);
  const todo = ((data as any[]) || []).filter((r) => !r.related || (!r.price_seen && Object.keys(r.competitor_urls || {}).length)).slice(0, opts.limit || 12);
  if (!todo.length) return { enriched: 0 };
  if (dataForSeoConfigured()) await spend(db, opts.runId, todo.length * COST.serp, 'related searches');
  let enriched = 0;
  for (const r of todo) {
    const patch: any = {};
    if (!r.related && dataForSeoConfigured()) {
      try { const s = await fetchSerpInsights(String(r.search_phrase || r.name)); patch.related = { searches: s.related.slice(0, 6), questions: s.questions.slice(0, 4) }; } catch { /* optional */ }
    }
    // a price a competitor publishes: shown for information only, never copied into your product
    if (!r.price_seen) {
      const prices: number[] = [];
      let where = '';
      for (const [domain, url] of Object.entries(r.competitor_urls || {}) as [string, string][]) {
        try {
          const html = await getText(url, 12000);
          const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
          const m = title.match(/(?:₹|rs\.?|inr)\s*([\d,]{3,7})/i) || title.match(/@\s*([\d,]{3,7})/);
          const n = m ? Number(m[1].replace(/,/g, '')) : 0;
          if (n >= 100 && n <= 5000000) { prices.push(n); where = domain; }
        } catch { /* optional */ }
        await new Promise((x) => setTimeout(x, 400));
      }
      if (prices.length) patch.price_seen = { min: Math.min(...prices), max: Math.max(...prices), where };
    }
    if (Object.keys(patch).length) { const up = await db.from('product_ideas').update(patch).eq('id', r.id); if (!up.error) enriched++; }
  }
  return { enriched };
}

/* ------------------------------------------------------------ list, mark, top */

export async function listIdeas(db: SupabaseClient) {
  const probe = await db.from('product_ideas').select('id').limit(1);
  if (probe.error) return { ready: false as const };
  const v13 = await db.from('product_ideas').select('kind').limit(1);
  const { products, services } = await loadCatalog(db);
  const { data } = await db.from('product_ideas').select('*').order('score', { ascending: false, nullsFirst: false }).limit(2000);
  const rows = (data as any[]) || [];
  const upd: Promise<any>[] = [];
  for (const r of rows) {
    if (['scored', 'weak', 'new'].includes(r.status)) {
      const dup = products.find((p) => sameProduct(p.title, r.name));
      if (dup) { r.status = 'added'; r.existing_match = dup.title; upd.push(Promise.resolve(db.from('product_ideas').update({ status: 'added', existing_match: dup.title }).eq('id', r.id))); }
    }
  }
  // a whole category you already cover, or the same idea twice: folded away so the list shows distinct products only
  const titlesAll = products.map((p) => p.title);
  const keptNames: string[] = [];
  for (const r of rows.slice().sort((a, b) => (b.score || 0) - (a.score || 0))) {
    if (!['scored', 'weak'].includes(r.status)) continue;
    const cat = coveredCategory(r.name, titlesAll);
    const twin = keptNames.find((k) => sameProduct(k, r.name));
    if (cat >= 3) { r.status = 'have'; r.existing_match = `a category you already cover with ${cat} products`; }
    else if (twin) { r.status = 'merged'; r.existing_match = `same as ${twin}`; }
    else { keptNames.push(r.name); continue; }
    upd.push(Promise.resolve(db.from('product_ideas').update({ status: r.status, existing_match: r.existing_match }).eq('id', r.id)));
  }
  await Promise.all(upd);
  const visible = (r: any) => r.fit !== 'off' && (!r.kind || r.kind === 'product');
  const counts = {
    saved: rows.length,
    scored: rows.filter((r) => r.status === 'scored' && visible(r)).length,
    weak: rows.filter((r) => r.status === 'weak' && visible(r)).length,
    have: rows.filter((r) => ['have', 'added', 'merged'].includes(r.status)).length,
    hidden: rows.filter((r) => ['scored', 'weak'].includes(r.status) && !visible(r)).length,
    unchecked: rows.filter((r) => r.status === 'new').length,
  };
  const seen = ((await getSetting(db, SEEN_KEY))?.value?.keys as string[]) || [];
  const comps = v13.error ? [] : await listCompetitors(db);
  const names = await allCompetitorNames(db).catch(() => []);
  const demandByService = new Map<string, number>();
  rows.filter((r) => r.status === 'scored' && r.service_slug).forEach((r) => demandByService.set(r.service_slug, (demandByService.get(r.service_slug) || 0) + (r.volume || 0)));
  return {
    ready: true as const,
    step13: !v13.error,
    ideas: rows,
    counts,
    services: services.map((s) => ({ ...s, ideaDemand: demandByService.get(s.slug) || 0, ideas: rows.filter((r) => r.status === 'scored' && r.service_slug === s.slug).length })),
    productCount: products.length,
    dataForSeo: dataForSeoConfigured(),
    competitors: comps,
    competitorNames: { total: names.length, looked: seen.length },
    settings: await getIdeaSettings(db),
    runs: (await readRuns(db)).slice(0, 8),
  };
}

export async function markIdea(db: SupabaseClient, id: string, patch: { status?: string; feasibility?: string | null; notes?: string | null }) {
  const row: any = { updated_at: new Date().toISOString() };
  if (patch.status && ['have', 'dismissed', 'scored', 'new'].includes(patch.status)) row.status = patch.status;
  if (patch.feasibility !== undefined) row.feasibility = ['can', 'check', 'cannot'].includes(String(patch.feasibility)) ? patch.feasibility : null;
  if (patch.notes !== undefined) row.notes = String(patch.notes || '').slice(0, 500) || null;
  const { error } = await db.from('product_ideas').update(row).eq('id', id);
  if (error) throw error;
}

export async function setCompetitor(db: SupabaseClient, domain: string, status: 'approved' | 'ignored' | 'suggested') {
  const d = String(domain || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '').trim();
  if (!/^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/.test(d)) throw new Error('That does not look like a website address.');
  if (d === 'retreatarcade.in') throw new Error('That is your own website.');
  const { data: ex } = await db.from('competitor_sites').select('domain').eq('domain', d).maybeSingle();
  if (ex) await db.from('competitor_sites').update({ status }).eq('domain', d);
  else await db.from('competitor_sites').insert({ domain: d, status });
}

export async function topIdeas(db: SupabaseClient, n = 3) {
  const { data, error } = await db.from('product_ideas').select('id, name, score, volume, why, feasibility').eq('status', 'scored').eq('fit', 'core').order('score', { ascending: false }).limit(n + 6);
  if (error) return [];
  return ((data as any[]) || []).filter((r) => r.feasibility !== 'cannot').slice(0, n);
}

/* ------------------------------------------------------------ monthly automatic run (a small piece each morning) */

type Auto = { stage: 'idle' | 'read' | 'google' | 'clean' | 'score' | 'enrich'; runId?: string; started?: string; rounds?: number };

/**
 * Called by the daily 7 AM job. On the 1st of a month it starts a run and then does ONE small piece per morning
 * (reading competitors, Google ideas, cleaning, scoring, evidence) so it always fits the time the server allows.
 */
export async function autoStep(db: SupabaseClient, ctx: { istDate: number; msLeft: () => number }) {
  if (!dataForSeoConfigured() || !process.env.ANTHROPIC_API_KEY) return { summary: 'Skipped: DataForSEO or the AI key is not connected.' };
  const probe = await db.from('competitor_sites').select('domain').limit(1);
  if (probe.error) return { summary: 'Skipped: run AUTO_PAGES_STEP12.sql and AUTO_PAGES_STEP13.sql first.' };
  const settings = await getIdeaSettings(db);
  if (!settings.monthly) return { summary: 'Monthly product ideas run is switched off.' };
  let auto: Auto = (await getSetting(db, AUTO_KEY))?.value || { stage: 'idle' };
  if (auto.stage === 'idle') {
    if (ctx.istDate !== 1) return { summary: 'Next product ideas run: the 1st of next month.' };
    auto = { stage: 'read', runId: await startRun(db, 'schedule'), started: new Date().toISOString(), rounds: 0 };
  }
  if (ctx.msLeft() < 30000) return { summary: `Product ideas (${auto.stage}) continues tomorrow.` };
  const runId = auto.runId;
  const save = (a: Auto) => putSetting(db, AUTO_KEY, a, 'Progress of the monthly product ideas run');
  try {
    let summary = '';
    if (auto.stage === 'read') {
      const r = await readCompetitors(db, { force: true, max: 3 });
      summary = `Read ${r.read} competitor sites.`;
      await logStep(db, runId, { name: 'read', label: 'Competitor sites', ok: true, summary });
      auto = { ...auto, stage: r.remaining > 0 ? 'read' : 'google' };
    } else if (auto.stage === 'google') {
      const r = await googleIdeas(db, runId);
      summary = `Google ideas: ${r.saved} new from ${r.used} real searches.`;
      await logStep(db, runId, { name: 'google', label: 'Google keyword ideas', ok: true, summary }, { newIdeas: r.saved });
      auto = { ...auto, stage: 'clean', rounds: 0 };
    } else if (auto.stage === 'clean') {
      const r = await findIdeas(db, { runId, chunk: 45 });
      summary = `Cleaned ${r.looked} names, ${r.saved} new ideas.`;
      await logStep(db, runId, { name: 'clean', label: 'Competitor names', ok: true, summary }, { newIdeas: r.saved });
      auto = { ...auto, stage: r.remaining > 0 && (auto.rounds || 0) < 7 ? 'clean' : 'score', rounds: (auto.rounds || 0) + 1 };
    } else if (auto.stage === 'score') {
      const r = await scoreIdeas(db, { runId });
      summary = `Checked demand for ${r.scored} ideas, ${r.remaining} left.`;
      await logStep(db, runId, { name: 'score', label: 'Search demand', ok: true, summary });
      auto = { ...auto, stage: r.remaining > 0 && r.scored > 0 ? 'score' : 'enrich' };
    } else {
      const r = await enrichIdeas(db, { runId });
      summary = `Added evidence to ${r.enriched} ideas.`;
      await logStep(db, runId, { name: 'enrich', label: 'Evidence', ok: true, summary });
      const top = await topIdeas(db, 3);
      summary += top.length ? ` New product ideas with demand are ready. Top: ${top.map((t) => t.name).join(', ')}.` : '';
      auto = { stage: 'idle' };
    }
    await save(auto);
    return { summary: `Product ideas: ${summary}` };
  } catch (e: any) {
    await logStep(db, runId, { name: auto.stage, label: `Product ideas (${auto.stage})`, ok: false, summary: String(e?.message || e).slice(0, 200) });
    // a budget stop ends the run; anything else is tried again tomorrow
    if (/Budget reached/i.test(String(e?.message))) await save({ stage: 'idle' });
    throw e;
  }
}
