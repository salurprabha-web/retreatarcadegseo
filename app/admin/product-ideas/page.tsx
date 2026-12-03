'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { adminApi } from '@/components/admin/admin-api';

type Idea = {
  id: string; name: string; category: string | null; service_slug: string | null; fit: string; search_phrase: string | null; source: string;
  competitors: string[]; volume: number | null; competition: number | null; cpc: number | null; enquiry_mentions: number; score: number | null; why: string | null;
  status: string; existing_match: string | null;
};

const scoreColor = (n: number) => (n >= 60 ? 'bg-green-100 text-green-800' : n >= 40 ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-600');

export default function ProductIdeasAdmin() {
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState('');
  const [progress, setProgress] = useState('');
  const [service, setService] = useState('');
  const [view, setView] = useState<'ideas' | 'dismissed' | 'have' | 'weak'>('ideas');
  const [showOff, setShowOff] = useState(false);
  const [q, setQ] = useState('');
  const [show, setShow] = useState(30);

  const load = useCallback(async () => {
    try { setData(await adminApi('/api/admin/product-ideas', { action: 'list' })); } catch (e: any) { toast.error(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  /** one request is retried when the server answers slowly; finished work is saved, so a retry never repeats it */
  async function call(body: any) {
    let last: any;
    for (let i = 0; i < 3; i++) {
      try { return await adminApi('/api/admin/product-ideas', body); } catch (e: any) { last = e; if (/not set|Run AUTO_PAGES|not connected/i.test(e.message)) throw e; await new Promise((r) => setTimeout(r, 1500)); }
    }
    throw last;
  }

  async function findIdeas(refresh = false) {
    setBusy('find');
    try {
      setProgress('Reading competitor product lists and asking the AI to clean them into ideas...');
      const f = await call({ action: 'find', refresh });
      let remaining = 1, rounds = 0, total = 0;
      while (remaining > 0 && rounds < 12) {
        setProgress(`Checking real search demand (${total} done)...`);
        const s = await call({ action: 'score' });
        total += s.scored; remaining = s.remaining; rounds++;
        if (!s.scored) break;
      }
      toast.success(`Looked at ${f.looked} names, found ${f.saved} new ideas${f.alreadyHave ? ` (${f.alreadyHave} you already have were hidden)` : ''}. ${f.remaining > 0 ? `${f.remaining} more names wait: press Find ideas again.` : 'All competitor names are done.'}`);
      await load();
    } catch (e: any) { toast.error(e.message); }
    setBusy(''); setProgress('');
  }

  async function mark(i: Idea, status: string) {
    try { await call({ action: 'mark', id: i.id, status }); setData((d: any) => ({ ...d, ideas: d.ideas.map((x: Idea) => (x.id === i.id ? { ...x, status } : x)) })); } catch (e: any) { toast.error(e.message); }
  }

  const ideas: Idea[] = data?.ideas || [];
  const services: { slug: string; title: string; count: number }[] = data?.services || [];
  const svcTitle = (s: string | null) => services.find((x) => x.slug === s)?.title || '';

  const shown = useMemo(() => ideas
    .filter((i) => (view === 'ideas' ? i.status === 'scored' : view === 'dismissed' ? i.status === 'dismissed' : view === 'have' ? ['have', 'added'].includes(i.status) : i.status === 'weak'))
    .filter((i) => showOff || i.fit !== 'off')
    .filter((i) => !service || i.service_slug === service)
    .filter((i) => !q || i.name.toLowerCase().includes(q.toLowerCase())), [ideas, view, showOff, service, q]);

  const count = (st: string[]) => ideas.filter((i) => st.includes(i.status) && (showOff || i.fit !== 'off')).length;

  if (!data) return <div className="rounded-2xl border border-gray-200 bg-white p-8 text-center text-sm text-gray-500">Loading...</div>;
  if (data.ready === false) return <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900"><p className="font-semibold">One setup step first</p><p className="mt-1">Run <b>AUTO_PAGES_STEP12.sql</b> in Supabase (SQL Editor), then reload this page.</p></div>;

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="text-lg font-bold text-gray-900">Find products to add</h2>
        <p className="mt-1 text-sm text-gray-500">
          The AI only cleans up names. <b>Real data decides</b>: monthly Google searches across India, which competitors (EventsAdda, GoKapture) offer it, and how often your own enquiries ask for it.
          Anything you already have is never suggested, and anything you dismiss never comes back. You have {data.productCount} products now.
        </p>
        {!data.dataForSeo && <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">DataForSEO is not connected, so demand cannot be checked. Add DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD in Vercel.</p>}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button onClick={() => findIdeas(false)} disabled={!!busy || !data.dataForSeo}>{busy === 'find' ? 'Working, this takes a minute...' : 'Find ideas'}</Button>
          <Button variant="outline" onClick={() => findIdeas(true)} disabled={!!busy || !data.dataForSeo}>Refresh competitor lists too</Button>
          <span className="text-xs text-gray-500">
            {data.competitors.names ? `${data.competitors.looked} of ${data.competitors.names} competitor product names checked.` : 'Not run yet.'} Each run costs roughly 10 to 30 cents.
          </span>
        </div>
        {progress && <p className="mt-3 text-sm text-blue-700">{progress}</p>}

        {services.length > 0 && (
          <div className="mt-5">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">Your services and how many products each has</p>
            <div className="flex flex-wrap gap-2">
              {services.map((s) => (
                <button key={s.slug} onClick={() => setService(service === s.slug ? '' : s.slug)} className={`rounded-full border px-3 py-1 text-xs ${service === s.slug ? 'border-orange-500 bg-orange-50 font-semibold text-orange-700' : 'border-gray-200 text-gray-600'}`}>
                  {s.title} <b>{s.count}</b>
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          {([['ideas', `Ideas (${count(['scored'])})`], ['weak', `Weak demand (${count(['weak'])})`], ['have', `Already have (${count(['have', 'added'])})`], ['dismissed', `Not interested (${count(['dismissed'])})`]] as const).map(([k, l]) => (
            <button key={k} onClick={() => { setView(k); setShow(30); }} className={`rounded-full border px-3 py-1 text-sm ${view === k ? 'border-orange-500 bg-orange-50 font-semibold text-orange-700' : 'border-gray-200 text-gray-600'}`}>{l}</button>
          ))}
          <label className="ml-2 flex items-center gap-1.5 text-xs text-gray-500"><input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> Show items that do not fit your business</label>
          <Input className="ml-auto max-w-xs" placeholder="Search ideas" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>

        <div className="space-y-3">
          {shown.slice(0, show).map((i) => (
            <div key={i.id} className="rounded-xl border border-gray-200 p-4">
              <div className="flex flex-wrap items-start gap-3">
                <span className={`rounded-full px-2.5 py-1 text-sm font-bold ${scoreColor(i.score || 0)}`} title="Demand score out of 100">{i.score ?? '-'}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold text-gray-900">{i.name}</h3>
                    {i.fit === 'extra' && <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700">Extra</span>}
                    {i.fit === 'off' && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-500">Not your business</span>}
                    {i.service_slug && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] text-gray-600">{svcTitle(i.service_slug)}</span>}
                  </div>
                  <p className="mt-1 text-sm text-gray-600">{i.why || 'Not checked yet'}</p>
                  {i.existing_match && view === 'have' && <p className="mt-1 text-xs text-gray-400">Same as your product: {i.existing_match}</p>}
                  {i.search_phrase && <p className="mt-1 text-xs text-gray-400">People search: &quot;{i.search_phrase}&quot;{i.cpc ? ` · advertisers pay about ₹${Math.round(i.cpc * 85)} a click` : ''}{i.competition != null && i.volume ? ` · competition ${i.competition}/100` : ''}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {view === 'ideas' && (
                    <>
                      <Link href={`/admin/products-ai?name=${encodeURIComponent(i.name)}${i.category ? `&category=${encodeURIComponent(i.category)}` : ''}`}><Button size="sm">Add with AI</Button></Link>
                      <Button size="sm" variant="outline" onClick={() => mark(i, 'have')}>Already have it</Button>
                      <Button size="sm" variant="outline" onClick={() => mark(i, 'dismissed')}>Not interested</Button>
                    </>
                  )}
                  {view !== 'ideas' && i.status !== 'added' && <Button size="sm" variant="outline" onClick={() => mark(i, 'scored')}>Move back to ideas</Button>}
                </div>
              </div>
            </div>
          ))}
          {!shown.length && <div className="rounded-xl border border-dashed border-gray-300 p-8 text-center text-sm text-gray-500">{view === 'ideas' ? 'No ideas yet. Press Find ideas.' : 'Nothing here.'}</div>}
          {shown.length > show && <button className="text-sm font-medium text-orange-700 hover:underline" onClick={() => setShow(show + 30)}>Show more ({shown.length - show} left)</button>}
        </div>
      </section>
    </div>
  );
}
