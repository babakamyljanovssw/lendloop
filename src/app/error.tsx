"use client";

import { Button } from "@/components/ui";

export default function ErrorPage({ retry }: { error: Error; retry: () => void }) {
  return (
    <main className="mx-auto max-w-6xl px-5 py-16">
      <h1 className="mb-3 font-display text-3xl font-bold">This page couldn’t load</h1>
      <p className="mb-6 text-steel">LendLoop can’t reach its database right now.</p>
      <Button look="primary" onClick={retry}>
        Try again
      </Button>
    </main>
  );
}
