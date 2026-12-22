import { onlineManager } from "@tanstack/react-query";
import { queryClient } from "./queryClient";

afterEach(() => onlineManager.setOnline(true));

it("runs local git queries and mutations without a network connection", async () => {
  onlineManager.setOnline(false);
  const query = vi.fn().mockResolvedValue("status");
  const mutation = vi.fn().mockResolvedValue("staged");

  void queryClient.fetchQuery({ queryKey: ["offline"], queryFn: query });
  void queryClient
    .getMutationCache()
    .build(queryClient, { mutationFn: mutation })
    .execute(undefined);
  await Promise.resolve();

  expect(query).toHaveBeenCalledOnce();
  expect(mutation).toHaveBeenCalledOnce();
});
