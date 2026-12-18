"use client";

import { useMutation, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { LoanList } from "@/components/loan-list";
import { Empty, Loading, PageTitle } from "@/components/ui";

export default function MyRequests() {
  const loans = useQuery(api.loans.myRequests);
  const cancel = useMutation(api.loans.cancel);
  return (
    <>
      <PageTitle title="My requests" />
      {loans === undefined ? (
        <Loading />
      ) : loans.length === 0 ? (
        <Empty>Nothing yet. Find something on the tool board and ask to borrow it.</Empty>
      ) : (
        <LoanList
          loans={loans}
          people={(loan) => `From ${loan.ownerName}`}
          actions={(loan) => {
            const open =
              loan.status === "requested" ||
              (loan.status === "approved" && !loan.started);
            return open ? [{ label: "Cancel request", run: () => cancel({ loanId: loan.id }) }] : [];
          }}
        />
      )}
    </>
  );
}
