"use client";

import { useState } from "react";
import { ConvexError } from "convex/values";

/** Runs one mutation at a time, and keeps a message that is safe to show if it fails. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (e) {
      const data = e instanceof ConvexError ? (e.data as { message?: string }) : null;
      setError(data?.message ?? "That didn’t work. Check your connection and try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { run, busy, error, clear: () => setError(null) };
}
