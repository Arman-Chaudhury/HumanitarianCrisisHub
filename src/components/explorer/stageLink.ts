/**
 * The address of a view on the stage. A crisis open in the dossier is carried
 * in the URL hash as `#v=<slug>`, so any view can be shared as a link and the
 * browser's back button returns from the dossier to the bare globe.
 */

export function slugFromHash(hash: string): string | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const slug = params.get("v");
  return slug && /^[a-z0-9-]+$/.test(slug) ? slug : null;
}

export function hashForSlug(slug: string | null): string {
  return slug ? `#v=${encodeURIComponent(slug)}` : "";
}

/** The shareable address of the current view. */
export function stageUrl(slug: string | null): string {
  if (typeof window === "undefined") return hashForSlug(slug);
  return `${window.location.origin}${window.location.pathname}${hashForSlug(slug)}`;
}
