import Link from "next/link";
import { notFound } from "next/navigation";
import { ZoneHero } from "@/components/world/zone";
import { supabase } from "@/lib/supabase";
import ProductList from "./product-list-client";
import { Metadata } from "next";

export const revalidate = 300;

// Detail pages are rendered on the first visit, then served from cache and refreshed in the background.
export function generateStaticParams() {
  return [];
}
interface PageProps {
  params: { slug: string; location: string };
}

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://www.retreatarcade.in";

/* ---------------------------------------------------------------
   generateMetadata — reads ALL CMS SEO fields from service_location_seo
   (previously only reading meta_title and meta_description — missing
    canonical_url, og_title, og_image, twitter_title, schema_json)
--------------------------------------------------------------- */
export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug, location } = params;

  const { data: service } = await supabase
    .from("services")
    .select("id, title")
    .eq("slug", slug)
    .single();

  const { data: loc } = await supabase
    .from("locations")
    .select("id, city")
    .eq("slug", location)
    .single();

  if (!service || !loc) {
    return {
      title: "Not Found | Retreat Arcade",
      description: "Requested service or location does not exist.",
    };
  }

  // ✅ FIX: Fetch ALL CMS-controlled SEO fields, not just meta_title/meta_description
  const { data: seo } = await supabase
    .from("service_location_seo")
    .select("*")
    .eq("service_id", service.id)
    .eq("location_id", loc.id)
    .maybeSingle();

  // pages the admin has not approved yet are not public
  if (seo?.status === "draft") {
    return { title: "Not Found | Retreat Arcade", robots: { index: false, follow: false } };
  }

  const looksLikeUrl = (v?: string | null) => !!v && /^https?:\/\//i.test(v.trim());
  const title = (!looksLikeUrl(seo?.meta_title) && seo?.meta_title) || `${service.title} in ${loc.city} | Retreat Arcade`;
  const description =
    (!looksLikeUrl(seo?.meta_description) && seo?.meta_description) ||
    `Book ${service.title} in ${loc.city} with Retreat Arcade. Interactive games, photo booths & event entertainment.`;

  // ✅ CMS canonical takes priority; fall back to computed URL
  const canonical = seo?.canonical_url || `${siteUrl}/services/${slug}/${location}`;
  const ogImage = seo?.og_image || `${siteUrl}/og-image.jpg`;

  return {
    title,
    description,
    ...(seo?.status === "published" && seo?.focus_keyword ? { keywords: [seo.focus_keyword, `${service.title} ${loc.city}`] } : {}),
    alternates: { canonical },
    openGraph: {
      title: seo?.og_title || title,
      description: seo?.og_description || description,
      url: canonical,
      siteName: "Retreat Arcade",
      images: [{ url: ogImage, width: 1200, height: 630 }],
    },
    twitter: {
      card: "summary_large_image",
      title: seo?.twitter_title || title,
      description: seo?.twitter_description || description,
      images: [ogImage],
    },
  };
}

/* ---------------------------------------------------------------
   Page Component — also reads schema_json from CMS
--------------------------------------------------------------- */
export default async function ServiceLocationPage({ params }: PageProps) {
  const { slug, location } = params;

  const { data: service } = await supabase
    .from("services")
    .select("id, title, related_event_ids")
    .eq("slug", slug)
    .single();

  if (!service)
    return <div className="p-10 text-center text-xl">Service not found</div>;

  const { data: loc } = await supabase
    .from("locations")
    .select("*")
    .eq("slug", location)
    .single();

  if (!loc)
    return <div className="p-10 text-center text-xl">Location not found</div>;

  // ✅ FIX: Also fetch schema_json from CMS for this service+location combo
  const { data: seo } = await supabase
    .from("service_location_seo")
    .select("*")
    .eq("service_id", service.id)
    .eq("location_id", loc.id)
    .maybeSingle();

  if (seo?.status === "draft") notFound();

  const canonical = seo?.canonical_url || `${siteUrl}/services/${slug}/${location}`;

  // ✅ Use CMS schema_json if set; otherwise auto-generate a sensible default
  const schemaJson = (seo?.schema_json && Object.keys(seo.schema_json).length > 0)
    ? seo.schema_json
    : {
        "@context": "https://schema.org",
        "@type": "Service",
        name: `${service.title} in ${loc.city}`,
        description: `${service.title} available in ${loc.city} with Retreat Arcade.`,
        url: canonical,
        areaServed: { "@type": "City", name: loc.city },
        provider: {
          "@type": "LocalBusiness",
          name: "Retreat Arcade",
          url: siteUrl,
        },
      };

  // Assigned product IDs
  const { data: assigned } = await supabase
    .from("service_location_products")
    .select("product_id")
    .eq("service_id", service.id)
    .eq("location_id", loc.id)
    .eq("is_enabled", true);

  const { data: hiddenRows } = await supabase
    .from("product_location_pages")
    .select("product_id")
    .eq("service_id", service.id)
    .eq("location_id", loc.id)
    .eq("status", "draft");
  const hidden = new Set((hiddenRows || []).map((r: any) => r.product_id));
  const light = (loc as any).page_mode === "light";
  // a Light city has no product-in-city pages: list the service's products and link to their main pages
  const productIds = light
    ? (((service as any).related_event_ids || []) as string[])
    : (assigned?.map((x: any) => x.product_id) || []).filter((id: string) => !hidden.has(id));

  const { data: products } = await supabase
    .from("events")
    .select("id, title, slug, price, image_url")
    .in("id", productIds)
    .eq("status", "published");

  const breadcrumbSchema = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: siteUrl },
      { "@type": "ListItem", position: 2, name: "Services", item: `${siteUrl}/services` },
      { "@type": "ListItem", position: 3, name: service.title, item: `${siteUrl}/services/${slug}` },
      { "@type": "ListItem", position: 4, name: loc.city, item: `${siteUrl}/services/${slug}/${location}` },
    ],
  };

  const faqs: { q: string; a: string }[] = Array.isArray(seo?.faqs) ? (seo!.faqs as any[]).filter((f) => f?.q && f?.a) : [];
  const faqSchema = faqs.length
    ? {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: faqs.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
      }
    : null;

  return (
    <div className="min-h-screen"><div className="max-w-7xl mx-auto px-4 pb-24">
      {/* ✅ CMS schema_json rendered on page */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(schemaJson) }}
      />

      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schemaJson) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbSchema) }} />
      <ZoneHero
        crumbs={
          <nav aria-label="Breadcrumb" className="flex items-center gap-1.5">
            <Link href="/" className="hover:text-white transition">Home</Link>
            <span>/</span>
            <Link href="/services" className="hover:text-white transition">Services</Link>
            <span>/</span>
            <Link href={`/services/${slug}`} className="hover:text-white transition">{service.title}</Link>
            <span>/</span>
            <span className="text-white">{loc.city}</span>
          </nav>
        }
        chip={`Zone 02 · ${loc.city}`}
        title={<>{service.title} in {loc.city}</>}
        description={`Explore premium event experiences available in ${loc.city}.`}
        className="min-h-[60vh]"
      />

      {faqSchema && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }} />}

      {seo?.intro && (
        <section className="mx-auto mb-12 max-w-3xl space-y-4 text-white/80">
          {String(seo.intro).split(/\n\s*\n/).map((p: string, i: number) => <p key={i}>{p}</p>)}
        </section>
      )}

      <ProductList
        products={products || []}
        locationName={loc.city}
        locationSlug={location}
        serviceSlug={slug}
        linkToMain={light}
      />

      {faqs.length > 0 && (
        <section className="mx-auto mt-16 max-w-3xl">
          <h2 className="mb-6 text-2xl font-bold text-white">Questions about {service.title} in {loc.city}</h2>
          <div className="space-y-4">
            {faqs.map((f, i) => (
              <div key={i} className="glass rounded-2xl p-5">
                <h3 className="mb-1 font-semibold text-white">{f.q}</h3>
                <p className="text-white/75">{f.a}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div></div>
  );
}
