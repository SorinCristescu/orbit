"use client";

import { useState } from "react";
import { Button, Spinner, useOrbitConfig } from "@orbit/ui";

type Status = "idle" | "exchanging" | "failed";

/**
 * PRD §6.3 steps 3–4. The code is minted only after an explicit click: a
 * page that linked on load could be driven by a crafted link, and whoever
 * crafted it holds the PKCE verifier — the click is the user's consent that
 * *this* desktop is theirs.
 */
export function DesktopAuthHandoff({
  challenge,
  state,
  redirect,
}: {
  challenge: string;
  state: string;
  redirect: string | null;
}) {
  const config = useOrbitConfig();
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);

  const link = async () => {
    setStatus("exchanging");
    setError(null);
    try {
      const token = await config.getAuthToken();
      const res = await fetch(`${config.convexSiteUrl}/desktop-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token ?? ""}` },
        body: JSON.stringify({ challenge }),
      });
      if (!res.ok) throw new Error(`Hand-off refused (${res.status}).`);
      const { code } = (await res.json()) as { code: string };
      const target = new URL(redirect ?? "orbit://auth");
      target.searchParams.set("code", code);
      target.searchParams.set("state", state);
      window.location.assign(target.toString());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not complete the hand-off.");
      setStatus("failed");
    }
  };

  if (status === "exchanging") {
    return (
      <div className="flex flex-col items-center gap-2 py-2">
        <Spinner className="text-fg-subtle" />
        <p className="text-fg-muted text-sm">Handing off to Orbit…</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-fg-muted text-sm">
        Only continue if you just started sign-in from the Orbit desktop app on this computer.
      </p>
      {error !== null ? <p className="text-danger text-sm">{error}</p> : null}
      <Button variant="primary" onClick={() => void link()}>
        {status === "failed" ? "Try again" : "Link this desktop app"}
      </Button>
      <p className="text-fg-subtle text-xs">You can close this tab afterwards.</p>
    </div>
  );
}
