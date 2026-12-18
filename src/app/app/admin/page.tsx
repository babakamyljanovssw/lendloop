"use client";

import { useState, type ReactNode } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { LoanList } from "@/components/loan-list";
import { Button, Dialog, Empty, ErrorText, Loading, LoadMore, PAGE_SIZE, PageTitle } from "@/components/ui";
import { CATEGORIES, timeAgo } from "@/lib/labels";
import { useAction } from "@/lib/use-action";

export default function Admin() {
  const me = useQuery(api.users.me);
  if (me === undefined) return <Loading />;
  // Only hides the page. Every function it calls checks the role again on the server.
  if (me?.role !== "admin") return <Empty>This page is for admins.</Empty>;
  return (
    <>
      <PageTitle title="Admin" />
      <div className="space-y-12">
        <Problems />
        <People />
        <AllListings />
        <AllLoans />
      </div>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 font-display text-2xl font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Problems() {
  const problems = useQuery(api.automation.problems);
  const retry = useMutation(api.automation.retry);
  const { run, busy, error } = useAction();
  if (!problems) return <Loading />;
  const { notifications, incidents } = problems;
  return (
    <Section title="Email problems">
      {notifications.length === 0 && incidents.length === 0 && (
        <p className="text-steel">None. Failed emails and failed n8n runs show up here.</p>
      )}
      <ErrorText>{error}</ErrorText>
      <ul className="divide-y divide-line">
        {notifications.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center justify-between gap-4 py-3">
            <p>
              <span className="font-semibold text-late">
                {item.kind === "overdue" ? "Overdue reminder" : `Email about a ${item.kind} loan`} not confirmed.
              </span>{" "}
              {item.error} <span className="text-steel">{timeAgo(item.at)}</span>
            </p>
            <Button
              disabled={busy}
              aria-label={`Send the ${item.kind} email again`}
              onClick={() => void run(() => retry({ notificationId: item.id }))}
            >
              Send again
            </Button>
          </li>
        ))}
        {incidents.map((item) => (
          <li key={item.id} className="py-3">
            <span className="font-semibold">{item.workflow}</span> stopped at “{item.node}”.{" "}
            {item.message} <span className="text-steel">{timeAgo(item.at)}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function People() {
  const list = usePaginatedQuery(api.users.listForAdmin, {}, { initialNumItems: PAGE_SIZE });
  const users = list.results;
  const setTrusted = useMutation(api.users.setTrustedLender);
  const { run, busy, error } = useAction();
  if (list.status === "LoadingFirstPage") return <Loading />;
  return (
    <Section title="Neighbours">
      <ErrorText>{error}</ErrorText>
      <ul className="divide-y divide-line border-y border-line">
        {users.map((user) => (
          <li key={user.id} className="flex flex-wrap items-center justify-between gap-4 py-3">
            <p>
              <span className="font-semibold">{user.name}</span>{" "}
              <span className="text-steel">
                {user.role === "admin" ? "Admin, " : ""}
                {user.toolCount} {user.toolCount === 1 ? "tool" : "tools"}
              </span>
            </p>
            <label className="flex min-h-10 cursor-pointer items-center gap-2 font-medium">
              <input
                type="checkbox"
                className="size-5 accent-board"
                aria-label={`${user.name} is a trusted lender`}
                checked={user.trustedLender}
                disabled={busy}
                onChange={(event) => {
                  const trusted = event.target.checked;
                  void run(() => setTrusted({ userId: user.id, trusted }));
                }}
              />
              Trusted lender
            </label>
          </li>
        ))}
      </ul>
      <LoadMore list={list} what="neighbours" />
    </Section>
  );
}

function AllListings() {
  const list = usePaginatedQuery(api.tools.list, {}, { initialNumItems: PAGE_SIZE });
  const tools = list.results;
  const remove = useMutation(api.tools.removeAsAdmin);
  const { run, busy, error, clear } = useAction();
  const [removing, setRemoving] = useState<(typeof tools)[number] | null>(null);
  if (list.status === "LoadingFirstPage") return <Loading />;
  return (
    <Section title="All listings">
      {tools.length === 0 && <p className="text-steel">No tools are listed.</p>}
      <ul className="divide-y divide-line border-y border-line">
        {tools.map((tool) => (
          <li key={tool.id} className="flex flex-wrap items-center justify-between gap-4 py-3">
            <p>
              <span className="font-semibold">{tool.name}</span>{" "}
              <span className="text-steel">
                {CATEGORIES[tool.category]}, listed by {tool.ownerName}
              </span>
            </p>
            <Button
              look="danger"
              aria-label={`Remove ${tool.name}, listed by ${tool.ownerName}`}
              onClick={() => {
                clear();
                setRemoving(tool);
              }}
            >
              Remove
            </Button>
          </li>
        ))}
      </ul>
      <LoadMore list={list} what="listings" />
      {removing && (
        <Dialog title={`Remove ${removing.name}?`} onClose={() => setRemoving(null)}>
          <p className="mb-4">
            {removing.ownerName}’s listing comes off the board and open requests are declined. A loan
            that has already been approved carries on.
          </p>
          <ErrorText>{error}</ErrorText>
          <div className="mt-2 flex gap-3">
            <Button
              look="primary"
              disabled={busy}
              onClick={async () => {
                if (await run(() => remove({ toolId: removing.id }))) setRemoving(null);
              }}
            >
              Remove listing
            </Button>
            <Button onClick={() => setRemoving(null)}>Keep it</Button>
          </div>
        </Dialog>
      )}
    </Section>
  );
}

function AllLoans() {
  const list = usePaginatedQuery(api.loans.listForAdmin, {}, { initialNumItems: PAGE_SIZE });
  const loans = list.results;
  if (list.status === "LoadingFirstPage") return <Loading />;
  return (
    <Section title="All loans">
      {loans.length === 0 ? (
        <p className="text-steel">No loans yet.</p>
      ) : (
        <LoanList loans={loans} people={(loan) => `${loan.ownerName} to ${loan.borrowerName}`} />
      )}
      <LoadMore list={list} what="loans" />
    </Section>
  );
}
