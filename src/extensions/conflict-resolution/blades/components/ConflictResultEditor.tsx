import Editor, { type OnMount } from "@monaco-editor/react";
import type { editor } from "monaco-editor";
import { useEffect, useMemo, useRef } from "react";
import { useMonacoTheme } from "../../../../core/hooks/useMonacoTheme";
import { MONACO_COMMON_OPTIONS } from "../../../../core/lib/monacoConfig";
import "../../../../core/lib/monacoTheme";
import { isMac } from "../../../../core/lib/platform";

/** Tab indents in here: the keyboard needs to know the way out. */
const TAB_HINT = `${isMac ? "Ctrl+Shift+M" : "Ctrl+M"}: Tab leaves the editor`;

interface ConflictResultEditorProps {
  content: string;
  language: string;
  onChange: (value: string) => void;
}

export function ConflictResultEditor({
  content,
  language,
  onChange,
}: ConflictResultEditorProps) {
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);

  useEffect(() => {
    return () => {
      editorRef.current?.dispose();
      editorRef.current = null;
    };
  }, []);

  const handleMount: OnMount = (editor) => {
    editorRef.current = editor;
  };

  const monacoTheme = useMonacoTheme();
  const options = useMemo(
    () => ({
      ...MONACO_COMMON_OPTIONS,
      readOnly: false,
      wordWrap: "on" as const,
      minimap: { enabled: true },
      ariaLabel: `Result. ${TAB_HINT}`,
    }),
    [],
  );

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <div className="flex gap-3 justify-between px-3 py-1.5 border-b border-ctp-surface0 text-xs font-mono text-ctp-green font-semibold">
        Result (Editable)
        <span className="truncate font-normal text-ctp-subtext0">
          {TAB_HINT}
        </span>
      </div>
      <div className="flex-1 min-h-0 overflow-hidden">
        <Editor
          value={content}
          language={language}
          theme={monacoTheme}
          options={options}
          onMount={handleMount}
          onChange={(value) => onChange(value ?? "")}
        />
      </div>
    </div>
  );
}
