// Builds the Google "LocalBusiness" info from site.json, so it is identical
// on every page and always matches the visible contact details.
import fs from "node:fs";
const site = JSON.parse(fs.readFileSync(new URL("./site.json", import.meta.url)));
const tel = "+1-" + site.phone.replace(/\D/g, "").slice(-10).replace(/(\d{3})(\d{3})(\d{4})/, "$1-$2-$3");

export default {
  "@type": "LocalBusiness",
  "@id": site.url + "/#business",
  name: site.legalName,
  alternateName: site.name,
  url: site.url + "/",
  logo: site.url + "/assets/brand/badge-512.png",
  image: site.url + "/assets/img/bench-solder.webp",
  telephone: tel,
  email: site.email,
  priceRange: "$$",
  address: { "@type": "PostalAddress", addressLocality: site.city, addressRegion: site.region, postalCode: site.postalCode, addressCountry: "US" },
  areaServed: site.areaServed.map((name) => ({ "@type": "City", name })),
  openingHours: site.hoursSchema,
  sameAs: [site.googleProfileUrl].filter(Boolean),
};
