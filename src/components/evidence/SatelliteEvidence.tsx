import BeforeAfter from "./BeforeAfter";
import {
  formatEvidenceDate,
  type Evidence,
  type EvidenceRecord,
} from "./evidence";

interface SatelliteEvidenceProps {
  evidence: Evidence;
  record: EvidenceRecord;
}

/**
 * "What the satellite shows" on a crisis briefing: the dated before-and-after
 * view with its captions and the reporting they rest on.
 */
export default function SatelliteEvidence({
  evidence,
  record,
}: SatelliteEvidenceProps) {
  return (
    <section
      id="satellite"
      aria-labelledby="satellite-heading"
      className="my-12 scroll-mt-24 border-t border-gray-200 pt-8"
    >
      <h2
        id="satellite-heading"
        className="mb-1 text-2xl font-semibold text-gray-900"
      >
        What the satellite shows
      </h2>
      <p className="mb-6 text-base text-gray-600">
        {evidence.place}, {evidence.region}. Two Sentinel-2 scenes, each from
        one day. Drag the divider to compare.
      </p>
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <BeforeAfter evidence={evidence} record={record} />
        <div>
          <dl className="space-y-5">
            <div>
              <dt className="text-sm font-semibold text-gray-900">
                Before · {formatEvidenceDate(record.before.date)}
              </dt>
              <dd className="mt-1 text-base leading-7 text-gray-700">
                {evidence.before}
              </dd>
            </div>
            <div>
              <dt className="text-sm font-semibold text-gray-900">
                After · {formatEvidenceDate(record.after.date)}
              </dt>
              <dd className="mt-1 text-base leading-7 text-gray-700">
                {evidence.after}
              </dd>
            </div>
            <div>
              <dt className="text-sm font-semibold text-gray-900">
                What changed
              </dt>
              <dd className="mt-1 text-base leading-7 text-gray-700">
                {evidence.shows}
              </dd>
            </div>
          </dl>
          <h3 className="mt-6 text-sm font-semibold text-gray-900">Sources</h3>
          <ul className="mt-2 space-y-1.5 text-sm text-gray-700">
            {evidence.sources.map((source) => (
              <li key={source.url}>
                <a
                  href={source.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline underline-offset-2 hover:text-gray-900"
                >
                  {source.label}
                </a>
              </li>
            ))}
            <li className="text-gray-600">
              {record.source}. Scenes {record.before.sceneId} and{" "}
              {record.after.sceneId}. {record.credit}.
            </li>
          </ul>
        </div>
      </div>
    </section>
  );
}
