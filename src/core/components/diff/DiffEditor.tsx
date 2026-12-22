import {
  type DiffEditorProps,
  type DiffOnMount,
  DiffEditor as MonacoDiffEditor,
} from "@monaco-editor/react";
import { useEffect, useMemo, useRef } from "react";

/**
 * `@monaco-editor/react`'s DiffEditor, minus the error it raises on unmount.
 *
 * The library disposes the text models before the editor that still shows
 * them, which Monaco reports as an uncaught "TextModel got disposed before
 * DiffEditorWidget model got reset". React runs a parent's cleanup before its
 * children's, so detaching the models here comes first.
 */
export function DiffEditor({ onMount, options, ...props }: DiffEditorProps) {
  const editorRef = useRef<Parameters<DiffOnMount>[0] | null>(null);

  useEffect(
    () => () => {
      const models = editorRef.current?.getModel();
      editorRef.current?.setModel(null);
      models?.original.dispose();
      models?.modified.dispose();
      editorRef.current = null;
    },
    [],
  );

  // Monaco hides whitespace-only changes by default; git commits them.
  const allOptions = useMemo(
    () => ({ ignoreTrimWhitespace: false, ...options }),
    [options],
  );

  return (
    <MonacoDiffEditor
      {...props}
      options={allOptions}
      onMount={(editor, monaco) => {
        editorRef.current = editor;
        onMount?.(editor, monaco);
      }}
    />
  );
}
