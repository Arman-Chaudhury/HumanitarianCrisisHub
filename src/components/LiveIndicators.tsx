import { compactNumber, currentLiveRows, referencePeriod } from "@/lib/liveStats";

interface LiveIndicatorsProps {
  slug: string;
}

/**
 * Machine-updated indicators from UN OCHA's Humanitarian API on HDX,
 * refreshed nightly by the update-data workflow. Rendered only when data
 * exists for the crisis. Figures older than the freshness window in
 * lib/liveStats are left out rather than shown as current.
 */
export default function LiveIndicators({ slug }: LiveIndicatorsProps) {
  const rows = currentLiveRows(slug);
  if (rows.length === 0) return null;

  return (
    <div className="mt-10">
      <h3
        className="font-sans font-semibold text-lg text-text-dim tracking-normal mb-3.5"
      >
        Live indicators
        <span className="ml-3 font-sans text-xs font-medium tracking-normal text-gray-600 align-middle">
          auto-updated · UN OCHA HDX
        </span>
      </h3>
      <dl
        className={`grid gap-3 ${rows.length === 3 ? "grid-cols-1 sm:grid-cols-3 lg:grid-cols-1" : rows.length === 2 ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-1" : "grid-cols-1"}`}
      >
        {rows.map((r) => {
          const ind = r.indicator;
          return (
            <div
              key={r.key}
              className="border border-border rounded-sm px-3 py-3 bg-bg-card/60"
            >
              <dd className="font-sans font-semibold text-2xl text-text-bright tracking-normal leading-none mb-1.5">
                {compactNumber(ind.value)}
              </dd>
              <dt className="font-sans text-xs font-medium text-text-dim tracking-normal leading-snug">
                {r.label}
              </dt>
              <dd className="mt-2 text-xs leading-relaxed text-gray-600">
                {ind.source} · {referencePeriod(ind.asOf)}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}
