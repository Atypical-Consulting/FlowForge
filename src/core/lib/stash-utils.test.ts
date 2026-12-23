import { parseStashMessage } from "./stash-utils";

it("keeps a user message that starts with a number", () => {
  expect(parseStashMessage("On main: 20260115 backup").description).toBe(
    "20260115 backup",
  );
  expect(parseStashMessage("WIP on main: abc1234 feat: x").description).toBe(
    "feat: x",
  );
});
