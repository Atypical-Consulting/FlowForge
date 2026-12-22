import { bladeTypeForFile } from "../fileDispatch";

describe("bladeTypeForFile", () => {
  it("opens source files from the repository browser in the code viewer", () => {
    expect(bladeTypeForFile("src/main.rs", "browse")).toBe("viewer-code");
    expect(bladeTypeForFile("src/main.rs")).toBe("diff");
  });

  it("does not mistake an extensionless file name for an extension", () => {
    expect(bladeTypeForFile("png", "browse")).toBe("viewer-code");
    expect(bladeTypeForFile("md")).toBe("diff");
    expect(bladeTypeForFile("assets/logo.PNG", "browse")).toBe("viewer-image");
  });
});
