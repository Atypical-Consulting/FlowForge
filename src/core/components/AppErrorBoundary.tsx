import { AlertTriangle, RotateCcw } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "./ui/button";

interface State {
  error: Error | null;
}

/**
 * Last resort for an error outside every blade (header, sidebar, welcome
 * page): without it React unmounts everything and leaves an empty window.
 */
export class AppErrorBoundary extends Component<
  { children: ReactNode },
  State
> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[AppError]", error, info);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div
        role="alert"
        className="flex flex-col items-center justify-center h-screen gap-4 p-6 bg-ctp-base text-center"
      >
        <AlertTriangle className="w-10 h-10 text-ctp-peach" />
        <div>
          <p className="text-sm font-medium text-ctp-text">
            FlowForge ran into a problem
          </p>
          <p className="text-xs text-ctp-subtext0 mt-1 max-w-sm">
            {error.message || "An unexpected error occurred"}
          </p>
        </div>
        {/* The backend keeps the repository open across a reload. */}
        <Button size="sm" onClick={() => window.location.reload()}>
          <RotateCcw className="w-4 h-4 mr-1" />
          Reload
        </Button>
      </div>
    );
  }
}
