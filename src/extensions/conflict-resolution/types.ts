export type ResolutionChoice = "ours" | "theirs" | "both" | "custom";
export type FileResolutionStatus =
  | "unresolved"
  | "partially-resolved"
  | "resolved";

export interface ConflictHunk {
  id: string;
  startLine: number;
  endLine: number;
  oursContent: string;
  theirsContent: string;
  /** The marked region in the file; absent when the hunk is the whole file. */
  markers?: string;
  resolution: ResolutionChoice | null;
}

export interface UndoEntry {
  hunkId: string;
  previousResolution: ResolutionChoice | null;
  previousResultContent: string;
}

export interface ConflictFile {
  path: string;
  /**
   * False until `openConflictFile` has fetched ours/theirs/base from the
   * backend. A placeholder from the file list has empty contents and no hunks.
   */
  loaded: boolean;
  /** Why this file cannot be resolved in the app, when that is the case. */
  blocked?: string;
  /** The side that deleted the file, in a modify/delete conflict. */
  deletedBy?: "ours" | "theirs";
  status: FileResolutionStatus;
  hunks: ConflictHunk[];
  oursFullContent: string;
  theirsFullContent: string;
  baseFullContent: string;
  /** The working tree file when it was opened: what the result starts from. */
  workingContent: string;
  resultContent: string;
  undoStack: UndoEntry[];
  oursName: string;
  theirsName: string;
}
