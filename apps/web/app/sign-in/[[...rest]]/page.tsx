import { SignIn } from "@clerk/nextjs";

export default function Page() {
  return (
    <div className="bg-canvas flex min-h-dvh items-center justify-center p-6">
      <SignIn
        appearance={{
          elements: {
            rootBox: "w-full max-w-sm",
            card: "bg-raised border border-[var(--border)] shadow-none",
          },
        }}
      />
    </div>
  );
}
