import {
  Archive,
  Check,
  Cloud,
  GitBranch,
  LocateFixed,
  Tag,
} from "lucide-react";
import { memo, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/framework/lib/utils";
import { describeLabel, type RefLabel } from "../lib/refLabels";

const ICONS = {
  head: LocateFixed,
  branch: GitBranch,
  remote: Cloud,
  tag: Tag,
  stash: Archive,
};

function RefPill({ label, color }: { label: RefLabel; color: string }) {
  const { name, kind, remotes, isCurrent } = label;
  const Icon = isCurrent && kind === "branch" ? Check : ICONS[kind];
  const isTag = kind === "tag";
  return (
    <span
      data-ref={name}
      data-ref-kind={kind}
      title={describeLabel(label)}
      className={cn(
        "inline-flex h-5 min-w-0 max-w-48 items-center gap-1 border px-1.5 text-[11px] leading-none text-ctp-text",
        isTag ? "rounded-sm" : "rounded-full",
        kind === "remote" && "border-dashed",
        isCurrent && "font-semibold",
      )}
      style={{
        borderColor: isCurrent
          ? color
          : `color-mix(in srgb, ${color} 55%, transparent)`,
        backgroundColor: `color-mix(in srgb, ${color} ${isCurrent ? 18 : 12}%, transparent)`,
      }}
    >
      <Icon
        aria-hidden="true"
        className="size-3 shrink-0"
        strokeWidth={isCurrent ? 3 : 2}
        style={{ color }}
      />
      <span className="sr-only">{describeLabel(label)}</span>
      <span aria-hidden="true" className="truncate py-0.5">
        {name}
      </span>
      {remotes.length > 0 && (
        <Cloud
          aria-hidden="true"
          className="size-3 shrink-0"
          style={{ color }}
        />
      )}
    </span>
  );
}

interface RefLabelsProps {
  labels: readonly RefLabel[];
  /** Colour of the line the commit is on. */
  color: string;
  /** Pills that fit; the others are behind "+N". */
  max: number;
  /** Whether the keyboard can reach "+N". */
  isActive: boolean;
}

/** The branches and tags of a commit, in front of its subject. */
export const RefLabels = memo(function RefLabels({
  labels,
  color,
  max,
  isActive,
}: RefLabelsProps) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const hidden = labels.slice(max);
  const show = (e: { currentTarget: HTMLElement }) =>
    setAnchor(e.currentTarget.getBoundingClientRect());
  const hide = () => setAnchor(null);
  // Above the row when there is more room there.
  const isAbove = !!anchor && anchor.top > window.innerHeight / 2;

  return (
    <span className="flex min-w-0 max-w-[60%] shrink-0 items-center gap-1">
      {labels.slice(0, max).map((label) => (
        <RefPill key={`${label.kind}:${label.name}`} {...{ label, color }} />
      ))}
      {hidden.length > 0 && (
        <button
          type="button"
          tabIndex={isActive ? 0 : -1}
          aria-label={`${hidden.length} more: ${hidden.map(describeLabel).join("; ")}`}
          className="h-5 shrink-0 rounded-full bg-ctp-surface0 px-1.5 text-[11px] text-ctp-subtext1 outline-none hover:bg-ctp-surface1 focus-visible:ring-2 focus-visible:ring-ctp-blue"
          onMouseEnter={show}
          onMouseLeave={hide}
          onFocus={show}
          onBlur={hide}
          onKeyDown={(e) => {
            if (e.key !== "Escape" || !anchor) return;
            e.stopPropagation(); // or the blade would close
            hide();
          }}
        >
          +{hidden.length}
        </button>
      )}
      {anchor &&
        createPortal(
          <div
            role="tooltip"
            className="pointer-events-none fixed z-50 flex max-h-[45vh] max-w-xs flex-col items-start gap-1 overflow-hidden rounded-md border border-ctp-surface1 bg-ctp-mantle p-2 shadow-lg"
            style={{
              left: Math.min(anchor.left, window.innerWidth - 330),
              ...(isAbove
                ? { bottom: window.innerHeight - anchor.top + 4 }
                : { top: anchor.bottom + 4 }),
            }}
          >
            {labels.map((label) => (
              <RefPill
                key={`${label.kind}:${label.name}`}
                {...{ label, color }}
              />
            ))}
          </div>,
          document.body,
        )}
    </span>
  );
});
