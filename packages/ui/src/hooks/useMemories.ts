"use client";

import { useMutation, useQuery } from "convex/react";
import { api } from "@orbit/backend/api";

/** PRD §5 F3(b): explicit writes only; see memories.ts for the invariant. */
export function useMemories() {
  return useQuery(api.memories.list, {});
}

export function useMemoryActions() {
  return {
    remember: useMutation(api.memories.remember),
    remove: useMutation(api.memories.remove),
    dismissProposal: useMutation(api.messages.dismissProposal),
  };
}
