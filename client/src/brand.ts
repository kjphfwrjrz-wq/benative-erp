// The server injects window.__BRAND__ into index.html from its environment, so
// one build serves every workspace (Be Native, Hekaya, ...) with its own name.
export type Brand = {
  name: string;
  subtitle: string;
  storeDomain: string;
  currency: string;
  initials: string;
};

const fallback: Brand = {
  name: "Be Native",
  subtitle: "Operations ERP",
  storeDomain: "",
  currency: "EGP",
  initials: "BN",
};

function injected(): Partial<Brand> | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { __BRAND__?: Partial<Brand> }).__BRAND__;
}

export const brand: Brand = (() => {
  const raw = injected();
  if (!raw) return fallback;
  return {
    name: raw.name?.trim() || fallback.name,
    subtitle: raw.subtitle?.trim() || fallback.subtitle,
    storeDomain: raw.storeDomain?.trim() || "",
    currency: raw.currency?.trim() || fallback.currency,
    initials: raw.initials?.trim() || fallback.initials,
  };
})();

export const brandUpper = brand.name.toUpperCase();

/** Store host without a scheme or trailing slash, e.g. shophekaya.com. */
export const storeHost = brand.storeDomain.replace(/^https?:\/\//, "").replace(/\/+$/, "");
