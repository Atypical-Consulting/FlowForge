import { Files } from "lucide-react";
import { registerBlade } from "@/framework/layout/bladeRegistry";
import { StagingChangesBlade } from "./StagingChangesBlade";

registerBlade({
  type: "staging-changes",
  icon: Files,
  defaultTitle: "Changes",
  component: StagingChangesBlade,
  wrapInPanel: false,
  showBack: false,
});
