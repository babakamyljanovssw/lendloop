"use client";

import { useState } from "react";
import { useMutation, usePaginatedQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../convex/_generated/api";
import { ToolShape } from "@/components/tool-shape";
import { Button, Dialog, Empty, ErrorText, Field, inputClass, Loading, LoadMore, PAGE_SIZE, PageTitle } from "@/components/ui";
import { CATEGORIES, CONDITIONS, formatRange, todayUtc, type Category } from "@/lib/labels";
import { useAction } from "@/lib/use-action";

type Tool = FunctionReturnType<typeof api.tools.list>["page"][number];

export default function ToolBoard() {
  const [category, setCategory] = useState<Category | undefined>();
  const [asking, setAsking] = useState<Tool | null>(null);
  const list = usePaginatedQuery(api.tools.list, category ? { category } : {}, {
    initialNumItems: PAGE_SIZE,
  });
  const tools = list.results;

  return (
    <>
      <PageTitle title="Tool board" />
      <div role="group" aria-label="Filter by category" className="mb-6 flex flex-wrap gap-2">
        {[undefined, ...(Object.keys(CATEGORIES) as Category[])].map((option) => (
          <button
            key={option ?? "all"}
            type="button"
            aria-pressed={category === option}
            onClick={() => setCategory(option)}
            className="min-h-10 cursor-pointer rounded border border-line px-3 font-medium hover:border-ink aria-pressed:border-board aria-pressed:bg-board aria-pressed:text-white"
          >
            {option ? CATEGORIES[option] : "All"}
          </button>
        ))}
      </div>
      {list.status === "LoadingFirstPage" ? (
        <Loading />
      ) : tools.length === 0 ? (
        <Empty>
          {category
            ? "Nothing in this category yet. Try another one, or list a tool of your own."
            : "No tools yet. Add the first one under My listings."}
        </Empty>
      ) : (
        <ul className="grid gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
          {tools.map((tool) => (
            <li key={tool.id} className="flex gap-4">
              <div className="pegboard grid size-28 shrink-0 place-items-center rounded">
                <ToolShape category={tool.category} out={!tool.available} />
              </div>
              <div className="min-w-0">
                <h2 className="text-lg leading-tight font-semibold break-words">{tool.name}</h2>
                <p className="text-steel">
                  {tool.isMine ? "Yours" : tool.ownerName}
                  {tool.ownerTrusted && (
                    <span className="ml-2 rounded bg-signal px-1.5 py-0.5 text-sm font-semibold text-ink">
                      Trusted lender
                    </span>
                  )}
                </p>
                <p className={tool.available ? "font-medium" : "font-medium text-steel"}>
                  {tool.available ? "Available" : "On loan"}
                </p>
                <p className="mt-1 text-sm break-words text-steel">
                  {CATEGORIES[tool.category]}. {CONDITIONS[tool.condition]}. {tool.description}
                </p>
                {!tool.isMine && (
                  <Button
                    className="mt-2"
                    aria-label={`Ask to borrow ${tool.name}`}
                    onClick={() => setAsking(tool)}
                  >
                    Ask to borrow
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <LoadMore list={list} what="tools" />
      {asking && <AskDialog tool={asking} onClose={() => setAsking(null)} />}
    </>
  );
}

function AskDialog({ tool, onClose }: { tool: Tool; onClose: () => void }) {
  const request = useMutation(api.loans.request);
  const { run, busy, error } = useAction();
  const [startDate, setStartDate] = useState(todayUtc());
  const [endDate, setEndDate] = useState(todayUtc());
  const [sent, setSent] = useState(false);

  if (sent) {
    return (
      <Dialog title="Request sent" onClose={onClose}>
        <p className="mb-5">
          {tool.ownerName} will get an email. You’ll find the answer under My requests.
        </p>
        <Button look="primary" onClick={onClose}>
          Done
        </Button>
      </Dialog>
    );
  }
  return (
    <Dialog title={`Borrow ${tool.name}`} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault();
          if (await run(() => request({ toolId: tool.id, startDate, endDate }))) setSent(true);
        }}
      >
        <div className="grid grid-cols-2 gap-4">
          <Field label="From">
            <input
              type="date"
              required
              min={todayUtc()}
              value={startDate}
              onChange={(event) => {
                setStartDate(event.target.value);
                if (event.target.value > endDate) setEndDate(event.target.value);
              }}
              className={inputClass}
            />
          </Field>
          <Field label="Until">
            <input
              type="date"
              required
              min={startDate}
              value={endDate}
              onChange={(event) => setEndDate(event.target.value)}
              className={inputClass}
            />
          </Field>
        </div>
        {tool.booked.length > 0 && (
          <p className="text-steel">
            Already booked: {tool.booked.map((b) => formatRange(b.startDate, b.endDate)).join(", ")}
          </p>
        )}
        <ErrorText>{error}</ErrorText>
        <div className="flex gap-3">
          <Button look="primary" type="submit" disabled={busy}>
            Send request
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}
