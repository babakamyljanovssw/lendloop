import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { callAs, copyLoan, OUTBOUND, setup, type World } from "./helpers";
import { sign, webhookText } from "../convex/lib/signing";

let w: World;
beforeEach(async () => {
  w = await setup();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const messages = () => w.t.run((ctx) => ctx.db.query("notifications").collect());
const claim = async (body: object) =>
  await (await callAs(w.t, "POST", "/automation/claim", body)).json();
const report = (body: object) => callAs(w.t, "POST", "/automation/result", body);

describe("Convex to n8n", () => {
  it("sends a signed webhook with an ID and no personal data", async () => {
    await w.request();
    expect(w.webhook).toHaveBeenCalledTimes(1);
    const [url, init] = w.webhook.mock.calls[0] as unknown as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    const body = init.body as string;
    expect(url).toBe("https://n8n.test/webhook/lendloop-notify");
    expect(Object.keys(JSON.parse(body))).toEqual(["notificationId"]);
    expect(headers["X-LendLoop-Signature"]).toBe(
      await sign(OUTBOUND, webhookText(headers["X-LendLoop-Timestamp"], body)),
    );
  });

  it("retries five times, then shows the failure to admins, who can retry", async () => {
    w.webhook.mockImplementation(async () => new Response("", { status: 500 }));
    await w.request();
    expect(w.webhook).toHaveBeenCalledTimes(5);
    const { notifications } = await w.ada.query(api.automation.problems, {});
    expect(notifications).toMatchObject([{ status: "failed", error: "n8n answered 500." }]);

    w.webhook.mockImplementation(async () => new Response("{}", { status: 200 }));
    await w.ada.mutation(api.automation.retry, { notificationId: notifications[0].id });
    await w.settle();
    expect((await messages())[0].status).toBe("pending");
    expect(w.webhook).toHaveBeenCalledTimes(6);
  });

  it("recovers when n8n is briefly down", async () => {
    w.webhook.mockImplementationOnce(async () => {
      throw new Error("down");
    });
    await w.request();
    expect(w.webhook).toHaveBeenCalledTimes(2);
    expect((await messages())[0]).toMatchObject({ status: "pending", deliveryAttempts: 2 });
  });

  it("queues nothing when the loan change is refused", async () => {
    await w.ben
      .mutation(api.loans.request, { toolId: w.toolId, startDate: "2020-01-01", endDate: "2020-01-02" })
      .catch(() => {});
    expect(await messages()).toEqual([]);
  });
});

describe("n8n to Convex signatures", () => {
  it("refuses unsigned, wrongly signed, old, moved and changed requests", async () => {
    const body = { executionId: "1", loanId: "x" };
    const path = "/automation/claim";
    expect((await w.t.fetch(path, { method: "POST", body: JSON.stringify(body) })).status).toBe(401);
    expect((await w.t.fetch("/automation/overdue", { method: "GET" })).status).toBe(401);
    const status = async (options: object) =>
      (await callAs(w.t, "POST", path, body, options)).status;
    expect(await status({ secret: OUTBOUND })).toBe(401); // the other direction's key
    expect(await status({ ageSeconds: 301 })).toBe(401);
    expect(await status({ ageSeconds: -301 })).toBe(401);
    expect(await status({ signedPath: "/automation/result" })).toBe(401);
    expect(await status({ tamper: JSON.stringify({ ...body, loanId: "y" }) })).toBe(401);
    expect(await status({ ageSeconds: 299 })).toBe(200);
  });

  it("stays closed when the secret isn't set", async () => {
    vi.stubEnv("N8N_TO_CONVEX_SECRET", "");
    expect((await callAs(w.t, "GET", "/automation/overdue")).status).toBe(503);
  });

  it("answers bad input with 400", async () => {
    expect((await callAs(w.t, "POST", "/automation/claim", {})).status).toBe(400);
    expect((await callAs(w.t, "POST", "/automation/claim", [1])).status).toBe(400);
    expect((await report({ notificationId: "a", executionId: "b", outcome: "maybe" })).status).toBe(400);
  });
});

describe("sending once", () => {
  it("gives the claim to one execution, which may ask again", async () => {
    await w.request();
    const notificationId = (await messages())[0]._id;
    const first = await claim({ executionId: "run-1", notificationId });
    expect(first).toEqual({
      proceed: true,
      notificationId,
      kind: "requested",
      toEmail: "olive@example.com",
      toName: "Olive",
      otherName: "Ben",
      toolName: "Cordless drill",
      startDate: "2026-03-12",
      endDate: "2026-03-14",
    });
    expect(await claim({ executionId: "run-1", notificationId })).toEqual(first);
    expect(await claim({ executionId: "run-2", notificationId })).toMatchObject({ proceed: false });
  });

  it("records a result once, and only from the run that holds the claim", async () => {
    await w.request();
    const notificationId = (await messages())[0]._id;
    await claim({ executionId: "run-1", notificationId });
    const sent = { notificationId, executionId: "run-1", outcome: "sent" };
    expect((await report({ ...sent, executionId: "run-2" })).status).toBe(409);
    expect(await (await report(sent)).json()).toEqual({ result: "recorded" });
    expect(await (await report(sent)).json()).toEqual({ result: "duplicate" });
    expect(await (await report({ ...sent, outcome: "failed" })).json()).toEqual({ result: "duplicate" });
    expect((await messages())[0].status).toBe("sent");
    expect(await claim({ executionId: "run-1", notificationId })).toMatchObject({ proceed: false });
  });
});

describe("messages that are out of date", () => {
  it("skips an approval that was withdrawn before its email went out", async () => {
    const loanId = await w.request();
    await w.olive.mutation(api.loans.approve, { loanId });
    await w.olive.mutation(api.loans.decline, { loanId });
    const byKind = Object.fromEntries((await messages()).map((m) => [m.kind, m]));
    expect(byKind.requested.status).toBe("skipped");
    expect(byKind.approved.status).toBe("skipped");
    const late = await claim({ executionId: "late", notificationId: byKind.approved._id });
    expect(late).toMatchObject({ proceed: false });
    const now = await claim({ executionId: "now", notificationId: byKind.declined._id });
    expect(now).toMatchObject({ proceed: true, kind: "declined" });
  });

  it("clears a failed reminder from the admin page once the tool is back", async () => {
    const loanId = await w.overdueLoan();
    const { notificationId } = await claim({ executionId: "a", loanId });
    await report({ notificationId, executionId: "a", outcome: "failed" });
    const failed = async () => (await w.ada.query(api.automation.problems, {})).notifications;
    expect(await failed()).toHaveLength(1);

    vi.setSystemTime(new Date("2026-03-16T09:00:00Z"));
    const next = await claim({ executionId: "b", loanId });
    expect(await failed()).toHaveLength(0); // replaced by today's
    await report({ notificationId: next.notificationId, executionId: "b", outcome: "failed" });
    expect(await failed()).toHaveLength(1);
    await w.olive.mutation(api.loans.markReturned, { loanId });
    expect(await failed()).toHaveLength(0);
  });
});

describe("overdue reminders", () => {
  const overdue = async () =>
    (await (await callAs(w.t, "GET", "/automation/overdue")).json()).loans;

  it("lists overdue loans without personal data, and reminds once a day", async () => {
    const loanId = await w.overdueLoan();
    expect(await overdue()).toEqual([{ loanId, dueDate: "2026-03-12", daysOverdue: 3 }]);

    const claimed = await claim({ executionId: "day-1", loanId });
    expect(claimed).toMatchObject({ proceed: true, kind: "overdue", toEmail: "ben@example.com" });
    // A second run started by mistake at the same time.
    expect(await claim({ executionId: "day-1b", loanId })).toMatchObject({ proceed: false });
    await report({ notificationId: claimed.notificationId, executionId: "day-1", outcome: "sent" });
    expect(await overdue()).toEqual([]);
    expect((await messages()).filter((m) => m.kind === "overdue")).toHaveLength(1);

    vi.setSystemTime(new Date("2026-03-16T09:00:00Z"));
    expect(await overdue()).toMatchObject([{ daysOverdue: 4 }]);
  });

  it("doesn't chase the next borrower while the tool is still with the last one", async () => {
    const first = await w.overdueLoan(); // Ben has it, due 12 March
    const next = await copyLoan(w.t, first, { startDate: "2026-03-13", endDate: "2026-03-14" });
    expect(await overdue()).toMatchObject([{ loanId: first }]);
    expect(await claim({ executionId: "x", loanId: next })).toMatchObject({ proceed: false });
  });

  it("isn't overdue on the last day", async () => {
    await w.overdueLoan();
    vi.setSystemTime(new Date("2026-03-12T23:59:00Z"));
    expect(await overdue()).toEqual([]);
  });

  it("sends nothing if the tool came back after the list was read", async () => {
    const loanId = await w.overdueLoan();
    expect(await overdue()).toHaveLength(1);
    await w.olive.mutation(api.loans.markReturned, { loanId });
    expect(await claim({ executionId: "day-1", loanId })).toMatchObject({ proceed: false });
  });

  it("can try again the same day after a failure", async () => {
    const loanId = await w.overdueLoan();
    const { notificationId } = await claim({ executionId: "a", loanId });
    await report({ notificationId, executionId: "a", outcome: "failed", error: "mail server down" });
    expect(await overdue()).toHaveLength(1);
    expect(await claim({ executionId: "b", loanId })).toMatchObject({ proceed: true, notificationId });
  });
});

describe("failures are visible", () => {
  it("records a failed run once and releases what it was holding", async () => {
    await w.request();
    const notificationId = (await messages())[0]._id;
    await claim({ executionId: "run-9", notificationId });
    const incident = { executionId: "run-9", workflow: "Notify", node: "Send email", message: "boom" };
    const send = async () =>
      await (await callAs(w.t, "POST", "/automation/incident", incident)).json();
    expect(await send()).toEqual({ result: "recorded" });
    expect(await send()).toEqual({ result: "duplicate" });
    const problems = await w.ada.query(api.automation.problems, {});
    expect(problems.incidents).toHaveLength(1);
    expect(problems.notifications).toMatchObject([{ id: notificationId, status: "failed" }]);
  });

  it("still sees a new failure when a reinstalled n8n reuses a run number", async () => {
    const incident = { executionId: "5", workflow: "Notify", node: "Send email", message: "boom" };
    await callAs(w.t, "POST", "/automation/incident", incident);
    vi.setSystemTime(Date.now() + 2 * 60 * 60 * 1000);
    await w.request();
    const notificationId = (await messages())[0]._id;
    await claim({ executionId: "5", notificationId });
    await callAs(w.t, "POST", "/automation/incident", incident);
    const problems = await w.ada.query(api.automation.problems, {});
    expect(problems.incidents).toHaveLength(2);
    expect(problems.notifications).toMatchObject([{ id: notificationId }]);
  });

  it("fails messages that n8n never picked up or never finished", async () => {
    await w.request();
    expect(await w.t.mutation(internal.automation.failStalled, {})).toBe(0);
    vi.setSystemTime(Date.now() + 16 * 60 * 1000);
    expect(await w.t.mutation(internal.automation.failStalled, {})).toBe(1);
    expect((await messages())[0]).toMatchObject({ status: "failed", error: "n8n never picked this up." });
  });
});
