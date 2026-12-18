import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction, type ActionCtx } from "./_generated/server";
import { verifyRequest } from "./lib/signing";

const MAX_BODY_BYTES = 10_000;

type Body = Record<string, unknown>;

function json(status: number, data: unknown) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

/** Every automation endpoint goes through here. Nothing runs before the signature check. */
function signed(handler: (ctx: ActionCtx, body: Body) => Promise<Response>) {
  return httpAction(async (ctx, request) => {
    const secret = process.env.N8N_TO_CONVEX_SECRET;
    if (!secret) return json(503, { error: "not configured" });

    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return json(413, { error: "too large" });
    const valid = await verifyRequest(secret, {
      method: request.method,
      path: new URL(request.url).pathname,
      body: text,
      headers: request.headers,
    });
    if (!valid) return json(401, { error: "bad signature" });

    let body: unknown = {};
    if (request.method === "POST") {
      try {
        body = JSON.parse(text);
      } catch {
        return json(400, { error: "invalid JSON" });
      }
      if (typeof body !== "object" || body === null || Array.isArray(body)) {
        return json(400, { error: "expected an object" });
      }
    }
    return await handler(ctx, body as Body);
  });
}

function text(value: unknown, max = 200): string | undefined {
  return typeof value === "string" && value.length > 0 ? value.slice(0, max) : undefined;
}

const http = httpRouter();

http.route({
  path: "/automation/overdue",
  method: "GET",
  handler: signed(async (ctx) =>
    json(200, { loans: await ctx.runQuery(internal.automation.overdueLoans, {}) }),
  ),
});

http.route({
  path: "/automation/claim",
  method: "POST",
  handler: signed(async (ctx, body) => {
    const executionId = text(body.executionId);
    const notificationId = text(body.notificationId);
    const loanId = text(body.loanId);
    if (!executionId || (!notificationId && !loanId)) return json(400, { error: "missing fields" });
    return json(
      200,
      await ctx.runMutation(internal.automation.claim, { executionId, notificationId, loanId }),
    );
  }),
});

http.route({
  path: "/automation/result",
  method: "POST",
  handler: signed(async (ctx, body) => {
    const notificationId = text(body.notificationId);
    const executionId = text(body.executionId);
    const { outcome } = body;
    if (!notificationId || !executionId || (outcome !== "sent" && outcome !== "failed")) {
      return json(400, { error: "missing fields" });
    }
    const result = await ctx.runMutation(internal.automation.recordResult, {
      notificationId,
      executionId,
      outcome,
      error: text(body.error),
    });
    return json(result === "not_claimed" ? 409 : 200, { result });
  }),
});

http.route({
  path: "/automation/incident",
  method: "POST",
  handler: signed(async (ctx, body) => {
    const executionId = text(body.executionId);
    if (!executionId) return json(400, { error: "missing fields" });
    const result = await ctx.runMutation(internal.automation.recordIncident, {
      executionId,
      workflow: text(body.workflow) ?? "Unknown workflow",
      node: text(body.node) ?? "Unknown node",
      message: text(body.message, 300) ?? "No message",
    });
    return json(200, { result });
  }),
});

export default http;
