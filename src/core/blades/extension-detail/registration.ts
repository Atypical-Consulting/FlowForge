import { Puzzle } from "lucide-react";
import { lazy } from "react";
import { registerBlade } from "@/framework/layout/bladeRegistry";

const ExtensionDetailBlade = lazy(() =>
  import("./ExtensionDetailBlade").then((m) => ({
    default: m.ExtensionDetailBlade,
  })),
);

registerBlade<{ extensionId: string }>({
  type: "extension-detail",
  icon: Puzzle,
  defaultTitle: "Extension",
  component: ExtensionDetailBlade,
  lazy: true,
});
