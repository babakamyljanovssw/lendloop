"use client";

import Link from "next/link";
import { SignInButton } from "@clerk/nextjs";
import { useConvexAuth } from "convex/react";
import { Button } from "./ui";

export function SignInCta() {
  const { isAuthenticated } = useConvexAuth();
  if (isAuthenticated) {
    return (
      <Link
        href="/app"
        className="inline-flex min-h-12 w-fit items-center rounded bg-signal px-5 text-lg font-semibold hover:bg-[#ffd35c]"
      >
        Open the tool board
      </Link>
    );
  }
  return (
    <SignInButton mode="modal" forceRedirectUrl="/app" signUpForceRedirectUrl="/app">
      <Button look="primary" className="min-h-12 w-fit px-5 text-lg">
        Sign in to lend or borrow
      </Button>
    </SignInButton>
  );
}
