"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { SignInButton, UserButton } from "@clerk/nextjs";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { useAction } from "@/lib/use-action";
import { Button, ErrorText, Field, inputClass, Loading } from "./ui";

const TABS = [
  { href: "/app", label: "Tool board" },
  { href: "/app/listings", label: "My listings" },
  { href: "/app/requests", label: "My requests" },
  { href: "/app/incoming", label: "Incoming requests" },
];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { isAuthenticated, isLoading } = useConvexAuth();
  const me = useQuery(api.users.me, isAuthenticated ? {} : "skip");
  const ensure = useMutation(api.users.ensure);
  const { run, error } = useAction();

  useEffect(() => {
    if (isAuthenticated) void run(() => ensure({}));
    // Once per sign-in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated]);

  // On a phone the tabs scroll sideways, so bring the current one into view.
  useEffect(() => {
    document
      .querySelector('nav [aria-current="page"]')
      ?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [pathname, me?.role]);

  const tabs = me?.role === "admin" ? [...TABS, { href: "/app/admin", label: "Admin" }] : TABS;
  return (
    <>
      <header className="border-b border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-8 gap-y-2 px-5 pt-4">
          <Link href="/" className="font-display text-2xl font-bold text-board">
            LendLoop
          </Link>
          <nav aria-label="Main" className="order-3 -mx-5 w-screen overflow-x-auto px-5 md:order-2 md:mx-0 md:w-auto md:px-0">
            <ul className="flex gap-6">
              {tabs.map((tab) => (
                <li key={tab.href} className="shrink-0">
                  <Link
                    href={tab.href}
                    aria-current={pathname === tab.href ? "page" : undefined}
                    className="block border-b-4 border-transparent py-3 font-semibold text-steel hover:text-ink aria-[current=page]:border-signal aria-[current=page]:text-ink"
                  >
                    {tab.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <div className="order-2 ml-auto md:order-3">
            <UserButton />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-5 py-8">
        {me?.needsName ? (
          <NameForm />
        ) : me ? (
          children
        ) : error ? (
          <ErrorText>{error}</ErrorText>
        ) : !isLoading && !isAuthenticated ? (
          <SignInButton mode="modal" forceRedirectUrl="/app">
            <Button look="primary">Sign in to lend or borrow</Button>
          </SignInButton>
        ) : (
          <Loading />
        )}
      </main>
    </>
  );
}

/** Shown once, when the sign-in brought no first name. */
function NameForm() {
  const setName = useMutation(api.users.setName);
  const { run, busy, error } = useAction();
  const [name, setValue] = useState("");
  return (
    <form
      className="max-w-md space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(() => setName({ name }));
      }}
    >
      <h1 className="font-display text-3xl font-bold">What should neighbours call you?</h1>
      <Field label="First name" hint="Shown next to your tools and requests.">
        <input
          className={inputClass}
          value={name}
          onChange={(event) => setValue(event.target.value)}
          maxLength={40}
          autoComplete="given-name"
          required
          autoFocus
        />
      </Field>
      <ErrorText>{error}</ErrorText>
      <Button type="submit" look="primary" disabled={busy}>
        Continue
      </Button>
    </form>
  );
}
