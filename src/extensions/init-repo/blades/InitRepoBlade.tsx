import { useEffect } from "react";
import { SplitPaneLayout } from "@/framework/layout/SplitPaneLayout";
import { commands } from "../../../bindings";
import { pathBaseName } from "../../../core/lib/utils";
import { InitRepoForm } from "../components/InitRepoForm";
import { InitRepoPreview } from "../components/InitRepoPreview";
import { useProjectDetection } from "../hooks/useGitignoreTemplates";
import { useInitRepoStore } from "../store";

interface InitRepoBladeProps {
  directoryPath: string;
  onCancel?: () => void;
  onComplete?: (path: string) => void | Promise<void>;
}

export function InitRepoBlade({
  directoryPath,
  onCancel,
  onComplete,
}: InitRepoBladeProps) {
  const {
    setDirectoryPath,
    setReadmeName,
    setDetectedTypes,
    addTemplate,
    setTemplateContent,
    selectedTemplates,
    templateContents,
    reset,
  } = useInitRepoStore();

  // Hydrate store on mount
  useEffect(() => {
    setDirectoryPath(directoryPath);
    setReadmeName(pathBaseName(directoryPath));
    let isOpen = true;
    void commands.getGitGlobalConfig().then((config) => {
      const branch = config.status === "ok" && config.data.defaultBranch;
      // Not over what was typed in the meantime
      if (branch && isOpen && !useInitRepoStore.getState().isBranchTyped)
        useInitRepoStore.setState({ defaultBranch: branch });
    });

    return () => {
      isOpen = false;
      reset();
    };
  }, [directoryPath, setDirectoryPath, setReadmeName, reset]);

  // Project detection
  const { data: detection } = useProjectDetection(directoryPath);

  useEffect(() => {
    if (detection?.detectedTypes) {
      setDetectedTypes(detection.detectedTypes);
      for (const dt of detection.detectedTypes) {
        for (const tpl of dt.recommendedTemplates) {
          addTemplate(tpl);
        }
      }
    }
  }, [detection, setDetectedTypes, addTemplate]);

  // Fetch template content for selected templates (for preview)
  useEffect(() => {
    for (const name of selectedTemplates) {
      if (!templateContents[name]) {
        commands.getGitignoreTemplate(name).then((result) => {
          if (result.status === "ok") {
            setTemplateContent(name, result.data.content);
          }
        });
      }
    }
  }, [selectedTemplates, templateContents, setTemplateContent]);

  return (
    <SplitPaneLayout
      autoSaveId="init-repo-split"
      primaryDefaultSize={55}
      primaryMinSize={35}
      primaryMaxSize={70}
      primary={<InitRepoForm onCancel={onCancel} onComplete={onComplete} />}
      detail={<InitRepoPreview />}
    />
  );
}
