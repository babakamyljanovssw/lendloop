"use client";

import { useLayoutEffect, useRef, type ComponentProps, type ReactNode } from "react";

export const PAGE_SIZE = 30;

type PagedList = { status: string; loadMore: (count: number) => void };

const BUTTON = {
  primary: "bg-signal text-ink hover:bg-[#ffd35c]",
  plain: "border border-steel/50 text-ink hover:border-ink",
  danger: "text-late underline underline-offset-4 hover:no-underline px-1",
};

export function Button({
  look = "plain",
  className = "",
  ...props
}: ComponentProps<"button"> & { look?: keyof typeof BUTTON }) {
  return (
    <button
      type="button"
      {...props}
      className={`min-h-10 cursor-pointer rounded px-4 font-semibold disabled:cursor-default disabled:opacity-50 ${BUTTON[look]} ${className}`}
    />
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="min-h-6 font-medium text-late empty:min-h-0">
      {children}
    </p>
  );
}

export function PageTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
      <h1 className="font-display text-3xl font-bold">{title}</h1>
      {children}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="max-w-prose py-8 text-lg text-steel">{children}</p>;
}

export function Loading() {
  return (
    <p role="status" className="py-8 text-steel">
      Loading…
    </p>
  );
}

export function LoadMore({ list, what }: { list: PagedList; what: string }) {
  if (list.status !== "CanLoadMore" && list.status !== "LoadingMore") return null;
  return (
    <Button
      className="mt-6"
      disabled={list.status === "LoadingMore"}
      onClick={() => list.loadMore(PAGE_SIZE)}
    >
      Show more {what}
    </Button>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block font-semibold">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-sm text-steel">{hint}</span>}
    </label>
  );
}

export const inputClass = "block min-h-11 w-full rounded border border-steel/60 bg-white px-3 py-2";

/** The browser's own modal: it traps focus and closes with Escape. */
export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // A layout effect closes the dialog while it's still on the page, so the
  // browser can put focus back on the button that opened it.
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      aria-labelledby="dialog-title"
      className="m-auto w-[min(30rem,calc(100vw-2rem))] rounded-lg bg-white p-6 text-ink"
    >
      <h2 id="dialog-title" className="mb-4 font-display text-2xl font-bold">
        {title}
      </h2>
      {children}
    </dialog>
  );
}
