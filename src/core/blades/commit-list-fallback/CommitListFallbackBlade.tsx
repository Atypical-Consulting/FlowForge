import { useBladeNavigation } from "@/core/hooks/useBladeNavigation";
import { CommitHistory } from "@/extensions/commits/components/CommitHistory";
import { useOpenChildProps } from "@/framework/layout/bladeContext";

export function CommitListFallbackBlade() {
  const { openBlade } = useBladeNavigation();
  const openOid = useOpenChildProps("commit-details")?.oid as
    | string
    | undefined;

  return (
    <div className="flex flex-col h-full">
      <CommitHistory
        onCommitSelect={(oid) => openBlade("commit-details", { oid })}
        selectedOid={openOid}
      />
    </div>
  );
}
