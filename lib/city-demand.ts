/**
 * "Check demand first": real monthly Google searches (India) for typical event phrases with a town's name,
 * so the owner can decide Full, Light or "areas only" before adding the town. One DataForSEO request (a few cents).
 */
import { askable, dataForSeoConfigured, fetchSearchVolumes } from '@/lib/dataforseo';

const PATTERNS = [
  'photo booth rental {c}', 'photo booth {c}', 'event organisers in {c}', 'event management {c}',
  'birthday party organisers {c}', 'corporate event {c}', 'games for events {c}', 'vr rental {c}',
  'selfie booth {c}', 'wedding event planners {c}',
];

export type Demand = { city: string; total: number; phrases: { phrase: string; volume: number }[]; suggestion: 'full' | 'light' | 'areas'; why: string };

export async function checkCityDemand(name: string, alias?: string): Promise<Demand> {
  if (!dataForSeoConfigured()) throw new Error('DataForSEO is not connected (add DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD in Vercel).');
  const names = Array.from(new Set([name, alias].map((x) => String(x || '').trim().toLowerCase()).filter((x) => x.length >= 3)));
  if (!names.length) throw new Error('Type a town name first.');
  const phrases = Array.from(new Set(names.flatMap((n) => PATTERNS.map((p) => p.replace('{c}', n))))).filter(askable);
  const rows = await fetchSearchVolumes(phrases);
  const by = new Map(rows.map((r) => [r.keyword.toLowerCase(), r.volume ?? 0]));
  const list = phrases.map((p) => ({ phrase: p, volume: by.get(p.toLowerCase()) ?? 0 })).sort((a, b) => b.volume - a.volume);
  const total = list.reduce((n, r) => n + r.volume, 0);
  // rough guide only: the owner decides
  const suggestion: Demand['suggestion'] = total >= 300 ? 'full' : total >= 40 ? 'light' : 'areas';
  const why = suggestion === 'full'
    ? 'Enough searches to support product pages in this town too.'
    : suggestion === 'light'
      ? 'Some searches: a city page and service pages are worth it; product pages can come later.'
      : 'Very few searches: list it under "Areas we cover" on the nearest city instead of giving it its own page.';
  return { city: name.trim(), total, phrases: list, suggestion, why };
}
