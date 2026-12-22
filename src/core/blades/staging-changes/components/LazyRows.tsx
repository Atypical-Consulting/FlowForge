import { type ReactNode, useEffect, useRef, useState } from "react";
import type { FileChange } from "../../../../bindings";
import { useUIStore } from "../../../stores/domain/ui-state";

/** Rows are mounted by this many. */
export const ROWS_PER_CHUNK = 50;
const hasObserver = typeof IntersectionObserver !== "undefined";

interface LazyRowsProps {
  /** The files these rows show: they give the height to hold in the meantime. */
  files: FileChange[];
  rowHeight: number;
  /** Mounted once in view, or once it holds the selected file. */
  children: () => ReactNode;
}

/** Holds the place of rows out of sight: mounting thousands freezes the app. */
export function LazyRows({ files, rowHeight, children }: LazyRowsProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [isMounted, setIsMounted] = useState(!hasObserver);
  const isSelected = useUIStore(
    ({ stagingSelectedFile }) =>
      !isMounted && files.some((f) => f.path === stagingSelectedFile?.path),
  );

  useEffect(() => {
    if (isMounted || !ref.current) return;
    if (isSelected) return setIsMounted(true);
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setIsMounted(true);
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [isMounted, isSelected]);

  if (isMounted) return children();
  return <div ref={ref} style={{ height: files.length * rowHeight }} />;
}

export function chunksOf<T>(items: T[]): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += ROWS_PER_CHUNK)
    chunks.push(items.slice(i, i + ROWS_PER_CHUNK));
  return chunks;
}
