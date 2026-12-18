"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../../convex/_generated/api";
import { ToolShape } from "@/components/tool-shape";
import { Button, Dialog, Empty, ErrorText, Field, inputClass, Loading, PageTitle } from "@/components/ui";
import { CATEGORIES, CONDITIONS, type Category, type Condition } from "@/lib/labels";
import { useAction } from "@/lib/use-action";

type Tool = FunctionReturnType<typeof api.tools.mine>[number];

export default function Listings() {
  const tools = useQuery(api.tools.mine);
  const [editing, setEditing] = useState<Tool | "new" | null>(null);
  const [removing, setRemoving] = useState<Tool | null>(null);

  return (
    <>
      <PageTitle title="My listings">
        <Button look="primary" onClick={() => setEditing("new")}>
          List a tool
        </Button>
      </PageTitle>
      {tools === undefined ? (
        <Loading />
      ) : tools.length === 0 ? (
        <Empty>You haven’t listed anything yet. What’s in your shed that a neighbour could use?</Empty>
      ) : (
        <ul className="divide-y divide-line border-y border-line">
          {tools.map((tool) => (
            <li key={tool.id} className="flex flex-wrap items-center gap-4 py-4">
              <div className="pegboard grid size-20 shrink-0 place-items-center rounded">
                <ToolShape category={tool.category} out={!tool.available} />
              </div>
              <div className="min-w-40 flex-1">
                <h2 className="text-lg font-semibold break-words">{tool.name}</h2>
                <p className="text-steel">
                  {CATEGORIES[tool.category]}. {CONDITIONS[tool.condition]}.
                </p>
                <p className="font-medium">{tool.available ? "Available" : "On loan"}</p>
              </div>
              <div className="flex items-center gap-4">
                <Button aria-label={`Edit ${tool.name}`} onClick={() => setEditing(tool)}>
                  Edit
                </Button>
                <Button
                  look="danger"
                  aria-label={`Remove ${tool.name}`}
                  onClick={() => setRemoving(tool)}
                >
                  Remove
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && <ToolForm tool={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {removing && <RemoveDialog tool={removing} onClose={() => setRemoving(null)} />}
    </>
  );
}

function ToolForm({ tool, onClose }: { tool: Tool | null; onClose: () => void }) {
  const create = useMutation(api.tools.create);
  const update = useMutation(api.tools.update);
  const { run, busy, error } = useAction();

  async function save(form: FormData) {
    const fields = {
      name: String(form.get("name")),
      category: form.get("category") as Category,
      condition: form.get("condition") as Condition,
      description: String(form.get("description")),
    };
    const ok = await run(() => (tool ? update({ toolId: tool.id, ...fields }) : create(fields)));
    if (ok) onClose();
  }

  return (
    <Dialog title={tool ? `Edit ${tool.name}` : "List a tool"} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save(new FormData(event.currentTarget));
        }}
      >
        <Field label="Name">
          <input name="name" required minLength={2} maxLength={60} defaultValue={tool?.name} className={inputClass} />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Category">
            <select name="category" defaultValue={tool?.category ?? "power_tools"} className={inputClass}>
              {Object.entries(CATEGORIES).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Condition">
            <select name="condition" defaultValue={tool?.condition ?? "good"} className={inputClass}>
              {Object.entries(CONDITIONS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Short description" hint="Signed-in neighbours can read this. Leave out your address.">
          <textarea name="description" rows={3} maxLength={300} defaultValue={tool?.description} className={inputClass} />
        </Field>
        <ErrorText>{error}</ErrorText>
        <div className="flex gap-3">
          <Button look="primary" type="submit" disabled={busy}>
            {tool ? "Save changes" : "List tool"}
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}

function RemoveDialog({ tool, onClose }: { tool: Tool; onClose: () => void }) {
  const remove = useMutation(api.tools.remove);
  const { run, busy, error } = useAction();
  return (
    <Dialog title={`Remove ${tool.name}?`} onClose={onClose}>
      <p className="mb-4">It comes off the board, and any open requests for it are declined.</p>
      <ErrorText>{error}</ErrorText>
      <div className="mt-2 flex gap-3">
        <Button
          look="primary"
          disabled={busy}
          onClick={async () => {
            if (await run(() => remove({ toolId: tool.id }))) onClose();
          }}
        >
          Remove tool
        </Button>
        <Button onClick={onClose}>Keep it</Button>
      </div>
    </Dialog>
  );
}
