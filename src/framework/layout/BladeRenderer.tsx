import { Puzzle } from "lucide-react";
import { Suspense } from "react";
import { BladeErrorBoundary } from "./BladeErrorBoundary";
import { BladeLoadingFallback } from "./BladeLoadingFallback";
import { BladePanel } from "./BladePanel";
import { openBlade } from "./bladeOpener";
import { useBladeRegistry } from "./bladeRegistry";
import { EMPTY_BLADE_TYPE } from "./navigation/actions";
import type { TypedBlade } from "./navigation/types";

interface BladeRendererProps {
  blade: TypedBlade;
  goBack: () => void;
  /** Whether focus mode is currently active (passed through to BladePanel). */
  isFocusMode?: boolean;
  /** Callback to toggle focus mode (passed through to BladePanel). */
  onToggleFocusMode?: () => void;
}

export function BladeRenderer({
  blade,
  goBack,
  isFocusMode,
  onToggleFocusMode,
}: BladeRendererProps) {
  const reg = useBladeRegistry((s) => s.items.get(blade.type));
  if ((blade.type as string) === EMPTY_BLADE_TYPE)
    // Placeholder root: no workflow registered yet. The navigation actor
    // replaces it as soon as a workflow is registered, so this should only be
    // visible transiently — never render it as a blank panel.
    return (
      <div className="flex-1 h-full flex flex-col items-center justify-center gap-4 p-8">
        <Puzzle className="w-10 h-10 text-ctp-overlay0 opacity-50" />
        <p className="text-sm text-ctp-subtext0 text-center">
          No workflow is available yet. Waiting for a workflow to be registered…
        </p>
      </div>
    );
  if (!reg)
    return (
      <div className="flex-1 h-full flex flex-col items-center justify-center gap-4 p-8">
        <Puzzle className="w-10 h-10 text-ctp-overlay0 opacity-50" />
        <p className="text-sm text-ctp-subtext0 text-center">
          This content requires an extension that is currently disabled.
        </p>
        {blade.id !== "root" && (
          <button
            type="button"
            onClick={goBack}
            className="text-xs text-ctp-blue hover:underline cursor-pointer"
          >
            Go back
          </button>
        )}
        <button
          type="button"
          onClick={() => openBlade("extension-manager", {})}
          className="text-xs text-ctp-blue hover:underline cursor-pointer"
        >
          Open Extension Manager
        </button>
      </div>
    );

  const Component = reg.component;
  const title =
    typeof reg.defaultTitle === "function"
      ? reg.defaultTitle(blade.props as any)
      : blade.title || reg.defaultTitle;

  let content = <Component {...(blade.props as any)} />;

  if (reg.lazy) {
    content = (
      <Suspense fallback={<BladeLoadingFallback />}>{content}</Suspense>
    );
  }

  content = (
    <BladeErrorBoundary
      // Every root blade has the same id: without the type, the error of one
      // workflow would stay on screen in the next.
      key={`${blade.id}:${blade.type}`}
      bladeTitle={title}
      onBack={blade.id === "root" ? undefined : goBack}
    >
      {content}
    </BladeErrorBoundary>
  );

  if (reg.wrapInPanel !== false) {
    content = (
      <BladePanel
        title={title}
        icon={reg.icon}
        titleContent={reg.renderTitleContent?.(blade.props as any)}
        trailing={reg.renderTrailing?.(blade.props as any, { goBack })}
        showBack={reg.showBack !== false}
        onBack={goBack}
        isFocusMode={isFocusMode}
        onToggleFocusMode={onToggleFocusMode}
      >
        {content}
      </BladePanel>
    );
  }

  return content;
}
