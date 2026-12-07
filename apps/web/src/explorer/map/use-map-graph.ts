// Loads the base graph for the current URL state and merges directory expansions into it.
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";
import { fetchGraph } from "../../api/client.ts";
import { queryKeys, useGraph } from "../../api/hooks.ts";
import type { GraphParams, GraphResponse } from "../../api/types.ts";
import { type BuiltGraph, buildMapGraph, mergeGraphResponses } from "./graph-model.ts";

/** Identifies one base query; expansions belong to exactly one analysis + param key. */
export function baseKeyOf(p: GraphParams, analysisId?: string): string {
  return JSON.stringify([
    analysisId ?? null,
    p.level,
    p.root,
    p.depth,
    [...p.edgeKinds].sort(),
    p.includeTests,
    p.includeExternal,
    p.minConfidence,
  ]);
}

interface Expansions {
  key: string;
  byRoot: Record<string, GraphResponse>;
}

interface ExpandStatus {
  key: string;
  nodeId: string | undefined;
  error: string | undefined;
}

export function useMapGraph(analysisId: string, params: GraphParams) {
  const query = useGraph(analysisId, params);
  const queryClient = useQueryClient();
  const baseKey = baseKeyOf(params, analysisId);

  const latestKeyRef = useRef(baseKey);
  latestKeyRef.current = baseKey;
  const reqSeqRef = useRef(0);

  // Expansions are only valid for the base query they were made on. Storing the key with
  // them (instead of resetting in an effect) means a stale set is never merged into a new base.
  const [expansions, setExpansions] = useState<Expansions>({ key: baseKey, byRoot: {} });
  const [status, setStatus] = useState<ExpandStatus>({
    key: baseKey,
    nodeId: undefined,
    error: undefined,
  });
  const activeExpansions = expansions.key === baseKey ? expansions.byRoot : undefined;
  const expanding = status.key === baseKey ? status.nodeId : undefined;
  const expandError = status.key === baseKey ? status.error : undefined;

  const built = useMemo<BuiltGraph | undefined>(() => {
    if (!query.data) return undefined;
    let merged: GraphResponse = query.data;
    for (const extra of Object.values(activeExpansions ?? {})) {
      merged = mergeGraphResponses(merged, extra);
    }
    return buildMapGraph(merged);
  }, [query.data, activeExpansions]);

  const expand = useCallback(
    async (nodeId: string) => {
      const reqId = ++reqSeqRef.current;
      const capturedKey = baseKey;
      setStatus({ key: capturedKey, nodeId, error: undefined });
      const sub: GraphParams = { ...params, root: nodeId, depth: 1 };
      try {
        const response = await queryClient.fetchQuery({
          queryKey: queryKeys.graph(analysisId, sub),
          queryFn: ({ signal }) => fetchGraph(analysisId, sub, signal),
          staleTime: Number.POSITIVE_INFINITY,
        });
        if (latestKeyRef.current !== capturedKey) return;
        // Functional update: always builds on the latest state, never on a stale closure.
        setExpansions((prev) => ({
          key: capturedKey,
          byRoot: { ...(prev.key === capturedKey ? prev.byRoot : {}), [nodeId]: response },
        }));
      } catch (err) {
        if (latestKeyRef.current !== capturedKey) return;
        setStatus((prev) => ({
          key: capturedKey,
          nodeId: prev.key === capturedKey ? prev.nodeId : undefined,
          error: err instanceof Error ? err.message : "Could not expand this folder.",
        }));
      } finally {
        if (reqSeqRef.current === reqId && latestKeyRef.current === capturedKey) {
          setStatus((prev) => (prev.key === capturedKey ? { ...prev, nodeId: undefined } : prev));
        }
      }
    },
    [analysisId, baseKey, params, queryClient],
  );

  return {
    query,
    baseKey,
    built,
    expand,
    expanding,
    expandError,
    clearExpandError: () =>
      setStatus((prev) => (prev.key === baseKey ? { ...prev, error: undefined } : prev)),
  };
}
