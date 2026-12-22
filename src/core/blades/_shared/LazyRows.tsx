import { type ReactNode, useEffect, useRef, useState } from "react";

/** Rows are mounted by this many. */
export const ROWS_PER_CHUNK = 50;
const hasObserver = typeof IntersectionObserver !== "undefined";

interface LazyRowsProps {
  /** Height of these rows, held until they are mounted. */
  height: number;
  /** Mount them even out of sight, e.g. to focus or select one. */
  isNeeded?: boolean;
  children: () => ReactNode;
}

/** Holds the place of rows out of sight: mounting thousands freezes the app. */
export function LazyRows({
  height,
  isNeeded = false,
  children,
}: LazyRowsProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [isMounted, setIsMounted] = useState(!hasObserver);
  if (isNeeded && !isMounted) setIsMounted(true);

  useEffect(() => {
    if (isMounted || !ref.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setIsMounted(true);
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [isMounted]);

  if (isMounted) return children();
  return <div ref={ref} style={{ height }} />;
}

export function chunksOf<T>(items: T[]): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += ROWS_PER_CHUNK)
    chunks.push(items.slice(i, i + ROWS_PER_CHUNK));
  return chunks;
}
