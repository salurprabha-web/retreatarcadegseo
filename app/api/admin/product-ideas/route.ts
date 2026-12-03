import { NextResponse } from 'next/server';
import { adminDb, requireAdmin } from '@/lib/page-generator';
import {
  discoverCompetitors, enrichIdeas, findIdeas, googleIdeas, listIdeas, logStep, markIdea, readCompetitors, recheckAll, saveIdeaSettings, scoreIdeas, setCompetitor, startRun, topIdeas,
} from '@/lib/product-ideas';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * POST (admin only). Every step is small, saves as it goes and is safe to repeat.
 *  list                                  -> ideas, services, competitors, settings, last runs
 *  run_start                             -> a new run (its cost is counted against the budget)
 *  discover   { runId }                  -> websites ranking in Google India for your product searches (suggested, you approve)
 *  read       { runId, force? }          -> read the next approved competitors' product names
 *  google     { runId }                  -> real Google searches around your products, cleaned into ideas
 *  find       { runId }                  -> the next batch of competitor names, cleaned into ideas
 *  score      { runId }                  -> real demand, trend, intent, enquiries, score
 *  enrich     { runId }                  -> related searches and competitor price seen
 *  mark       { id, status?, feasibility?, notes? }
 *  competitor { domain, status }         -> approved | ignored | suggested
 *  settings   { budget?, monthly? }
 *  top        { n? }                     -> best ideas (for the dashboard)
 */
export async function POST(req: Request) {
  if (!(await requireAdmin(req))) return NextResponse.json({ error: 'Not signed in as admin' }, { status: 401 });
  const db = adminDb();
  let step = '';
  const b = await req.json().catch(() => ({} as any));
  const runId: string | undefined = b.runId || undefined;
  const wrap = async <T,>(name: string, label: string, fn: () => Promise<T>, summarise: (r: T) => string, newIdeas?: (r: T) => number) => {
    step = name;
    const r = await fn();
    await logStep(db, runId, { name, label, ok: true, summary: summarise(r) }, { newIdeas: newIdeas ? newIdeas(r) : 0 });
    return r;
  };
  try {
    switch (b.action) {
      case 'list': return NextResponse.json(await listIdeas(db));
      case 'run_start': return NextResponse.json({ runId: await startRun(db, 'manual') });
      case 'top': return NextResponse.json({ ideas: await topIdeas(db, Math.min(Number(b.n) || 3, 10)) });
      case 'settings': return NextResponse.json(await saveIdeaSettings(db, { budget: b.budget, monthly: b.monthly }));
      case 'mark':
        if (!b.id) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
        await markIdea(db, b.id, { status: b.status, feasibility: b.feasibility, notes: b.notes });
        return NextResponse.json({ success: true });
      case 'competitor':
        await setCompetitor(db, b.domain, ['approved', 'ignored', 'suggested'].includes(b.status) ? b.status : 'suggested');
        return NextResponse.json({ success: true });
      case 'discover': return NextResponse.json(await wrap('discover', 'Looking for competitors', () => discoverCompetitors(db, runId), (r) => `Searched ${r.searched} of your product phrases, found ${r.found} websites, ${r.added} new ones to approve.`));
      case 'read': return NextResponse.json(await wrap('read', 'Competitor product lists', () => readCompetitors(db, { force: !!b.force, max: 3 }), (r) => `Read ${r.read} sites (${r.notes.join(', ')}).`));
      case 'google': return NextResponse.json(await wrap('google', 'Google keyword ideas', () => googleIdeas(db, runId), (r) => `${r.keywords} real searches found, ${r.used} used, ${r.saved} new ideas.`, (r) => r.saved));
      case 'find': return NextResponse.json(await wrap('find', 'Competitor names to ideas', () => findIdeas(db, { runId }), (r) => `Cleaned ${r.looked} names: ${r.saved} new ideas, ${r.merged} already known, ${r.alreadyHave} you already have.`, (r) => r.saved));
      case 'score': return NextResponse.json(await wrap('score', 'Search demand', () => scoreIdeas(db, { runId }), (r) => `Checked demand for ${r.scored} ideas: ${r.strong} with real demand, ${r.weak} weak, ${r.have} you already cover. ${r.remaining} left.`));
      case 'recheck': return NextResponse.json(await recheckAll(db));
      case 'enrich': return NextResponse.json(await wrap('enrich', 'Evidence', () => enrichIdeas(db, { runId }), (r) => `Added related searches and prices to ${r.enriched} ideas.`));
      default: return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
    }
  } catch (e: any) {
    const msg = e?.message || 'Failed';
    // a failed step is written to the run report, then the screen can carry on with the next step
    if (runId && step) await logStep(db, runId, { name: step, label: step, ok: false, summary: String(msg).slice(0, 200) }).catch(() => {});
    return NextResponse.json({ error: msg }, { status: /Budget reached/i.test(msg) ? 402 : 500 });
  }
}
