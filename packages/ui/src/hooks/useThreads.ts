"use client";

import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { api } from "@orbit/backend/api";
import type { Id } from "@orbit/backend/dataModel";
import type { ModelId } from "@orbit/backend/models";

export function useThreadList() {
  return usePaginatedQuery(api.threads.list, { archived: false }, { initialNumItems: 40 });
}

export function usePinnedThreads() {
  return useQuery(api.threads.listPinned, {});
}

export function useThread(threadId: Id<"threads"> | null) {
  return useQuery(api.threads.get, threadId === null ? "skip" : { threadId });
}

export function useThreadSearch(term: string) {
  return useQuery(api.threads.search, term.trim().length === 0 ? "skip" : { term });
}

export function useThreadActions() {
  return {
    create: useMutation(api.threads.create),
    rename: useMutation(api.threads.rename),
    setPinned: useMutation(api.threads.setPinned),
    setArchived: useMutation(api.threads.setArchived),
    setModel: useMutation(api.threads.setModel),
    setReasoning: useMutation(api.threads.setReasoning),
    setActiveSkills: useMutation(api.threads.setActiveSkills),
    setIncognito: useMutation(api.threads.setIncognito),
    setDraft: useMutation(api.threads.setDraft),
    setAnswerLanguage: useMutation(api.threads.setAnswerLanguage),
    setRetrieval: useMutation(api.threads.setRetrieval),
    setTools: useMutation(api.threads.setTools),
    remove: useMutation(api.threads.remove),
  };
}

export function useReasoning(threadId: Id<"threads"> | null) {
  return useQuery(api.threads.reasoningFor, threadId === null ? "skip" : { threadId });
}

export type { ModelId };
