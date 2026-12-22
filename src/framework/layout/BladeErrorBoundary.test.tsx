import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { queryClient } from "@/core/lib/queryClient";
import { BladeErrorBoundary } from "./BladeErrorBoundary";

it("Retry reads again the data that the blade crashed on", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const load = vi
    .fn()
    .mockResolvedValueOnce({})
    .mockResolvedValue({ names: ["fine"] });
  function Blade() {
    const { data } = useQuery({ queryKey: ["crash"], queryFn: load });
    return <p>{data?.names.join()}</p>;
  }
  render(
    <QueryClientProvider client={queryClient}>
      <BladeErrorBoundary bladeTitle="Issue">
        <Blade />
      </BladeErrorBoundary>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  expect(await screen.findByText("fine")).toBeInTheDocument();
});
