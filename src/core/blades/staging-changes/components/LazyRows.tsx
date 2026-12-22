import type { ReactNode } from "react";
import type { FileChange } from "../../../../bindings";
import { useUIStore } from "../../../stores/domain/ui-state";
import { LazyRows as Rows } from "../../_shared/LazyRows";

export { chunksOf } from "../../_shared/LazyRows";

interface LazyRowsProps {
  /** The files these rows show: they give the height to hold in the meantime. */
  files: FileChange[];
  rowHeight: number;
  /** Mounted once in view, or once it holds the selected file. */
  children: () => ReactNode;
}

export function LazyRows({ files, rowHeight, children }: LazyRowsProps) {
  const isSelected = useUIStore(({ stagingSelectedFile }) =>
    files.some((f) => f.path === stagingSelectedFile?.path),
  );
  return (
    <Rows height={files.length * rowHeight} isNeeded={isSelected}>
      {children}
    </Rows>
  );
}
