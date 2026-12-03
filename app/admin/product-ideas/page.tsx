'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { adminApi } from '@/components/admin/admin-api';

type Idea = {
  id: string; name: string; category: string | null; service_slug: string | null; fit: string; kind: string; search_phrase: string | null; source: string; sources: string[];
  competitors: string[]; competitor_urls: Record<string, string> | null; volume: number | null; variants: Record<string, number> | null; hire_volume: number | null; competition: number | null; cpc: number | null;
  monthly: number[] | null; trend: string | null; peak_months: number[] | null; price_seen: { min: number; max: number; where: string } | null; related: { searches: string[]; questions: string[] } | null;
  enquiry_mentions: number; score: number | null; confidence: string | null; why: string | null; status: string; existing_match: string | null; feasibility: string | null; notes: string | null;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const scoreColor = (n: number) => (n >= 60 ? 'bg-green-100 text-green-800' : n >= 40 ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-600');
const confColor = (c: string | null) => (c === 'high' ? 'bg-green-50 text-green-700' : c === 'medium' ? 'bg-amber-50 text-amber-700' : 'bg-gray-100 text-gray-500');
const inr = (n: number) => '₹' + n.toLocaleString('en-IN');
const fmtTime = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

type Tab = 'ideas' | 'weak' | 'have' | 'dismissed' | 'cannot' | 'competitors';

export default function ProductIdeasAdmin() {
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState('');
  const [progress, setProgress] = useState('');
  const [tab, setTab] = useState<Tab>('ideas');
  const [service, setService] = useState('');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'score' | 'volume' | 'rising'>('score');
  const [conf, setConf] = useState('');
  const [showOff, setShowOff] = useState(false);
  const [showOther, setShowOther] = useState(false);
  const [open, setOpen] = useState('');
  const [show, setShow] = useState(30);
  const [discover, setDiscover] = useState(true);
  const [budget, setBudget] = useState('2');
  const [domain, setDomain] = useState('');

  const load = useCallback(async () => {
    try { const r = await adminApi('/api/admin/product-ideas', { action: 'list' }); setData(r); if (r.settings) setBudget(String(r.settings.budget)); } catch (e: any) { toast.error(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  /** a slow answer is retried; every step saves as it goes, so a retry never loses or repeats work. Setup and budget problems are not retried. */
  async function call(body: any, tries = 3) {
    let last: any;
    for (let i = 0; i < tries; i++) {
      try { return await adminApi('/api/admin/product-ideas', body); } catch (e: any) {
        last = e;
        if (/not set|Run AUTO_PAGES|not connected|Budget reached|not signed/i.test(e.message)) throw e;
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
    throw last;
  }

  async function runAll() {
    setBusy('run');
    const problems: string[] = [];
    let runId = '';
    try {
      runId = (await call({ action: 'run_start' })).runId;
      const step = async (label: string, body: any, loop?: (r: any) => boolean, max = 1) => {
        for (let i = 0; i < max; i++) {
          setProgress(`${label}${max > 1 ? ` (round ${i + 1})` : ''}...`);
          try {
            const r = await call({ ...body, runId });
            if (!loop || !loop(r)) return;
          } catch (e: any) {
            if (/Budget reached/i.test(e.message)) throw e;
            problems.push(`${label}: ${e.message}`);
            return;
          }
        }
      };
      if (discover) await step('Looking for competitors in Google', { action: 'discover' });
      await step('Reading competitor product lists', { action: 'read' }, (r) => r.remaining > 0, 4);
      await step('Finding what people search for around your products', { action: 'google' });
      await step('Cleaning competitor names into ideas', { action: 'find' }, (r) => r.remaining > 0 && r.looked > 0, 3);
      await step('Checking real search demand', { action: 'score' }, (r) => r.remaining > 0 && r.scored > 0, 8);
      await step('Adding related searches and competitor prices', { action: 'enrich' }, (r) => r.enriched > 0, 3);
      toast.success(problems.length ? `Done with ${problems.length} problem${problems.length > 1 ? 's' : ''}: see the run report.` : 'Done. Read the Ideas list.');
    } catch (e: any) { toast.error(e.message); }
    setBusy(''); setProgress('');
    await load();
  }

  /** measures the demand of every idea again with the current method (hire searches versus the plain name) */
  async function recheck() {
    if (!window.confirm('Measure the demand of every idea again? It costs a few cents and replaces the old numbers.')) return;
    setBusy('recheck');
    try {
      const runId = (await call({ action: 'run_start' })).runId;
      await call({ action: 'recheck' });
      for (let i = 0; i < 10; i++) {
        setProgress(`Re-checking demand (round ${i + 1})...`);
        const r = await call({ action: 'score', runId });
        if (!r.scored || r.remaining <= 0) break;
      }
      toast.success('Demand measured again.');
    } catch (e: any) { toast.error(e.message); }
    setBusy(''); setProgress('');
    await load();
  }

  async function mark(i: Idea, patch: any) {
    try { await call({ action: 'mark', id: i.id, ...patch }, 1); setData((d: any) => ({ ...d, ideas: d.ideas.map((x: Idea) => (x.id === i.id ? { ...x, ...(patch.status ? { status: patch.status } : {}), ...(patch.feasibility !== undefined ? { feasibility: patch.feasibility } : {}), ...(patch.notes !== undefined ? { notes: patch.notes } : {}) } : x)) })); } catch (e: any) { toast.error(e.message); }
  }
  async function site(d: string, status: string) {
    try { await call({ action: 'competitor', domain: d, status }, 1); setDomain(''); await load(); } catch (e: any) { toast.error(e.message); }
  }
  async function saveSettings(patch: any) {
    try { const r = await call({ action: 'settings', ...patch }, 1); setData((d: any) => ({ ...d, settings: r })); setBudget(String(r.budget)); toast.success('Saved'); } catch (e: any) { toast.error(e.message); }
  }

  const ideas: Idea[] = data?.ideas || [];
  const services: any[] = data?.services || [];
  const svcTitle = (s: string | null) => services.find((x) => x.slug === s)?.title || '';
  const cannot = (i: Idea) => i.feasibility === 'cannot';

  const shown = useMemo(() => {
    let l = ideas.filter((i) => {
      if (tab === 'ideas') return i.status === 'scored' && !cannot(i);
      if (tab === 'weak') return i.status === 'weak';
      if (tab === 'have') return ['have', 'added', 'merged'].includes(i.status);
      if (tab === 'dismissed') return i.status === 'dismissed';
      if (tab === 'cannot') return i.status === 'scored' && cannot(i);
      return false;
    });
    l = l.filter((i) => (showOff || i.fit !== 'off') && (showOther || !i.kind || i.kind === 'product') && (!service || i.service_slug === service) && (!conf || i.confidence === conf) && (!q || i.name.toLowerCase().includes(q.toLowerCase())));
    if (sort === 'volume') l = l.slice().sort((a, b) => (b.volume || 0) - (a.volume || 0));
    else if (sort === 'rising') l = l.slice().sort((a, b) => Number(b.trend === 'rising') - Number(a.trend === 'rising') || (b.score || 0) - (a.score || 0));
    return l;
  }, [ideas, tab, showOff, showOther, service, conf, q, sort]);

  const countOf = (t: Tab) => ideas.filter((i) => (showOff || i.fit !== 'off') && (showOther || !i.kind || i.kind === 'product') && (t === 'ideas' ? i.status === 'scored' && !cannot(i) : t === 'weak' ? i.status === 'weak' : t === 'have' ? ['have', 'added', 'merged'].includes(i.status) : t === 'dismissed' ? i.status === 'dismissed' : i.status === 'scored' && cannot(i))).length;

  function exportCsv() {
    const esc = (v: any) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const lines = [['Idea', 'Score', 'Confidence', 'Searches per month (India)', 'Trend', 'Service', 'Competitors', 'Enquiries', 'Price seen', 'You can supply it', 'Notes', 'Why'].map(esc).join(',')];
    shown.forEach((i) => lines.push([i.name, i.score, i.confidence, i.volume, i.trend, svcTitle(i.service_slug), (i.competitors || []).join('; '), i.enquiry_mentions, i.price_seen ? `${i.price_seen.min}-${i.price_seen.max}` : '', i.feasibility || '', i.notes || '', i.why].map(esc).join(',')));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = 'product-ideas.csv';
    a.click();
  }

  if (!data) return <div className="rounded-2xl border border-gray-200 bg-white p-8 text-center text-sm text-gray-500">Loading...</div>;
  if (data.ready === false) return <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900"><p className="font-semibold">One setup step first</p><p className="mt-1">Run <b>AUTO_PAGES_STEP12.sql</b> and then <b>AUTO_PAGES_STEP13.sql</b> in Supabase (SQL Editor), then reload this page.</p></div>;

  const lastRun = data.runs?.[0];
  const suggested = (data.competitors || []).filter((c: any) => c.status === 'suggested');

  return (
    <div className="space-y-6">
      {!data.step13 && <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Run <b>AUTO_PAGES_STEP13.sql</b> in Supabase to switch on competitor discovery, trends, prices and notes.</div>}

      <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="text-lg font-bold text-gray-900">Find products to add</h2>
        <p className="mt-1 text-sm text-gray-500">
          Ideas come from websites that rank in Google for your products (you approve each), real Google searches around your products, your own enquiries, and a few from the AI. <b>Real data decides</b>: monthly searches across India, buying intent, trend and season, competitors that offer it.
          Anything you already have is never suggested, and anything you dismiss never comes back. You have {data.productCount} products now.
        </p>
        {!data.dataForSeo && <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">DataForSEO is not connected, so demand cannot be checked. Add DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD in Vercel.</p>}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button onClick={runAll} disabled={!!busy || !data.dataForSeo || !data.step13}>{busy === 'run' ? 'Working, a few minutes...' : 'Find ideas'}</Button>
          <label className="flex items-center gap-1.5 text-sm text-gray-600"><input type="checkbox" checked={discover} onChange={(e) => setDiscover(e.target.checked)} /> Also look for new competitors</label>
          <span className="ml-auto flex items-center gap-2 text-sm text-gray-600">
            Budget per run $<Input className="w-20" value={budget} onChange={(e) => setBudget(e.target.value)} />
            <Button variant="outline" size="sm" onClick={() => saveSettings({ budget: Number(budget) })}>Save</Button>
          </span>
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm text-gray-600">
          <input type="checkbox" checked={!!data.settings?.monthly} onChange={(e) => saveSettings({ monthly: e.target.checked })} />
          Run automatically on the 1st of every month (a small step each morning, shown in the daily report)
        </label>
        <p className="mt-2 text-xs text-gray-400">A full run costs roughly $0.50 to $1.50 and stops when it reaches the budget. Everything done so far is always saved. {data.competitorNames?.total ? `${data.competitorNames.looked} of ${data.competitorNames.total} competitor product names looked at so far.` : ''}</p>
        {progress && <p className="mt-3 text-sm text-blue-700">{progress}</p>}

        {data.counts && (
          <div className="mt-4 rounded-xl border border-gray-200 p-3 text-sm text-gray-700">
            <b>Your list now ({data.counts.saved} names saved):</b> {data.counts.scored} ideas with real demand · {data.counts.weak} weak demand · {data.counts.have} you already have or cover · {data.counts.hidden} hidden (services, performers or not your business){data.counts.unchecked ? ` · ${data.counts.unchecked} waiting for a demand check` : ''}.
            {data.counts.hidden > 0 && <button className="ml-2 font-semibold text-orange-700 hover:underline" onClick={() => { setShowOther(true); setShowOff(true); }}>Show hidden ones</button>}
            <button className="ml-3 font-semibold text-orange-700 hover:underline" onClick={recheck} disabled={!!busy}>Re-check demand for all ideas</button>
          </div>
        )}

        {lastRun && (
          <div className="mt-4 rounded-xl bg-gray-50 p-3 text-sm">
            <p><b>Last run:</b> {fmtTime(lastRun.at)} IST ({lastRun.trigger === 'schedule' ? 'automatic' : 'started by you'}), cost about ${Number(lastRun.cost).toFixed(2)}, {lastRun.newIdeas} names added to your list{lastRun.problems?.length ? `, ${lastRun.problems.length} problem${lastRun.problems.length > 1 ? 's' : ''}` : ', no problems'}.</p>
            <ul className="mt-2 space-y-0.5 text-xs text-gray-600">
              {lastRun.steps.map((s: any, i: number) => <li key={i} className={s.ok ? '' : 'text-red-700'}>{s.ok ? '✓' : '✗'} {s.label}: {s.summary}</li>)}
            </ul>
          </div>
        )}
      </section>

      {services.length > 0 && (
        <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:p-6">
          <h3 className="mb-3 font-semibold text-gray-900">Your services: products now and demand waiting</h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-sm">
              <thead className="text-xs uppercase tracking-wide text-gray-400"><tr><th className="py-1 text-left">Service</th><th className="text-right">Products now</th><th className="text-right">Ideas</th><th className="text-right">Searches a month (all ideas)</th></tr></thead>
              <tbody>
                {services.map((s) => (
                  <tr key={s.slug} className="border-t border-gray-100 cursor-pointer hover:bg-gray-50" onClick={() => setService(service === s.slug ? '' : s.slug)}>
                    <td className={`py-1.5 ${service === s.slug ? 'font-semibold text-orange-700' : 'text-gray-800'}`}>{s.title}</td>
                    <td className="text-right">{s.count}</td><td className="text-right">{s.ideas}</td><td className="text-right">{s.ideaDemand.toLocaleString('en-IN')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-gray-400">Click a service to filter the ideas below.</p>
        </section>
      )}

      <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          {([['ideas', `Ideas (${countOf('ideas')})`], ['weak', `Weak demand (${countOf('weak')})`], ['have', `Already have (${countOf('have')})`], ['dismissed', `Not interested (${countOf('dismissed')})`], ['cannot', `Can't supply (${countOf('cannot')})`], ['competitors', `Competitors (${(data.competitors || []).length})`]] as const).map(([k, l]) => (
            <button key={k} onClick={() => { setTab(k as Tab); setShow(30); }} className={`rounded-full border px-3 py-1 text-sm ${tab === k ? 'border-orange-500 bg-orange-50 font-semibold text-orange-700' : 'border-gray-200 text-gray-600'}`}>{l}{k === 'competitors' && suggested.length ? ` · ${suggested.length} to approve` : ''}</button>
          ))}
        </div>

        {tab === 'competitors' ? (
          <div className="space-y-3">
            <p className="text-sm text-gray-500">Websites found in Google for your product searches. Approve the ones you consider real competitors: their product names feed the ideas. Nothing is copied except names, and sites that ask robots to stay out are skipped.</p>
            <div className="flex gap-2"><Input placeholder="Add a website, for example example.com" value={domain} onChange={(e) => setDomain(e.target.value)} /><Button variant="outline" onClick={() => site(domain, 'approved')} disabled={!domain}>Approve this site</Button></div>
            {(data.competitors || []).map((c: any) => (
              <div key={c.domain} className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 p-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-gray-900">{c.domain} <span className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-semibold ${c.status === 'approved' ? 'bg-green-50 text-green-700' : c.status === 'ignored' ? 'bg-gray-100 text-gray-500' : 'bg-amber-50 text-amber-700'}`}>{c.status === 'suggested' ? 'to approve' : c.status}</span></p>
                  <p className="text-xs text-gray-500">{c.hits ? `Appeared in ${c.hits} of your product searches. ` : ''}{c.names_count ? `${c.names_count} product names read` : 'Not read yet'}{c.last_read ? `, ${fmtTime(c.last_read)}` : ''}{c.note ? `. ${c.note}` : ''}</p>
                </div>
                {c.status !== 'approved' && <Button size="sm" onClick={() => site(c.domain, 'approved')}>Approve</Button>}
                {c.status !== 'ignored' && <Button size="sm" variant="outline" onClick={() => site(c.domain, 'ignored')}>Ignore</Button>}
              </div>
            ))}
            {!(data.competitors || []).length && <p className="text-sm text-gray-400">None yet. Press Find ideas with &quot;look for new competitors&quot; ticked.</p>}
          </div>
        ) : (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
              <Input className="max-w-[220px]" placeholder="Search ideas" value={q} onChange={(e) => setQ(e.target.value)} />
              <select className="p-2 text-sm" value={sort} onChange={(e) => setSort(e.target.value as any)}><option value="score">Sort: best score</option><option value="volume">Sort: most searches</option><option value="rising">Sort: rising first</option></select>
              <select className="p-2 text-sm" value={conf} onChange={(e) => setConf(e.target.value)}><option value="">Any confidence</option><option value="high">High confidence</option><option value="medium">Medium</option><option value="low">Low</option></select>
              <label className="flex items-center gap-1.5 text-xs text-gray-500"><input type="checkbox" checked={showOther} onChange={(e) => setShowOther(e.target.checked)} /> Include services and performers</label>
              <label className="flex items-center gap-1.5 text-xs text-gray-500"><input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> Include items that do not fit</label>
              <Button size="sm" variant="outline" className="ml-auto" onClick={exportCsv} disabled={!shown.length}>Download (CSV)</Button>
            </div>

            <div className="space-y-3">
              {shown.slice(0, show).map((i) => (
                <div key={i.id} className="rounded-xl border border-gray-200 p-4">
                  <div className="flex flex-wrap items-start gap-3">
                    <span className={`rounded-full px-2.5 py-1 text-sm font-bold ${scoreColor(i.score || 0)}`} title="Demand score out of 100">{i.score ?? '-'}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold text-gray-900">{i.name}</h3>
                        {i.confidence && <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${confColor(i.confidence)}`}>{i.confidence} confidence</span>}
                        {i.trend === 'rising' && <span className="rounded-full bg-green-50 px-2 py-0.5 text-[11px] font-semibold text-green-700">Rising</span>}
                        {i.trend === 'falling' && <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">Falling</span>}
                        {!!i.peak_months?.length && <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700">Peak: {i.peak_months.map((m) => MONTHS[m - 1]).join(', ')}</span>}
                        {i.fit === 'extra' && <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700">Extra</span>}
                        {i.fit === 'off' && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-500">Not your business</span>}
                        {i.kind && i.kind !== 'product' && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] text-gray-500">{i.kind}</span>}
                        {i.service_slug && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] text-gray-600">{svcTitle(i.service_slug)}</span>}
                      </div>
                      <p className="mt-1 text-sm text-gray-600">{i.why || 'Not checked yet'}</p>
                      {i.price_seen && <p className="mt-1 text-xs text-gray-500">Competitor price seen: {i.price_seen.min === i.price_seen.max ? inr(i.price_seen.min) : `${inr(i.price_seen.min)} to ${inr(i.price_seen.max)}`} on {i.price_seen.where} (information only)</p>}
                      {i.existing_match && tab === 'have' && <p className="mt-1 text-xs text-gray-400">Same as your product: {i.existing_match}</p>}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {tab === 'ideas' && (
                        <>
                          <Link href={`/admin/products-ai?name=${encodeURIComponent(i.name)}${i.category ? `&category=${encodeURIComponent(i.category)}` : ''}`}><Button size="sm">Add with AI</Button></Link>
                          <Button size="sm" variant="outline" onClick={() => mark(i, { status: 'have' })}>Already have it</Button>
                          <Button size="sm" variant="outline" onClick={() => mark(i, { status: 'dismissed' })}>Not interested</Button>
                        </>
                      )}
                      {['weak', 'dismissed', 'have', 'cannot'].includes(tab) && i.status !== 'added' && <Button size="sm" variant="outline" onClick={() => (tab === 'cannot' ? mark(i, { feasibility: null }) : mark(i, { status: 'scored' }))}>Move back to ideas</Button>}
                      <Button size="sm" variant="outline" onClick={() => setOpen(open === i.id ? '' : i.id)}>{open === i.id ? 'Hide details' : 'Details'}</Button>
                    </div>
                  </div>

                  {open === i.id && (
                    <div className="mt-4 grid gap-4 border-t border-gray-100 pt-4 text-sm md:grid-cols-2">
                      <div>
                        <p className="mb-1 font-semibold text-gray-800">How people search it (India, per month)</p>
                        <ul className="space-y-0.5 text-xs text-gray-600">{Object.entries(i.variants || {}).sort((a, b) => b[1] - a[1]).map(([p, n]) => <li key={p} className="flex justify-between gap-3"><span>{p}</span><b>{n}</b></li>)}</ul>
                        <p className="mt-2 text-xs text-gray-500">Buying intent: {i.cpc ? `advertisers pay about ₹${Math.round(i.cpc * 85)} a click` : 'no advertiser data'}{i.competition != null && i.volume ? `, competition ${i.competition}/100` : ''}.</p>
                        {i.monthly && i.monthly.length > 1 && (
                          <div className="mt-3">
                            <p className="mb-1 text-xs font-semibold text-gray-500">Last 12 months</p>
                            <div className="flex h-14 items-end gap-1">{(() => { const mx = Math.max(...i.monthly!, 1); return i.monthly!.map((v, k) => <div key={k} className="w-4 rounded-t bg-orange-300" style={{ height: `${Math.max(4, (v / mx) * 100)}%` }} title={String(v)} />); })()}</div>
                          </div>
                        )}
                      </div>
                      <div className="space-y-3">
                        <div>
                          <p className="mb-1 font-semibold text-gray-800">Who else offers it</p>
                          {(i.competitors || []).length ? <ul className="text-xs text-gray-600">{i.competitors.map((c) => <li key={c}>{c}{i.competitor_urls?.[c] ? <> · <a className="text-orange-700 hover:underline" href={i.competitor_urls[c]} target="_blank" rel="noopener noreferrer">see page</a></> : ''}</li>)}</ul> : <p className="text-xs text-gray-400">No tracked competitor lists it.</p>}
                          <p className="mt-1 text-xs text-gray-500">Found through: {(i.sources || []).join(', ') || i.source}. Your enquiries asking for it: {i.enquiry_mentions}.</p>
                        </div>
                        {i.related && (i.related.searches?.length || i.related.questions?.length) && (
                          <div><p className="mb-1 font-semibold text-gray-800">Google related searches</p><p className="text-xs text-gray-600">{[...(i.related.searches || []), ...(i.related.questions || [])].join(' · ')}</p></div>
                        )}
                        <div>
                          <p className="mb-1 font-semibold text-gray-800">Can you supply it?</p>
                          <div className="flex flex-wrap gap-2">
                            {([['can', 'Can supply'], ['check', 'Need to check'], ['cannot', "Can't supply"]] as const).map(([k, l]) => (
                              <button key={k} onClick={() => mark(i, { feasibility: i.feasibility === k ? null : k })} className={`rounded-full border px-3 py-1 text-xs ${i.feasibility === k ? 'border-orange-500 bg-orange-50 font-semibold text-orange-700' : 'border-gray-200 text-gray-600'}`}>{l}</button>
                            ))}
                          </div>
                          <textarea className="mt-2 w-full p-2 text-xs" rows={2} placeholder="Your notes: cost, supplier, lead time..." defaultValue={i.notes || ''} onBlur={(e) => e.target.value !== (i.notes || '') && mark(i, { notes: e.target.value })} />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ))}
              {!shown.length && <div className="rounded-xl border border-dashed border-gray-300 p-8 text-center text-sm text-gray-500">{tab === 'ideas' ? 'No ideas yet. Press Find ideas.' : 'Nothing here.'}</div>}
              {shown.length > show && <button className="text-sm font-medium text-orange-700 hover:underline" onClick={() => setShow(show + 30)}>Show more ({shown.length - show} left)</button>}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
