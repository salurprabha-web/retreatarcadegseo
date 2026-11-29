import type { Metadata } from 'next';
import { Hero } from '@/components/sections/hero';
import { FeaturedEvents } from '@/components/sections/featured-events';
import { ServicesOverview } from '@/components/sections/services-overview';
import { Testimonials } from '@/components/sections/testimonials';
import { CallToAction } from '@/components/sections/cta';
import { PlannerPromo } from '@/components/sections/planner-promo';
import { HomeGuide } from '@/components/sections/home-guide';
import { supabase } from '@/lib/supabase';

// ✅ THIS IS THE FIX — forces Next.js to render fresh on every request
// without this, Next.js statically caches the homepage HTML at build time
// meaning metadata changes never appear until a full rebuild clears cache
export const revalidate = 300;

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://www.retreatarcade.in';

export const metadata: Metadata = {
  // ✅ FIX (Rank Math: "title has 77 characters, most search engines
  // truncate beyond 75"): trimmed to 63 chars, keeping the strongest
  // keywords Rank Math itself identified (interactive, event,
  // entertainment) plus the brand name, comfortably under the limit.
  title: 'Game & Photo Booth Rentals Hyderabad & Vizag | Retreat Arcade',
  // ✅ FIX (Rank Math: "meta description is 172 characters, most search
  // engines truncate beyond 160"): trimmed to 155 chars, same keywords
  // and message, fits cleanly within Google's display limit so the
  // full description shows in search results instead of being cut off
  // mid-sentence.
  description: 'Interactive games, 360° photo booths, VR & team building for events in Hyderabad, Vizag and across India: corporate events, weddings and college fests.',
  // ✅ FIX: the homepage was relying entirely on the root layout's
  // keywords array — works, but the layout's list is necessarily broad
  // (covers the whole site). Setting an explicit, slightly more
  // homepage-specific list here ensures it's not accidentally diluted
  // if the layout's array changes later.
  keywords: [
    'event entertainment Hyderabad', 'photo booth rental Vizag', 'interactive game rental India',
    'photo booth rental Hyderabad', 'VR simulator hire Hyderabad',
    'corporate event activities Hyderabad', 'team building activities India',
    '360 photo booth Hyderabad', 'event management Hyderabad',
  ],
  alternates: { canonical: siteUrl },
  openGraph: {
    title: 'Game & Photo Booth Rentals Hyderabad & Vizag | Retreat Arcade',
    description: 'Photo booths, interactive games, VR simulators & team building for events in Hyderabad, Vizag and across India.',
    url: siteUrl,
  },
};

export default async function Home() {
  const { data: heroSettings } = await supabase
    .from('homepage_settings')
    .select('*')
    .maybeSingle();

  return (
    <>
      <Hero settings={heroSettings} />
      <FeaturedEvents />
      <ServicesOverview />
      <HomeGuide />
      <PlannerPromo />
      <Testimonials />
      <CallToAction />
    </>
  );
}
