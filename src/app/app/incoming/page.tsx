"use client";

import { useMutation, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { LoanList } from "@/components/loan-list";
import { Empty, Loading, PageTitle } from "@/components/ui";

export default function Incoming() {
  const loans = useQuery(api.loans.incoming);
  const approve = useMutation(api.loans.approve);
  const decline = useMutation(api.loans.decline);
  const markReturned = useMutation(api.loans.markReturned);
  return (
    <>
      <PageTitle title="Incoming requests" />
      {loans === undefined ? (
        <Loading />
      ) : loans.length === 0 ? (
        <Empty>No one has asked yet. You’ll get an email when someone does.</Empty>
      ) : (
        <LoanList
          loans={loans}
          people={(loan) => `For ${loan.borrowerName}`}
          actions={(loan) => {
            const loanId = loan.id;
            if (loan.status === "requested") {
              return [
                { label: "Approve", primary: true, run: () => approve({ loanId }) },
                { label: "Decline", run: () => decline({ loanId }) },
              ];
            }
            if (loan.status !== "approved") return [];
            return loan.started
              ? [{ label: "Mark returned", primary: true, run: () => markReturned({ loanId }) }]
              : [{ label: "Withdraw approval", run: () => decline({ loanId }) }];
          }}
        />
      )}
    </>
  );
}
