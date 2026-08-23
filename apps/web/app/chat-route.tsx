"use client";

import { Authenticated, AuthLoading, Unauthenticated } from "convex/react";
import { useRouter } from "next/navigation";
import { AppShell, Button, Spinner } from "@orbit/ui";
import type { Id } from "@orbit/backend/dataModel";

/**
 * Constraint 5: the three states of auth are explicit. AuthLoading is a real
 * state, not a flash — without it the sign-in prompt appears for a beat on
 * every load for a signed-in user.
 */
export function ChatRoute({ threadId }: { threadId: Id<"threads"> | null }) {
  const router = useRouter();

  return (
    <>
      <AuthLoading>
        <div className="bg-canvas flex h-dvh items-center justify-center">
          <Spinner className="text-fg-subtle" />
        </div>
      </AuthLoading>

      <Unauthenticated>
        <div className="bg-canvas flex h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
          <h1 className="text-fg text-2xl font-semibold tracking-tight">Orbit</h1>
          <p className="text-fg-muted max-w-sm text-sm">
            A keyboard-driven assistant that follows you across every machine you own.
          </p>
          <Button variant="primary" onClick={() => router.push("/sign-in")}>
            Sign in
          </Button>
        </div>
      </Unauthenticated>

      <Authenticated>
        <AppShell
          threadId={threadId}
          onNavigate={(id) => router.push(id === null ? "/" : `/t/${id}`)}
        />
      </Authenticated>
    </>
  );
}
