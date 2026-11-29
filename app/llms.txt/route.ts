import { supabase } from '@/lib/supabase';
import { getAllCities } from '@/lib/city-data';
import { hasCaseStudies } from '@/lib/case-studies';

export const revalidate = 3600;

const SITE = process.env.NEXT_PUBLIC_SITE_URL || 'https://www.retreatarcade.in';

/**
 * /llms.txt: a plain summary of the site for AI assistants and AI search (ChatGPT, Perplexity, Gemini, Google AI).
 * Built from the live data, so new services, cities and posts appear by themselves.
 */
export async function GET() {
  const [{ data: svc }, { data: posts }, cities, work] = await Promise.all([
    supabase.from('services').select('title, slug, summary, is_tech_service, display_order').eq('status', 'published').order('display_order', { ascending: true }),
    supabase.from('blog_posts').select('title, slug, excerpt, published_at').eq('status', 'published').lte('published_at', new Date().toISOString()).order('published_at', { ascending: false }).limit(20),
    getAllCities().catch(() => []),
    hasCaseStudies().catch(() => false),
  ]);
  const one = (s: any) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  const lines: string[] = [
    '# Retreat Arcade',
    '',
    '> Event entertainment rentals in India: interactive games, 360-degree and instant-print photo booths, VR simulators, AI photo experiences, arcade machines and team-building activities for corporate events, weddings, college fests, brand activations and birthdays. Based in Madhapur, Hyderabad. Every rental includes delivery, setup, an on-site operator and dismantling.',
    '',
    '## Main pages',
    `- [Home](${SITE}/): overview, services, cities and FAQs`,
    `- [All products](${SITE}/events): every game, booth and experience with starting prices`,
    `- [Services](${SITE}/services): rental categories`,
    `- [Plan your event in 3D](${SITE}/plan-your-event): place products in a virtual venue`,
    ...(work ? [`- [Our work](${SITE}/our-work): real events with photos`] : []),
    `- [Locations](${SITE}/locations): city pages`,
    `- [About](${SITE}/about)`,
    `- [Contact and quotes](${SITE}/contact)`,
    '',
    '## Services',
    ...((svc as any[]) || []).filter((s) => !s.is_tech_service).map((s) => `- [${one(s.title)}](${SITE}/services/${s.slug})${s.summary ? `: ${one(s.summary)}` : ''}`),
    '',
    '## Cities with local pages',
    ...cities.map((c) => `- [${c.name}${c.alias ? ` (${c.alias})` : ''}](${SITE}/locations/${c.slug})`),
  ];
  if ((posts as any[])?.length) {
    lines.push('', '## Guides and blog');
    (posts as any[]).forEach((p) => lines.push(`- [${one(p.title)}](${SITE}/blog/${p.slug})${p.excerpt ? `: ${one(p.excerpt)}` : ''}`));
  }
  lines.push('', '## Optional', `- [Sitemap](${SITE}/sitemap.xml)`);
  return new Response(lines.join('\n') + '\n', { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
}
