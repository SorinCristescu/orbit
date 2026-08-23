// Mints a real Clerk session JWT using the `convex` template, so /stream can be
// exercised with genuine auth before any UI exists. Reads CLERK_SECRET_KEY from
// .env.local itself — the secret is never passed as an argument.
import fs from "node:fs";

const env = Object.fromEntries(
  fs
    .readFileSync(new URL("../.env.local", import.meta.url), "utf8")
    .split("\n")
    .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => {
      const i = l.indexOf("=");
      return [
        l.slice(0, i).trim(),
        l
          .slice(i + 1)
          .trim()
          .replace(/^["']|["']$/g, ""),
      ];
    }),
);

const SK = env.CLERK_SECRET_KEY;
if (!SK) {
  console.error("CLERK_SECRET_KEY not found in .env.local");
  process.exit(1);
}

const api = async (path, init = {}) => {
  const res = await fetch(`https://api.clerk.com/v1${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${SK}`, "Content-Type": "application/json", ...init.headers },
  });
  const body = await res.text();
  let json;
  try {
    json = JSON.parse(body);
  } catch {
    json = body;
  }
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${JSON.stringify(json).slice(0, 300)}`);
  return json;
};

const EMAIL = "orbit-verify@example.com";

// Reuse the verification user across runs so repeated calls stay idempotent.
const existing = await api(`/users?email_address=${encodeURIComponent(EMAIL)}`);
const user = existing.length
  ? existing[0]
  : await api("/users", {
      method: "POST",
      body: JSON.stringify({
        email_address: [EMAIL],
        password: "Orb1t-Verify-" + Math.random().toString(36).slice(2, 10) + "!",
        first_name: "Orbit",
        last_name: "Verify",
        skip_password_checks: true,
      }),
    });

const session = await api("/sessions", {
  method: "POST",
  body: JSON.stringify({ user_id: user.id }),
});

const token = await api(`/sessions/${session.id}/tokens/convex`, { method: "POST" });

console.log("CLERK_USER_ID=" + user.id);
console.log("ORBIT_JWT=" + token.jwt);
