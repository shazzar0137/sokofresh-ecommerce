"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { api, unwrap } from "@/api/client";

export interface Suggestion {
  slug: string;
  name: string;
  localName: string | null;
}

export const SUGGESTION_LIMIT = 5;

/**
 * Fetches product-name suggestions for the search box with TanStack Query
 * (cached for 30 s, cancelled when the term changes). Renders nothing: it
 * reports results to the SearchBox. Loaded only once the visitor focuses
 * the box, so its code is not part of the first page load (FE-62).
 */
export default function SearchSuggestionSource({
  term,
  enabled,
  onResults,
}: {
  term: string;
  enabled: boolean;
  /** Results for `term`, or null while none are loaded (or on failure). */
  onResults: (term: string, suggestions: Suggestion[] | null) => void;
}) {
  const { data, isError } = useQuery({
    queryKey: ["product-suggestions", term],
    enabled,
    staleTime: 30_000,
    retry: false,
    queryFn: async ({ signal }): Promise<Suggestion[]> => {
      const page = await unwrap(api.GET("/api/v1/products", { params: { query: { q: term, page_size: SUGGESTION_LIMIT } }, signal }));
      return page.results
        .filter((p) => typeof p.name_en === "string" && p.name_en.trim())
        .map((p) => ({ slug: p.slug, name: p.name_en.trim(), localName: p.name_sw?.trim() || null }));
    },
  });
  useEffect(() => {
    // A failure shows nothing (the box still searches normally), not "no matches".
    onResults(term, enabled && data && !isError ? data : null);
  }, [term, data, enabled, isError, onResults]);
  return null;
}
