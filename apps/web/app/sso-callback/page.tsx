import { AuthenticateWithRedirectCallback } from "@clerk/nextjs";

/** Google returns here; Clerk completes the sign-in and continues to redirectUrlComplete. */
export default function Page() {
  return <AuthenticateWithRedirectCallback />;
}
