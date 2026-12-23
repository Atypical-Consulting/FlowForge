import { FileText } from "lucide-react";
import { useEffect, useRef } from "react";
import { BladeContentEmpty } from "../../../core/blades/_shared/BladeContentEmpty";
import { BladeContentError } from "../../../core/blades/_shared/BladeContentError";
import { BladeContentLoading } from "../../../core/blades/_shared/BladeContentLoading";
import { MarkdownRenderer } from "../../../core/components/markdown/MarkdownRenderer";
import { scrollToHeading } from "../../../core/components/markdown/scrollToHeading";
import { useRepoFile } from "../../../core/hooks/useRepoFile";

interface ViewerMarkdownBladeProps {
  filePath: string;
  /** Heading to show first, from a link such as `guide.md#setup`. */
  anchor?: string;
}

export function ViewerMarkdownBlade({
  filePath,
  anchor,
}: ViewerMarkdownBladeProps) {
  const { data, isLoading, error, refetch } = useRepoFile(filePath);
  const containerRef = useRef<HTMLDivElement>(null);

  // Focus management: once the document is shown (including after replaceBlade
  // navigation), move focus to the content container for keyboard users.
  // biome-ignore lint/correctness/useExhaustiveDependencies: isLoading is the trigger, the container only exists after it
  useEffect(() => {
    containerRef.current?.focus();
    if (anchor) scrollToHeading(containerRef.current, anchor);
  }, [isLoading, filePath, anchor]);

  if (isLoading) {
    return <BladeContentLoading />;
  }

  if (error) {
    return (
      <BladeContentError
        message="Failed to load markdown"
        detail={error.message}
        onRetry={() => refetch()}
      />
    );
  }

  if (!data || data.isBinary) {
    return (
      <BladeContentEmpty
        icon={FileText}
        message="File not found at HEAD"
        detail={filePath}
      />
    );
  }

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      className="flex-1 overflow-y-auto h-full bg-ctp-base outline-none"
    >
      <div className="p-6 max-w-3xl mx-auto">
        <MarkdownRenderer content={data.content} currentFilePath={filePath} />
      </div>
    </div>
  );
}
