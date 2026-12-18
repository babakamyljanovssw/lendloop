import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { copyLoan, expectCode, firstPage, setup, type World } from "./helpers";

let w: World;
beforeEach(async () => {
  w = await setup();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const ask = (as: World["ben"], startDate: string, endDate: string) =>
  as.mutation(api.loans.request, { toolId: w.toolId, startDate, endDate });

describe("requesting", () => {
  it("refuses bad dates", async () => {
    await expectCode(ask(w.ben, "2026-03-09", "2026-03-11"), "INVALID"); // past
    await expectCode(ask(w.ben, "2026-03-12", "2026-03-11"), "INVALID"); // backwards
    await expectCode(ask(w.ben, "2026-03-12", "2026-04-11"), "INVALID"); // 31 days
    await expectCode(ask(w.ben, "2026-04-31", "2026-05-01"), "INVALID"); // no such day
    await expectCode(ask(w.ben, "12/03/2026", "2026-03-13"), "INVALID");
    await expectCode(ask(w.ben, "2026-12-01", "2026-12-02"), "INVALID"); // too far ahead
  });

  it("accepts a one-day loan and exactly 30 days", async () => {
    await ask(w.ben, "2026-03-10", "2026-03-10");
    await ask(w.mallory, "2026-03-12", "2026-04-10");
  });

  it("refuses your own tool, a second open request and a removed tool", async () => {
    await expectCode(ask(w.olive, "2026-03-12", "2026-03-13"), "FORBIDDEN");
    await ask(w.ben, "2026-03-12", "2026-03-13");
    await expectCode(ask(w.ben, "2026-03-20", "2026-03-21"), "CONFLICT");
    await w.olive.mutation(api.tools.remove, { toolId: w.toolId });
    await expectCode(ask(w.mallory, "2026-03-12", "2026-03-13"), "NOT_FOUND");
  });
});

describe("long histories", () => {
  it("never pushes an open loan off the lists", async () => {
    const loanId = await w.overdueLoan();
    for (let i = 0; i < 120; i++) await copyLoan(w.t, loanId, { status: "cancelled" });
    expect((await w.olive.query(api.loans.incoming, {}))[0].id).toBe(loanId);
    expect((await w.ben.query(api.loans.myRequests, {}))[0].id).toBe(loanId);
  });

  it("stops someone asking and cancelling in a loop", async () => {
    for (let i = 0; i < 20; i++) {
      const loanId = await ask(w.mallory, "2026-03-12", "2026-03-13");
      await w.mallory.mutation(api.loans.cancel, { loanId });
    }
    await expectCode(ask(w.mallory, "2026-03-12", "2026-03-13"), "CONFLICT");
    await ask(w.ben, "2026-03-12", "2026-03-13");
  });
});

describe("when the person before is late", () => {
  async function lateHandover() {
    const first = await ask(w.ben, "2026-03-10", "2026-03-12");
    const next = await ask(w.mallory, "2026-03-14", "2026-03-16");
    await w.olive.mutation(api.loans.approve, { loanId: first });
    await w.olive.mutation(api.loans.approve, { loanId: next });
    vi.setSystemTime(new Date("2026-03-15T09:00:00Z"));
    return { first, next };
  }

  it("the next loan hasn't started, so both sides can still back out", async () => {
    const { next } = await lateHandover();
    expect((await w.mallory.query(api.loans.myRequests, {}))[0]).toMatchObject({
      started: false,
      overdue: false,
    });
    await expectCode(w.olive.mutation(api.loans.markReturned, { loanId: next }), "CONFLICT");
    await w.mallory.mutation(api.loans.cancel, { loanId: next });
  });

  it("the next loan starts once the tool is back", async () => {
    const { first, next } = await lateHandover();
    await w.olive.mutation(api.loans.markReturned, { loanId: first });
    expect((await w.mallory.query(api.loans.myRequests, {}))[0].started).toBe(true);
    await w.olive.mutation(api.loans.markReturned, { loanId: next });
  });

  it("closes the next loan if its dates have passed by then", async () => {
    const { first } = await lateHandover();
    vi.setSystemTime(new Date("2026-03-17T09:00:00Z"));
    await w.olive.mutation(api.loans.markReturned, { loanId: first });
    expect((await w.mallory.query(api.loans.myRequests, {}))[0].status).toBe("declined");
  });
});

describe("approving", () => {
  it("can't double-book a tool", async () => {
    const first = await ask(w.ben, "2026-03-12", "2026-03-14");
    const second = await ask(w.mallory, "2026-03-14", "2026-03-16"); // shares one day
    await w.olive.mutation(api.loans.approve, { loanId: first });
    await expectCode(w.olive.mutation(api.loans.approve, { loanId: second }), "CONFLICT");
    await expectCode(ask(w.ada, "2026-03-13", "2026-03-13"), "CONFLICT");
    await ask(w.ada, "2026-03-15", "2026-03-15"); // the day after is free
  });

  it("only allows sensible status changes", async () => {
    const loanId = await w.request("2026-03-10", "2026-03-12");
    await expectCode(w.olive.mutation(api.loans.markReturned, { loanId }), "CONFLICT");
    await w.olive.mutation(api.loans.approve, { loanId });
    await expectCode(w.olive.mutation(api.loans.approve, { loanId }), "CONFLICT");
    await expectCode(w.olive.mutation(api.loans.decline, { loanId }), "CONFLICT"); // started
    await expectCode(w.ben.mutation(api.loans.cancel, { loanId }), "CONFLICT"); // started
    await w.olive.mutation(api.loans.markReturned, { loanId });
    await expectCode(w.olive.mutation(api.loans.markReturned, { loanId }), "CONFLICT");
  });

  it("lets either side back out before the start date", async () => {
    const a = await w.request("2026-03-12", "2026-03-13");
    await w.olive.mutation(api.loans.approve, { loanId: a });
    await expectCode(w.olive.mutation(api.loans.markReturned, { loanId: a }), "CONFLICT");
    await w.olive.mutation(api.loans.decline, { loanId: a });
    const b = await w.request("2026-03-12", "2026-03-13");
    await w.olive.mutation(api.loans.approve, { loanId: b });
    await w.ben.mutation(api.loans.cancel, { loanId: b });
  });
});

describe("availability", () => {
  it("follows the loan, and an overdue tool stays unavailable", async () => {
    const available = async () => (await w.ben.query(api.tools.list, firstPage)).page[0].available;
    const loanId = await w.overdueLoan();
    expect(await available()).toBe(false);
    expect(await w.t.query(api.tools.listPublic, {})).toEqual([]);
    await expectCode(ask(w.mallory, "2026-03-20", "2026-03-21"), "CONFLICT");
    await w.olive.mutation(api.loans.markReturned, { loanId });
    expect(await available()).toBe(true);
  });

  it("blocks removing a tool that is on loan", async () => {
    await w.overdueLoan();
    await expectCode(w.olive.mutation(api.tools.remove, { toolId: w.toolId }), "CONFLICT");
  });
});
