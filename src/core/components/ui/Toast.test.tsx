import { toast } from "@/framework/stores/toast";
import { act, render, screen } from "../../test-utils/render";
import { ToastContainer } from "./ToastContainer";

describe("ToastContainer", () => {
  it("announces notifications to screen readers", () => {
    render(<ToastContainer />);
    // The region must be there first: only changes inside it are read out
    const region = screen.getByRole("status");
    act(() => {
      toast.error("Push failed");
    });
    expect(region).toHaveTextContent("Push failed");
  });
});
