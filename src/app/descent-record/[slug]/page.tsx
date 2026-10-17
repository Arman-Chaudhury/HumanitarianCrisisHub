import { notFound } from "next/navigation";
import { getDescentPlace } from "@/components/descent/places";
import RecordStage from "./RecordStage";

/**
 * Development-only stage used by scripts/record-descent.mjs to film the dive
 * frame by frame. Never built in production.
 */
export default function DescentRecordPage({
  params,
}: {
  params: { slug: string };
}) {
  if (process.env.NODE_ENV === "production") notFound();
  const place = getDescentPlace(params.slug);
  if (!place) notFound();
  return <RecordStage place={place} />;
}
