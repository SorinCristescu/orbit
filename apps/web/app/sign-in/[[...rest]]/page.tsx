import { Suspense } from "react";
import { AuthForm } from "../../auth/AuthForm";

export default function Page() {
  return (
    <Suspense>
      <AuthForm initialMode="sign-in" />
    </Suspense>
  );
}
