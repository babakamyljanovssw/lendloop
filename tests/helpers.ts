/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";
import { requestText, sign } from "../convex/lib/signing";

const modules = import.meta.glob("../convex/**/*.ts");

export const NOW = new Date("2026-03-10T12:00:00Z");
export const INBOUND = "test-n8n-to-convex";
export const OUTBOUND = "test-convex-to-n8n";

export const drill = {
  name: "Cordless drill",
  category: "power_tools" as const,
  condition: "good" as const,
  description: "Two batteries.",
};

/** Olive owns a drill, Ben borrows, Mallory is a stranger, Ada is the admin. */
export async function setup() {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("N8N_TO_CONVEX_SECRET", INBOUND);
  vi.stubEnv("CONVEX_TO_N8N_SECRET", OUTBOUND);
  vi.stubEnv("N8N_WEBHOOK_URL", "https://n8n.test/webhook/lendloop-notify");
  const webhook = vi.fn(async () => new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", webhook);

  const t = convexTest(schema, modules);
  const person = async (name: string) => {
    const as = t.withIdentity({
      subject: name,
      tokenIdentifier: `https://clerk.test|${name}`,
      givenName: name,
      email: `${name.toLowerCase()}@example.com`,
    });
    await as.mutation(api.users.ensure, {});
    return as;
  };
  const olive = await person("Olive");
  const ben = await person("Ben");
  const mallory = await person("Mallory");
  const ada = await person("Ada");
  await t.mutation(internal.users.setRole, { email: "ada@example.com", role: "admin" });
  const toolId = await olive.mutation(api.tools.create, drill);

  const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  const request = async (startDate = "2026-03-12", endDate = "2026-03-14") => {
    const loanId = await ben.mutation(api.loans.request, { toolId, startDate, endDate });
    await settle();
    return loanId;
  };
  /** A loan that was due on 12 March, seen on 15 March. */
  const overdueLoan = async () => {
    const loanId = await request("2026-03-10", "2026-03-12");
    await olive.mutation(api.loans.approve, { loanId });
    await settle();
    vi.setSystemTime(new Date("2026-03-15T09:00:00Z"));
    return loanId;
  };
  return { t, olive, ben, mallory, ada, toolId, webhook, settle, request, overdueLoan };
}

/** Adds a copy of a loan straight to the database, to set up states that take weeks in real life. */
export async function copyLoan(t: World["t"], loanId: Id<"loans">, changes: Partial<Doc<"loans">>) {
  return await t.run(async (ctx) => {
    const { toolId, ownerId, borrowerId, startDate, endDate, status } = (await ctx.db.get("loans", loanId))!;
    const copy = { toolId, ownerId, borrowerId, startDate, endDate, status, ...changes };
    return await ctx.db.insert("loans", copy);
  });
}

export const firstPage = { paginationOpts: { numItems: 50, cursor: null } };

export type World = Awaited<ReturnType<typeof setup>>;

/** Calls an automation endpoint the way n8n does. */
export async function callAs(
  t: World["t"],
  method: "GET" | "POST",
  path: string,
  data?: unknown,
  options: { secret?: string; ageSeconds?: number; signedPath?: string; tamper?: string } = {},
) {
  const body = data === undefined ? "" : JSON.stringify(data);
  const timestamp = String(Math.floor(Date.now() / 1000) - (options.ageSeconds ?? 0));
  const signature = await sign(
    options.secret ?? INBOUND,
    requestText(timestamp, method, options.signedPath ?? path, body),
  );
  return await t.fetch(path, {
    method,
    headers: { "X-LendLoop-Timestamp": timestamp, "X-LendLoop-Signature": signature },
    ...(method === "POST" ? { body: options.tamper ?? body } : {}),
  });
}

export async function expectCode(promise: Promise<unknown>, code: string) {
  const error = await promise.then(
    () => null,
    (e) => e,
  );
  expect(error, `expected ${code}, but the call succeeded`).not.toBeNull();
  const data = typeof error.data === "string" ? JSON.parse(error.data) : error.data;
  expect(data?.code, String(error)).toBe(code);
}
