import { HistoryTable } from "@/extensions/topology/components/HistoryTable";

/** The history without its graph, which is what the extension adds. */
export function CommitListFallbackBlade() {
  return <HistoryTable showGraph={false} />;
}
