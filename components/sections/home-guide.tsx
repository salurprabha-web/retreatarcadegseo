import Link from 'next/link';
import { ArrowRight, MapPin } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { getAllCities } from '@/lib/city-data';
import { hasCaseStudies } from '@/lib/case-studies';

/** Questions people ask before booking. Shown on the homepage and sent to Google as FAQ data. */
const FAQS: { q: string; a: string }[] = [
  {
    q: 'What can I rent from Retreat Arcade for an event?',
    a: 'Interactive games, 360-degree and instant-print photo booths, VR simulators, AI photo experiences, arcade machines and team-building activities. Browse the full catalogue on the Products page, or tell us about your event and we suggest a mix.',
  },
  {
    q: 'Is setup and an operator included?',
    a: 'Yes. Every rental includes delivery, professional setup, a trained on-site operator for the event duration and dismantling at the end, with no hidden charges.',
  },
  {
    q: 'Which cities do you cover?',
    a: 'We have local pages for Hyderabad, Visakhapatnam (Vizag) and more cities on our Locations page, and we deliver events across India on request. Tell us your city in the enquiry and we confirm availability.',
  },
  {
    q: 'How do I get a price?',
    a: 'Each product page shows a starting price. For an exact quote, send your date, city, venue and guest count through the enquiry form or WhatsApp, and we reply quickly, usually within a few hours.',
  },
  {
    q: 'What kinds of events do you do?',
    a: 'Corporate events and annual days, employee engagement and team building, weddings, sangeets and receptions, college fests, brand activations and exhibitions, and birthday parties.',
  },
  {
    q: 'Can I see how the setup will look before booking?',
    a: 'Yes. Use Plan Your Event in 3D to place games and booths in a virtual venue and send the plan with your enquiry. You can also see photos from real events on the Our Work page.',
  },
];

const OCCASIONS: { title: string; text: string }[] = [
  { title: 'Corporate events and team building', text: 'Annual days, offsites, product launches and employee engagement days. Competitive games and VR keep every team involved, and a photo booth gives everyone a branded keepsake to share.' },
  { title: 'Weddings, sangeets and receptions', text: 'A 360-degree or instant-print photo booth keeps guests entertained between ceremonies, and interactive games add fun for younger guests and families.' },
  { title: 'College fests and campus events', text: 'Arcade games, VR simulators and challenge stations draw crowds to a stall or a fest ground and keep queues moving with an operator on site.' },
  { title: 'Brand activations and exhibitions', text: 'Custom-branded booths and games bring visitors to your stand, capture leads and create shareable content with your logo on every photo.' },
];

const STEPS = [
  'Tell us the date, city, venue, guest count and the kind of event.',
  'We suggest the right games and booths and send a clear quote.',
  'We deliver, set up and run everything with a trained operator.',
  'After the event we dismantle and clear the space.',
];

export async function HomeGuide() {
  const [{ data: svc }, cities, work] = await Promise.all([
    supabase.from('services').select('title, slug, is_tech_service, display_order').eq('status', 'published').order('display_order', { ascending: true }),
    getAllCities().catch(() => []),
    hasCaseStudies().catch(() => false),
  ]);
  const services = ((svc as any[]) || []).filter((s) => !s.is_tech_service).slice(0, 12);
  const faqSchema = {
    '@context': 'https://schema.org', '@type': 'FAQPage',
    mainEntity: FAQS.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
  };

  return (
    <section className="relative px-4 py-24 sm:px-6 lg:px-12">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }} />
      <div className="mx-auto max-w-6xl space-y-14">
        <div className="glass rounded-[2rem] p-7 sm:p-12">
          <h2 className="mb-5 text-3xl font-bold text-white sm:text-4xl">Event entertainment rentals for every kind of event</h2>
          <div className="space-y-4 text-lg leading-relaxed text-white/80">
            <p>
              Retreat Arcade rents interactive games, photo booths, VR simulators and team-building activities for events. We are based in Madhapur,
              Hyderabad, we have local pages for Visakhapatnam and other cities, and we deliver events across India on request. Whether you are planning
              a corporate annual day, a wedding sangeet, a college fest or a brand activation, you choose the experiences and we bring them to your venue.
            </p>
            <p>
              Every booking includes delivery, setup, a trained operator for the whole event and dismantling afterwards, so there is nothing for you to
              run on the day. You can browse more than 65 products, compare starting prices on each product page, plan your layout in 3D, and send one
              enquiry for everything.
            </p>
          </div>
        </div>

        {services.length > 0 && (
          <div>
            <h2 className="mb-5 text-3xl font-bold text-white">What you can book</h2>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {services.map((s) => (
                <li key={s.slug}>
                  <Link href={`/services/${s.slug}`} className="glass group flex items-center justify-between rounded-2xl px-5 py-4 text-white transition hover:text-orange-200">
                    <span className="font-semibold">{String(s.title).trim()}</span>
                    <ArrowRight className="h-4 w-4 shrink-0 text-orange-300 transition group-hover:translate-x-1" />
                  </Link>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-white/70">
              Not sure what fits? <Link href="/events" className="font-semibold text-orange-300 hover:text-orange-200">See all products</Link> or{' '}
              <Link href="/plan-your-event" className="font-semibold text-orange-300 hover:text-orange-200">plan your event in 3D</Link>.
            </p>
          </div>
        )}

        <div>
          <h2 className="mb-5 text-3xl font-bold text-white">Ideas for your event</h2>
          <div className="grid gap-4 md:grid-cols-2">
            {OCCASIONS.map((o) => (
              <div key={o.title} className="glass rounded-2xl p-6">
                <h3 className="mb-2 text-xl font-bold text-white">{o.title}</h3>
                <p className="leading-relaxed text-white/75">{o.text}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <div className="glass rounded-2xl p-6 sm:p-8">
            <h2 className="mb-4 text-2xl font-bold text-white">How booking works</h2>
            <ol className="list-decimal space-y-2 pl-5 text-white/80">
              {STEPS.map((s) => <li key={s}>{s}</li>)}
            </ol>
            <p className="mt-4 text-white/70">
              Want to see real setups first? {work ? <Link href="/our-work" className="font-semibold text-orange-300 hover:text-orange-200">See our work</Link> : <Link href="/gallery" className="font-semibold text-orange-300 hover:text-orange-200">See the gallery</Link>} or read
              tips and guides on <Link href="/blog" className="font-semibold text-orange-300 hover:text-orange-200">our blog</Link>.
            </p>
          </div>
          {cities.length > 0 && (
            <div className="glass rounded-2xl p-6 sm:p-8">
              <h2 className="mb-4 text-2xl font-bold text-white">Cities we serve</h2>
              <p className="mb-4 text-white/75">Pick your city to see local areas, venues, services and answers to common questions. Not on the list? We deliver across India, so just ask.</p>
              <ul className="flex flex-wrap gap-2">
                {cities.map((c) => (
                  <li key={c.slug}>
                    <Link href={`/locations/${c.slug}`} className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3.5 py-1.5 text-sm text-white/90 transition hover:border-orange-400/60 hover:text-orange-200">
                      <MapPin className="h-3.5 w-3.5" /> {c.name}{c.alias ? ` (${c.alias})` : ''}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div>
          <h2 className="mb-5 text-3xl font-bold text-white">Frequently asked questions</h2>
          <div className="space-y-3">
            {FAQS.map((f) => (
              <details key={f.q} className="group rounded-2xl p-5">
                <summary className="cursor-pointer list-none text-lg font-semibold">{f.q}</summary>
                <p className="mt-3 leading-relaxed">{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
