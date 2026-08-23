"use client";

import { useMutation, useQuery } from "convex/react";
import { api } from "@orbit/backend/api";

export function useCurrentUser() {
  return useQuery(api.users.current, {});
}

export function useUpdatePreferences() {
  return useMutation(api.users.updatePreferences);
}
