"use client";

import { useSignIn, useSignUp } from "@clerk/nextjs";
import { isClerkAPIResponseError } from "@clerk/nextjs/errors";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button, Spinner } from "@orbit/ui";

type Mode = "sign-in" | "sign-up" | "verify";

/**
 * Custom Clerk flows (no prebuilt <SignIn/>): email + password, email-code
 * verification on sign-up, Google OAuth. Styled with the same tokens as the
 * app. `redirect_url` is honoured so the desktop hand-off returns to
 * /desktop-auth after signing in.
 */
export function AuthForm({ initialMode }: { initialMode: "sign-in" | "sign-up" }) {
  const router = useRouter();
  const params = useSearchParams();
  const signInApi = useSignIn();
  const signUpApi = useSignUp();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const next = params.get("redirect_url") ?? "/";
  const ready = signInApi.isLoaded && signUpApi.isLoaded;

  const fail = (e: unknown) => {
    setError(
      isClerkAPIResponseError(e)
        ? (e.errors[0]?.longMessage ?? e.errors[0]?.message ?? "Something went wrong.")
        : "Something went wrong. Try again.",
    );
  };

  const finish = async (setActive: (p: { session: string }) => Promise<void>, sessionId: string | null) => {
    if (sessionId === null) throw new Error("No session was created.");
    await setActive({ session: sessionId });
    router.push(next);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!signInApi.isLoaded || !signUpApi.isLoaded) return;
    setBusy(true);
    setError(null);
    try {
      if (mode === "sign-in") {
        const result = await signInApi.signIn.create({ identifier: email, password });
        if (result.status === "complete") await finish(signInApi.setActive, result.createdSessionId);
        else setError("This account needs another step Orbit doesn't handle yet (2FA). Use the Google button or contact support.");
      } else if (mode === "sign-up") {
        await signUpApi.signUp.create({ emailAddress: email, password });
        await signUpApi.signUp.prepareEmailAddressVerification({ strategy: "email_code" });
        setMode("verify");
      } else {
        const result = await signUpApi.signUp.attemptEmailAddressVerification({ code });
        if (result.status === "complete") await finish(signUpApi.setActive, result.createdSessionId);
        else setError("That code didn't verify. Check it and try again.");
      }
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const google = async () => {
    if (!signInApi.isLoaded) return;
    setError(null);
    try {
      await signInApi.signIn.authenticateWithRedirect({
        strategy: "oauth_google",
        redirectUrl: "/sso-callback",
        redirectUrlComplete: next,
      });
    } catch (err) {
      fail(err);
    }
  };

  const field =
    "border-border bg-canvas text-fg placeholder:text-fg-subtle focus:border-border-strong w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-(--ring)";

  return (
    <div className="bg-canvas flex min-h-dvh items-center justify-center p-6">
      <form onSubmit={(e) => void submit(e)} className="border-border bg-raised w-full max-w-sm space-y-4 rounded-xl border p-6">
        <div>
          <h1 className="text-fg text-lg font-semibold tracking-tight">
            {mode === "sign-in" ? "Sign in to Orbit" : mode === "sign-up" ? "Create your Orbit account" : "Check your email"}
          </h1>
          <p className="text-fg-subtle text-xs">
            {mode === "verify" ? `We sent a 6-digit code to ${email}.` : "One account, every machine."}
          </p>
        </div>

        {mode !== "verify" ? (
          <>
            <Button type="button" variant="outline" className="w-full" disabled={!ready} onClick={() => void google()}>
              Continue with Google
            </Button>
            <div className="text-fg-subtle flex items-center gap-3 text-xs">
              <span className="bg-border h-px flex-1" /> or <span className="bg-border h-px flex-1" />
            </div>
            <label className="block space-y-1">
              <span className="text-fg text-sm">Email</span>
              <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={field} />
            </label>
            <label className="block space-y-1">
              <span className="text-fg text-sm">Password</span>
              <input
                type="password"
                autoComplete={mode === "sign-in" ? "current-password" : "new-password"}
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={field}
              />
            </label>
            {/* Clerk's bot protection mounts here on sign-up; harmless when off. */}
            {mode === "sign-up" && <div id="clerk-captcha" />}
          </>
        ) : (
          <label className="block space-y-1">
            <span className="text-fg text-sm">Verification code</span>
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className={`${field} font-mono tracking-widest`}
              autoFocus
            />
          </label>
        )}

        {error !== null && (
          <p role="alert" className="text-danger text-sm">
            {error}
          </p>
        )}

        <Button type="submit" variant="primary" className="w-full" disabled={!ready || busy}>
          {busy && <Spinner className="size-3.5" />}
          {mode === "sign-in" ? "Sign in" : mode === "sign-up" ? "Create account" : "Verify"}
        </Button>

        {mode === "verify" ? (
          <button
            type="button"
            className="text-fg-subtle hover:text-fg w-full text-center text-xs"
            onClick={() => void signUpApi.signUp?.prepareEmailAddressVerification({ strategy: "email_code" })}
          >
            Send a new code
          </button>
        ) : (
          <p className="text-fg-subtle text-center text-xs">
            {mode === "sign-in" ? "No account yet? " : "Already have an account? "}
            <button
              type="button"
              className="text-fg underline-offset-2 hover:underline"
              onClick={() => {
                setError(null);
                setMode(mode === "sign-in" ? "sign-up" : "sign-in");
              }}
            >
              {mode === "sign-in" ? "Create one" : "Sign in"}
            </button>
          </p>
        )}
      </form>
    </div>
  );
}
