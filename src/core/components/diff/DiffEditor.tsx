import {
  type DiffEditorProps,
  type DiffOnMount,
  DiffEditor as MonacoDiffEditor,
} from "@monaco-editor/react";
import { useEffect, useMemo, useRef } from "react";

/**
 * Bundled data or code on one line. Wrapped, Monaco draws all of a line at
 * once, however long: several megabytes froze the window.
 */
const HUGE_LINE = /[^\n]{100000}/;

/**
 * `@monaco-editor/react`'s DiffEditor, minus the error it raises on unmount.
 *
 * The library disposes the text models before the editor that still shows
 * them, which Monaco reports as an uncaught "TextModel got disposed before
 * DiffEditorWidget model got reset". React runs a parent's cleanup before its
 * children's, so detaching the models here comes first.
 *
 * `keepCurrent*Model` stops the library from disposing them at all: it calls
 * `onMount` one render after creating the editor, and an unmount in between
 * leaves nothing here to detach.
 */
export function DiffEditor({ onMount, options, ...props }: DiffEditorProps) {
  const editorRef = useRef<Parameters<DiffOnMount>[0] | null>(null);

  useEffect(
    () => () => {
      const models = editorRef.current?.getModel();
      editorRef.current?.setModel(null);
      editorRef.current = null;
      // Monaco never cancels a diff that is still being computed, and reports
      // "no diff result available" if its models are gone by then. It gives up
      // after 5 s (`maxComputationTime`), so the models can go after that.
      setTimeout(() => {
        models?.original.dispose();
        models?.modified.dispose();
      }, 10_000);
    },
    [],
  );

  // Monaco hides whitespace-only changes by default; git commits them.
  const { original, modified } = props;
  const isWrappable = useMemo(
    () => !HUGE_LINE.test(original ?? "") && !HUGE_LINE.test(modified ?? ""),
    [original, modified],
  );
  const allOptions = useMemo(
    () => ({
      ignoreTrimWhitespace: false,
      ...options,
      ...(!isWrappable && { diffWordWrap: "off" as const }),
    }),
    [options, isWrappable],
  );

  return (
    <MonacoDiffEditor
      {...props}
      keepCurrentOriginalModel
      keepCurrentModifiedModel
      options={allOptions}
      onMount={(editor, monaco) => {
        editorRef.current = editor;
        onMount?.(editor, monaco);
      }}
    />
  );
}
