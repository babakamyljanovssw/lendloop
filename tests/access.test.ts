import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { drill, expectCode, firstPage, setup, type World } from "./helpers";

let w: World;
beforeEach(async () => {
  w = await setup();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("signed-out visitors", () => {
  it("see tool names and categories, and nothing else", async () => {
    expect(await w.t.query(api.tools.listPublic, {})).toEqual([
      { name: "Cordless drill", category: "power_tools" },
    ]);
  });

  it("can't call anything else", async () => {
    const loanId = await w.request();
    const dates = { startDate: "2026-03-20", endDate: "2026-03-21" };
    const calls = [
      w.t.query(api.tools.list, firstPage),
      w.t.query(api.tools.mine, {}),
      w.t.mutation(api.tools.create, drill),
      w.t.mutation(api.tools.update, { toolId: w.toolId, ...drill }),
      w.t.mutation(api.tools.remove, { toolId: w.toolId }),
      w.t.mutation(api.tools.removeAsAdmin, { toolId: w.toolId }),
      w.t.mutation(api.loans.request, { toolId: w.toolId, ...dates }),
      w.t.mutation(api.loans.approve, { loanId }),
      w.t.mutation(api.loans.decline, { loanId }),
      w.t.mutation(api.loans.cancel, { loanId }),
      w.t.mutation(api.loans.markReturned, { loanId }),
      w.t.query(api.loans.myRequests, {}),
      w.t.query(api.loans.incoming, {}),
      w.t.query(api.loans.listForAdmin, firstPage),
      w.t.query(api.users.listForAdmin, firstPage),
      w.t.query(api.automation.problems, {}),
      w.t.mutation(api.users.ensure, {}),
    ];
    for (const call of calls) await expectCode(call, "UNAUTHENTICATED");
  });
});

describe("users", () => {
  it("can't edit or remove someone else's tool", async () => {
    await expectCode(w.mallory.mutation(api.tools.update, { toolId: w.toolId, ...drill }), "NOT_FOUND");
    await expectCode(w.mallory.mutation(api.tools.remove, { toolId: w.toolId }), "NOT_FOUND");
  });

  it("can't act on a request they aren't part of", async () => {
    const loanId = await w.request();
    for (const action of [api.loans.approve, api.loans.decline, api.loans.cancel, api.loans.markReturned]) {
      await expectCode(w.mallory.mutation(action, { loanId }), "NOT_FOUND");
    }
    expect(await w.mallory.query(api.loans.incoming, {})).toEqual([]);
    expect(await w.mallory.query(api.loans.myRequests, {})).toEqual([]);
  });

  it("can't approve their own request", async () => {
    const loanId = await w.request();
    await expectCode(w.ben.mutation(api.loans.approve, { loanId }), "NOT_FOUND");
  });

  it("can't use admin functions, even the owner of the tool", async () => {
    const { page: users } = await w.ada.query(api.users.listForAdmin, firstPage);
    const oliveId = users.find((u) => u.name === "Olive")!.id;
    const calls = [
      w.olive.query(api.users.listForAdmin, firstPage),
      w.olive.query(api.loans.listForAdmin, firstPage),
      w.olive.query(api.automation.problems, {}),
      w.olive.mutation(api.users.setTrustedLender, { userId: oliveId, trusted: true }),
      w.olive.mutation(api.tools.removeAsAdmin, { toolId: w.toolId }),
    ];
    for (const call of calls) await expectCode(call, "FORBIDDEN");
  });

  it("keep their role when they sign in again", async () => {
    await w.ada.mutation(api.users.ensure, {});
    expect((await w.ada.query(api.users.me, {}))?.role).toBe("admin");
    await w.ben.mutation(api.users.ensure, {});
    expect((await w.ben.query(api.users.me, {}))?.role).toBe("user");
  });

  it("are asked for a first name when the sign-in has none, and keep the one they type", async () => {
    const noName = { subject: "Sam", tokenIdentifier: "https://clerk.test|Sam", email: "sam@example.com" };
    const sam = w.t.withIdentity(noName);
    await sam.mutation(api.users.ensure, {});
    expect(await sam.query(api.users.me, {})).toMatchObject({ name: "Neighbour", needsName: true });

    await expectCode(sam.mutation(api.users.setName, { name: "   " }), "INVALID");
    await sam.mutation(api.users.setName, { name: "  Sam   Lee " });
    await sam.mutation(api.users.ensure, {});
    expect(await sam.query(api.users.me, {})).toMatchObject({ name: "Sam Lee", needsName: false });

    // A first name added in Clerk later takes over.
    const named = w.t.withIdentity({ ...noName, givenName: "Samuel" });
    await named.mutation(api.users.ensure, {});
    expect(await named.query(api.users.me, {})).toMatchObject({ name: "Samuel", needsName: false });
    await expectCode(w.t.mutation(api.users.setName, { name: "Eve" }), "UNAUTHENTICATED");
  });

  it("see the other person's email only while a loan is approved", async () => {
    const loanId = await w.request("2026-03-10", "2026-03-12");
    const seen = async () => [
      (await w.ben.query(api.loans.myRequests, {}))[0].contact,
      (await w.olive.query(api.loans.incoming, {}))[0].contact,
    ];
    expect(await seen()).toEqual([null, null]);
    await w.olive.mutation(api.loans.approve, { loanId });
    expect(await seen()).toEqual(["olive@example.com", "ben@example.com"]);
    await w.olive.mutation(api.loans.markReturned, { loanId });
    expect(await seen()).toEqual([null, null]);
    expect(JSON.stringify(await w.ben.query(api.tools.list, firstPage))).not.toContain("@");
  });
});

describe("admins", () => {
  it("can remove any listing, mark trusted lenders and see all loans without emails", async () => {
    await w.request();
    const { page: users } = await w.ada.query(api.users.listForAdmin, firstPage);
    const oliveId = users.find((u) => u.name === "Olive")!.id;
    await w.ada.mutation(api.users.setTrustedLender, { userId: oliveId, trusted: true });
    expect((await w.ben.query(api.tools.list, firstPage)).page[0].ownerTrusted).toBe(true);

    const { page: loans } = await w.ada.query(api.loans.listForAdmin, firstPage);
    expect(loans).toHaveLength(1);
    expect(JSON.stringify(loans)).not.toContain("@");

    await w.ada.mutation(api.tools.removeAsAdmin, { toolId: w.toolId });
    expect(await w.t.query(api.tools.listPublic, {})).toEqual([]);
    expect((await w.ben.query(api.loans.myRequests, {}))[0].status).toBe("declined");
  });

  it("still can't answer requests for someone else's tool", async () => {
    const loanId = await w.request();
    await expectCode(w.ada.mutation(api.loans.approve, { loanId }), "NOT_FOUND");
  });
});
