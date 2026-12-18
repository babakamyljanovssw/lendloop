import type { Category } from "@/lib/labels";

const SHAPES: Record<Category, string> = {
  power_tools:
    "M8 18h30a4 4 0 0 1 4 4v1h6v-2h8v6h-8v-2h-6v1a4 4 0 0 1-4 4H30l4 16h4v8H18v-8h4l-4-16H8a4 4 0 0 1-4-4v-4a4 4 0 0 1 4-4Z",
  hand_tools: "M12 10h28c7 0 11 4 12 10h-8c-2-2-4-2-6-2h-2v36a4 4 0 0 1-8 0V18H12Z",
  garden: "M28 4h8v18h-8ZM24 22h16l6 4v14c0 9-8 15-14 20-6-5-14-11-14-20V26Z",
  kitchen: "M4 26h42v-2h14v6H46v8a12 12 0 0 1-12 12H16A12 12 0 0 1 4 38Z",
  camping: "M30 8h4l26 46H40L32 36 24 54H4Z",
  other: "M22 16v-4a6 6 0 0 1 6-6h8a6 6 0 0 1 6 6v4h14a4 4 0 0 1 4 4v30a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V20a4 4 0 0 1 4-4Zm5 0h10v-4H27Z",
};

/** Solid when the tool is home. When it's out, only its outline is left on the board. */
export function ToolShape({ category, out = false }: { category: Category; out?: boolean }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden className="size-16">
      <path
        d={SHAPES[category]}
        fillRule="evenodd"
        strokeLinejoin="round"
        className={out ? "fill-none stroke-white/60" : "fill-white stroke-white"}
        strokeWidth={out ? 1.5 : 1}
        strokeDasharray={out ? "4 3" : undefined}
      />
    </svg>
  );
}
