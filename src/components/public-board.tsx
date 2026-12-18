"use client";

import { usePreloadedQuery, type Preloaded } from "convex/react";
import type { api } from "../../convex/_generated/api";
import { CATEGORIES } from "@/lib/labels";
import { ToolShape } from "./tool-shape";

export function PublicBoard({ preloaded }: { preloaded: Preloaded<typeof api.tools.listPublic> }) {
  const tools = usePreloadedQuery(preloaded);
  return (
    <section aria-labelledby="available" className="pegboard min-h-[50dvh] text-white">
      <div className="mx-auto max-w-6xl px-5 py-10">
        <h2 id="available" className="mb-8 font-display text-2xl font-semibold">
          {tools.length > 0 ? "On the board today" : "The board is empty today"}
        </h2>
        {tools.length === 0 && <p>Sign in and hang up the first tool.</p>}
        <ul className="grid grid-cols-2 gap-x-6 gap-y-10 sm:grid-cols-3 lg:grid-cols-5">
          {tools.map((tool, index) => (
            <li key={index}>
              <ToolShape category={tool.category} />
              <p className="mt-3 w-fit bg-board text-lg leading-tight font-semibold break-words">
                {tool.name}
              </p>
              <p className="w-fit bg-board text-white/85">{CATEGORIES[tool.category]}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
