import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./theme.css";

// Retry policy mirrors the SDK's spaceQueryClient: only retry failures that
// could not have committed a write (a failed fetch, or a 5xx from the API),
// at most 3 times, with exponential backoff plus full jitter. A refused
// action (4xx, or an error string from the server) never retries.
function shouldRetry(failureCount: number, error: unknown): boolean {
  return (
    error instanceof Error &&
    (error as Error & { retrySafe?: boolean }).retrySafe === true &&
    failureCount < 3
  );
}

function retryDelay(failureCount: number): number {
  const ceiling = Math.min(30_000, 1_000 * 2 ** failureCount);
  return Math.random() * ceiling;
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: shouldRetry,
      retryDelay,
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    },
  },
});

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("missing root element");
}

createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <div className="hatch-space-root" data-hatch-space-root>
        <App />
      </div>
    </QueryClientProvider>
  </StrictMode>,
);
