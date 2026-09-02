import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { DesktopAuthHandoff } from "./handoff";

/**
 * PRD §6.3, step 3. The Electron main process opens the *system browser* here
 * with a PKCE challenge and state. Never an embedded BrowserWindow: OAuth
 * providers block embedded webviews, and it would be a credential-capturing
 * surface inside our own bundle.
 *
 * This route is behind Clerk (see middleware.ts), so reaching it while signed
 * out sends the user through sign-in and back automatically.
 */
export default async function DesktopAuthPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const challenge = typeof params.challenge === "string" ? params.challenge : null;
  const state = typeof params.state === "string" ? params.state : null;
  // Dev-only loopback (RFC 8252 §7.3): the Electron dev binary cannot own the
  // orbit:// scheme on macOS. Anything but 127.0.0.1 is ignored.
  const loopback =
    typeof params.redirect === "string" && /^http:\/\/127\.0\.0\.1:\d+\/auth$/.test(params.redirect)
      ? params.redirect
      : null;

  const { userId } = await auth();
  if (userId === null) {
    const target = `/desktop-auth?challenge=${challenge ?? ""}&state=${state ?? ""}`;
    redirect(`/sign-in?redirect_url=${encodeURIComponent(target)}`);
  }

  if (challenge === null || state === null) {
    return (
      <Shell title="Link failed">
        <p className="text-fg-muted text-sm">
          This link is missing its challenge or state parameter. Start sign-in again from the
          desktop app.
        </p>
      </Shell>
    );
  }

  return (
    <Shell title="Linking your desktop app">
      <DesktopAuthHandoff challenge={challenge} state={state} redirect={loopback} />
    </Shell>
  );
}

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-canvas flex min-h-dvh items-center justify-center p-6">
      <div className="border-border bg-raised w-full max-w-sm space-y-3 rounded-xl border p-6 text-center">
        <h1 className="text-fg text-lg font-semibold tracking-tight">{title}</h1>
        {children}
      </div>
    </div>
  );
}
