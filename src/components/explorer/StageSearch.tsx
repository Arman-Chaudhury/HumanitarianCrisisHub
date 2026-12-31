"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Crisis } from "@/types/crisis";
import { STATUS_COLORS } from "@/lib/statusColors";

const MAX_RESULTS = 8;

function matches(crisis: Crisis, query: string): boolean {
  const haystack = `${crisis.name} ${crisis.region} ${crisis.slug}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

interface StageSearchProps {
  crises: Crisis[];
  onPick: (slug: string) => void;
  onClose: () => void;
}

/**
 * Finds a crisis by name or region. Opens on Cmd+K or the search button,
 * arrow keys move through the matches, Enter opens one, Escape closes.
 */
export default function StageSearch({
  crises,
  onPick,
  onClose,
}: StageSearchProps) {
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const results = useMemo(() => {
    const list = query.trim()
      ? crises.filter((crisis) => matches(crisis, query))
      : [...crises].sort((a, b) => b.lastUpdated.localeCompare(a.lastUpdated));
    return list.slice(0, MAX_RESULTS);
  }, [crises, query]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    setCursor(0);
  }, [query]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setCursor((c) => Math.min(results.length - 1, c + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setCursor((c) => Math.max(0, c - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const hit = results[cursor];
      if (hit) onPick(hit.slug);
    } else if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Search crises"
      className="animate-fade-up absolute left-5 top-5 z-40 w-[380px] max-w-[calc(100%-40px)] overflow-hidden rounded-2xl border border-white/10 bg-[#0b0e13]/85 text-white shadow-[0_30px_80px_rgba(0,0,0,0.6)] backdrop-blur-2xl"
    >
      <div className="flex items-center gap-3 border-b border-white/10 px-4">
        <span aria-hidden="true" className="text-white/50">
          ⌕
        </span>
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Search a crisis or region"
          aria-label="Search a crisis or region"
          aria-activedescendant={
            results[cursor] ? `search-${results[cursor].slug}` : undefined
          }
          className="min-h-12 w-full bg-transparent text-[15px] text-white placeholder:text-white/40 focus:outline-none"
        />
        <kbd className="rounded border border-white/15 px-1.5 py-0.5 text-[11px] text-white/50">
          esc
        </kbd>
      </div>
      <ul role="listbox" className="max-h-[360px] overflow-y-auto py-2">
        {results.length === 0 && (
          <li className="px-4 py-3 text-sm text-white/55">
            No crisis matches that.
          </li>
        )}
        {results.map((crisis, index) => (
          <li
            key={crisis.slug}
            id={`search-${crisis.slug}`}
            role="option"
            aria-selected={index === cursor}
          >
            <button
              type="button"
              onMouseEnter={() => setCursor(index)}
              onClick={() => onPick(crisis.slug)}
              className={`flex w-full items-center gap-3 px-4 py-2.5 text-left ${
                index === cursor ? "bg-white/10" : "hover:bg-white/5"
              }`}
            >
              <span
                aria-hidden="true"
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ background: STATUS_COLORS[crisis.status] }}
              />
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">
                  {crisis.name}
                </span>
                <span className="block truncate text-xs text-white/50">
                  {crisis.region}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
