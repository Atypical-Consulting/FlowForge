import { QueryClient } from "@tanstack/react-query";

/**
 * Shared QueryClient instance.
 * Exported so non-React code (command registrations, toolbar actions) can
 * invalidate queries after mutations without requiring React hooks.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    // Everything goes through the local backend. The default mode would pause
    // status, history and staging as soon as the machine is offline.
    mutations: { networkMode: "always" },
    queries: {
      networkMode: "always",
      staleTime: 1000 * 60, // 1 minute
      retry: 1,
    },
  },
});

/**
 * Mutations of the index, commits included, run in the order they were asked
 * for. The backend's lock serves waiting commands in any order: "stage" then
 * "commit" could commit without the file.
 */
export const INDEX_SCOPE = { id: "index" };
