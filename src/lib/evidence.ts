import fs from "fs";
import path from "path";
import type { EvidenceRecord } from "@/components/evidence/evidence";

/**
 * Reads the dated-imagery record that scripts/fetch-evidence.mjs wrote for a
 * crisis, at build time. Server only.
 */
export function getEvidenceRecord(slug: string): EvidenceRecord | null {
  const filePath = path.join(process.cwd(), "public", "evidence", `${slug}.json`);
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, "utf-8")) as EvidenceRecord;
}
