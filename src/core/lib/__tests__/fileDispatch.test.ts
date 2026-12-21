import { bladeTypeForFile } from "../fileDispatch";

describe("bladeTypeForFile", () => {
  it("opens source files from the repository browser in the code viewer", () => {
    expect(bladeTypeForFile("src/main.rs", "browse")).toBe("viewer-code");
    expect(bladeTypeForFile("src/main.rs")).toBe("diff");
  });
});
