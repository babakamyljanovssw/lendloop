"use client";

import type { ReactNode } from "react";
import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import { formatRange, timeAgo, todayUtc } from "@/lib/labels";
import { useAction } from "@/lib/use-action";
import { Button, ErrorText } from "./ui";

export type Loan = FunctionReturnType<typeof api.loans.incoming>[number];
export type LoanAction = { label: string; primary?: boolean; run: () => Promise<unknown> };

function statusText(loan: Loan) {
  if (loan.overdue) return "Overdue";
  if (loan.status === "requested") return "Waiting for an answer";
  if (loan.status === "approved") {
    if (loan.started) return "On loan";
    return loan.startDate > todayUtc() ? "Approved" : "Approved, but the tool isn’t back yet";
  }
  return { declined: "Declined", cancelled: "Cancelled", returned: "Returned" }[loan.status];
}

const MESSAGE: Record<Loan["activity"][number]["kind"], string> = {
  requested: "Request email",
  approved: "Approval email",
  declined: "Decline email",
  cancelled: "Cancellation email",
  returned: "Return email",
  overdue: "Reminder",
};

const DELIVERY: Record<Loan["activity"][number]["status"], string> = {
  pending: "queued",
  sending: "being sent",
  sent: "sent",
  failed: "not confirmed",
  skipped: "no longer needed",
};

export function LoanList({
  loans,
  people,
  actions,
}: {
  loans: Loan[];
  people: (loan: Loan) => ReactNode;
  actions?: (loan: Loan) => LoanAction[];
}) {
  return (
    <ul className="divide-y divide-line border-y border-line">
      {loans.map((loan) => (
        <LoanRow key={loan.id} loan={loan} people={people(loan)} actions={actions?.(loan) ?? []} />
      ))}
    </ul>
  );
}

function LoanRow({ loan, people, actions }: { loan: Loan; people: ReactNode; actions: LoanAction[] }) {
  const { run, busy, error } = useAction();
  return (
    <li className="grid gap-x-8 gap-y-2 py-5 md:grid-cols-[1fr_14rem_auto]">
      <div className="min-w-0">
        <h2 className="text-lg font-semibold break-words">{loan.toolName}</h2>
        <p>{people}</p>
        <p className="text-steel">{formatRange(loan.startDate, loan.endDate)}</p>
        {loan.contact && (
          <p>
            Arrange the handover:{" "}
            <a href={`mailto:${loan.contact}`} className="font-medium break-all underline underline-offset-4">
              {loan.contact}
            </a>
          </p>
        )}
      </div>
      <div>
        <p className={`font-semibold ${loan.overdue ? "text-late" : ""}`}>{statusText(loan)}</p>
        <ul className="text-sm text-steel">
          {loan.activity.slice(0, 3).map((item, index) => (
            <li key={index} className={item.status === "failed" ? "text-late" : undefined}>
              {MESSAGE[item.kind]} {DELIVERY[item.status]}{" "}
              {item.status !== "skipped" && timeAgo(item.at)}
            </li>
          ))}
        </ul>
      </div>
      <div className="flex flex-wrap items-start gap-2 md:justify-end">
        {actions.map((action) => (
          <Button
            key={action.label}
            look={action.primary ? "primary" : "plain"}
            disabled={busy}
            aria-label={`${action.label}: ${loan.toolName}, ${formatRange(loan.startDate, loan.endDate)}`}
            onClick={() => void run(action.run)}
          >
            {action.label}
          </Button>
        ))}
        {error && <ErrorText>{error}</ErrorText>}
      </div>
    </li>
  );
}
