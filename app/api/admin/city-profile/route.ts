import { NextResponse } from 'next/server';
import { adminDb, requireAdmin } from '@/lib/page-generator';
import { fillAllCityProfiles, fillCityProfile } from '@/lib/city-profile';
import { checkCityDemand } from '@/lib/city-demand';

export const runtime = 'nodejs';
export const maxDuration = 60;

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const list = (v: unknown) => (Array.isArray(v) ? v : String(v || '').split(/[\n,]/)).map((x) => String(x).trim()).filter(Boolean);

export async function GET(req: Request) {
  if (!(await requireAdmin(req))) return NextResponse.json({ error: 'Not signed in as admin' }, { status: 401 });
  const { data, error } = await adminDb().from('locations').select('*').order('city');
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ cities: data });
}

/**
 * POST { action: 'autofill', id }       -> fills the EMPTY fields of one city (AI, or the hand-written details)
 * POST { action: 'autofill_all' }       -> the same for every city
 * POST { id?, city, state, alias, areas, venues, nearby, local_notes, geo_lat, geo_lng, is_active }
 *      -> add or update a city. Empty profile fields are then filled automatically (send autofill:false to skip).
 */
export async function POST(req: Request) {
  if (!(await requireAdmin(req))) return NextResponse.json({ error: 'Not signed in as admin' }, { status: 401 });
  try {
    const b = await req.json();
    const db = adminDb();

    if (b.action === 'autofill') {
      const { data: row } = await db.from('locations').select('*').eq('id', b.id).single();
      if (!row) return NextResponse.json({ error: 'City not found' }, { status: 404 });
      return NextResponse.json(await fillCityProfile(db, row));
    }
    if (b.action === 'autofill_all') return NextResponse.json({ results: await fillAllCityProfiles(db) });

    if (b.action === 'demand') return NextResponse.json(await checkCityDemand(String(b.city || ''), b.alias));

    if (b.action === 'set_mode') {
      const mode = b.mode === 'light' ? 'light' : 'full';
      if (mode === 'light') {
        // a city that already has product pages (drafts or live) stays Full, so no page is left without a home
        const { count } = await db.from('product_location_pages').select('id', { count: 'exact', head: true }).eq('location_id', b.id);
        if ((count || 0) > 0) return NextResponse.json({ error: `This city already has ${count} product pages (drafts or published), so it stays Full. Light is for cities without product pages yet.` }, { status: 400 });
      }
      const { error } = await db.from('locations').update({ page_mode: mode }).eq('id', b.id);
      if (error) return NextResponse.json({ error: /page_mode/.test(error.message) ? 'Run AUTO_PAGES_STEP11.sql in Supabase first.' : error.message }, { status: 400 });
      return NextResponse.json({ success: true, mode });
    }

    if (!b.city?.trim()) return NextResponse.json({ error: 'City name is required' }, { status: 400 });
    const row: any = {
      city: b.city.trim(),
      state: b.state?.trim() || null,
      alias: b.alias?.trim() || null,
      areas: list(b.areas),
      venues: list(b.venues),
      nearby: list(b.nearby),
      local_notes: b.local_notes?.trim() || null,
      geo_lat: b.geo_lat === '' || b.geo_lat == null ? null : Number(b.geo_lat),
      geo_lng: b.geo_lng === '' || b.geo_lng == null ? null : Number(b.geo_lng),
      is_active: !!b.is_active,
    };
    if (b.page_mode === 'light' || b.page_mode === 'full') row.page_mode = b.page_mode;
    let id: string = b.id;
    let modeNote = '';
    const save = async (r: any) => {
      if (b.id) { const { error } = await db.from('locations').update(r).eq('id', b.id); return error; }
      const ins = await db.from('locations').insert({ ...r, slug: slugify(b.slug || b.city) }).select('id').single();
      if (!ins.error) id = (ins.data as any).id;
      return ins.error;
    };
    let err = await save(row);
    if (err && /page_mode/.test(err.message || '')) {
      // before STEP11 the Full/Light setting cannot be stored: save the rest, and say so
      delete row.page_mode;
      modeNote = 'Saved as a Full city: run AUTO_PAGES_STEP11.sql to use Light cities.';
      err = await save(row);
    }
    if (err) throw err;

    // the new or edited city: fill whatever is still empty
    let fill: any = null;
    if (b.autofill !== false) {
      try {
        const { data: saved } = await db.from('locations').select('*').eq('id', id).single();
        if (saved) fill = await fillCityProfile(db, saved);
      } catch (e: any) { fill = { filled: [], source: 'none', note: String(e?.message || e).slice(0, 140) }; }
    }
    return NextResponse.json({ success: true, id, fill, modeNote });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Failed' }, { status: 500 });
  }
}
