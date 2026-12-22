import { QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "motion/react";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";
import { AppErrorBoundary } from "./core/components/AppErrorBoundary";
import { queryClient } from "./core/lib/queryClient";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="user">
        <AppErrorBoundary>
          <App />
        </AppErrorBoundary>
      </MotionConfig>
    </QueryClientProvider>
  </React.StrictMode>,
);
