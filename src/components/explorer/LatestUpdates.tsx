import reliefweb from "@/data/reliefweb.json";
import type { ReliefWebItem } from "@/types/crisis";

interface LatestUpdatesProps {
  slug: string;
  /** Dark when the list sits on the globe stage's glass panel. */
  tone?: "light" | "dark";
}

export default function LatestUpdates({
  slug,
  tone = "light",
}: LatestUpdatesProps) {
  const updates =
    (reliefweb.crises as Record<string, ReliefWebItem[]>)[slug] ?? [];
  const dark = tone === "dark";
  const heading = dark ? "text-white" : "text-gray-900";
  const muted = dark ? "text-white/55" : "text-gray-600";
  const divide = dark ? "divide-white/10" : "divide-gray-200";

  return (
    <section aria-label="Latest reporting" className="space-y-4">
      <div>
        <h2 className={`text-lg font-semibold ${heading}`}>Latest reporting</h2>
        <p className={`mt-1 text-xs ${muted}`}>Via UN ReliefWeb</p>
      </div>
      {updates.length === 0 ? (
        <p className={`text-sm leading-relaxed ${muted}`}>
          No updates are available in the current feed. Consult the briefing’s
          sources.
        </p>
      ) : (
        <ul className={`divide-y ${divide}`}>
          {updates.map((update) => (
            <li key={update.url} className="py-4 first:pt-0">
              <a
                href={update.url}
                target="_blank"
                rel="noopener noreferrer"
                className={`text-sm font-medium leading-relaxed hover:underline ${heading}`}
              >
                {update.title} <span aria-hidden="true">↗</span>
              </a>
              <p className={`mt-2 text-xs ${muted}`}>
                {update.source} · {update.date}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
