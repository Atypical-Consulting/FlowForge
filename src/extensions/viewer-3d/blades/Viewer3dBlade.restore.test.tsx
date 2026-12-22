import { act, fireEvent } from "@testing-library/react";
import { render, waitFor } from "../../../core/test-utils/render";

const created = vi.hoisted(() => vi.fn());

vi.mock("../../../bindings", () => ({
  commands: {
    readRepoFile: vi.fn(async () => ({
      status: "ok",
      data: { content: "{}", isBinary: false, size: 2 },
    })),
  },
}));
vi.mock("three", async (original) => ({
  ...(await original<typeof import("three")>()),
  WebGLRenderer: class {
    constructor({ canvas }: { canvas: HTMLCanvasElement }) {
      created(canvas);
    }
    setPixelRatio() {}
    setSize() {}
    render() {}
    dispose() {}
  },
}));
vi.mock("three/examples/jsm/loaders/GLTFLoader.js", () => ({
  GLTFLoader: class {
    register() {}
    parse() {}
  },
}));
vi.mock("three/examples/jsm/controls/OrbitControls.js", () => ({
  OrbitControls: class {
    update() {}
    dispose() {}
  },
}));

import { Viewer3dBlade } from "./Viewer3dBlade";

// Under `act`, React sees the start and the end of the second load at once, as
// it may on a busy machine.
it("builds the scene again on the new canvas after the context was lost", async () => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    {} as never,
  );
  const { container } = render(<Viewer3dBlade filePath="cube.gltf" />);
  await waitFor(() => expect(created).toHaveBeenCalledTimes(1));
  const lost = container.querySelector("canvas") as HTMLCanvasElement;

  fireEvent(lost, new Event("webglcontextlost"));
  expect(container.querySelector("canvas")).toBeNull();
  await act(async () => {
    lost.dispatchEvent(new Event("webglcontextrestored"));
    await new Promise((done) => setTimeout(done, 20));
  });

  const shown = container.querySelector("canvas");
  expect(shown).not.toBeNull();
  expect(created.mock.lastCall?.[0] === shown).toBe(true);
});
