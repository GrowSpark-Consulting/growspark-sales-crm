import { cn } from "cn";

/** The small "AI" label that sits on every AI button. */
export function AiBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-4 items-center rounded-sm bg-brand-accent-soft px-1 text-[10px] leading-none font-semibold tracking-wide text-brand-accent-soft-foreground",
        className,
      )}
    >
      AI
    </span>
  );
}
