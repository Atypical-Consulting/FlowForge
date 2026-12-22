import { registerWorkflow } from "@/framework/layout/navigation/workflowRegistry";

// Ensure blade type augmentation is loaded
import "./stores/bladeTypes";

registerWorkflow({
  id: "staging",
  label: "Changes",
  rootBlade: {
    type: "staging-changes",
    title: "Changes",
    props: {} as Record<string, never>,
  },
});

registerWorkflow({
  id: "topology",
  label: "History",
  rootBlade: {
    type: "topology-graph",
    title: "History",
    props: {} as Record<string, never>,
  },
  fallbackBlade: {
    type: "commit-list-fallback",
    title: "History",
    props: {} as Record<string, never>,
  },
});
