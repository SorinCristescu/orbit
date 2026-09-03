"use client";

import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@orbit/backend/api";

/** PRD §5 F8: skills live in Convex, so this list is already synced across laptops. */
export function useSkills() {
  return useQuery(api.skills.list, {});
}

export function useSkillActions() {
  return {
    upload: useAction(api.skills.upload),
    revert: useMutation(api.skills.revert),
    setEnabled: useMutation(api.skills.setEnabled),
    setButton: useMutation(api.skills.setButton),
    remove: useMutation(api.skills.remove),
  };
}
