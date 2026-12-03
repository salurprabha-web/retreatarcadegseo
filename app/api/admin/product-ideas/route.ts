import { NextResponse } from 'next/server';
import { adminDb, requireAdmin } from '@/lib/page-generator';
import { findIdeas, listIdeas, scoreIdeas } from '@/lib/product-ideas';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * POST (admin only)
 *  list                       -> every idea, the services with their product counts, setup state
 *  find   { refresh? }        -> read the next competitor names and let the AI clean them into ideas (no demand data yet)
 *  score                      -> real search demand + competitors + your enquiries, then a score
 *  mark   { id, status }      -> have | dismissed | new   (have and dismissed are never suggested again)
 */
export async function POST(req: Request) {
  if (!(await requireAdmin(req))) return NextResponse.json({ error: 'Not signed in as admin' }, { status: 401 });
  try {
    const b = await req.json().catch(() => ({}));
    const db = adminDb();

    if (b.action === 'list') return NextResponse.json(await listIdeas(db));
    if (b.action === 'find') return NextResponse.json(await findIdeas(db, { refreshCompetitors: !!b.refresh }));
    if (b.action === 'score') return NextResponse.json(await scoreIdeas(db, { limit: 60 }));

    if (b.action === 'mark') {
      const status = ['have', 'dismissed', 'scored', 'new'].includes(b.status) ? b.status : null;
      if (!status || !b.id) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
      const { error } = await db.from('product_ideas').update({ status, updated_at: new Date().toISOString() }).eq('id', b.id);
      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Failed' }, { status: 500 });
  }
}
