/**
 * Blade input: diff source configuration.
 * Public type -- imported by bladeTypes.ts.
 */
export type DiffSource =
  | { mode: "staging"; filePath: string; staged: boolean }
  | { mode: "commit"; oid: string; filePath: string };

/** What the diff beside the list of changes offers for the whole file. */
export interface FilePaneControls {
  filePath: string;
  staged: boolean;
  /** Place of the file in the list, from 0 */
  index: number;
  total: number;
  onNavigate: (direction: "next" | "prev") => void;
  /** Absent for a conflicted file, which is resolved rather than staged */
  onToggleStage?: () => void;
  onResolveConflict?: () => void;
  isExpanded: boolean;
  onToggleExpand: () => void;
}
