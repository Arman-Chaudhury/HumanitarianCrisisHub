/**
 * Crisis pages removed when the site narrowed to UN-tracked emergencies
 * (December 2026). Old links land on the full list instead of a 404.
 */
const REMOVED_CRISES = [
  "aboriginal-australians",
  "adivasi-india",
  "amazon-indigenous",
  "balochistan",
  "belarus",
  "eritrea",
  "horn-of-africa-drought",
  "iran",
  "kashmir",
  "lake-chad",
  "nagorno-karabakh",
  "north-korea",
  "pacific-islands",
  "russia",
  "sahel",
  "sahrawi-refugees",
  "san-bushmen",
  "saudi-arabia",
  "tamils-sri-lanka",
  "tibet",
  "turkmenistan",
  "uyghurs",
  "west-papua",
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  async redirects() {
    return REMOVED_CRISES.map((slug) => ({
      source: `/crises/${slug}`,
      destination: "/crises",
      permanent: true,
    }));
  },
};

export default nextConfig;
