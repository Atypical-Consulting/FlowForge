import { History } from "lucide-react";
import { registerBlade } from "@/framework/layout/bladeRegistry";
import { CommitListFallbackBlade } from "./CommitListFallbackBlade";

registerBlade({
  type: "commit-list-fallback",
  icon: History,
  defaultTitle: "History",
  component: CommitListFallbackBlade,
  wrapInPanel: false,
  showBack: false,
});
