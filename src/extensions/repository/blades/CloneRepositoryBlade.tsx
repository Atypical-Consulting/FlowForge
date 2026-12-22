import { CloneForm } from "../components/CloneForm";

/** The clone form, for when a repository is already open. */
export function CloneRepositoryBlade() {
  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="max-w-md mx-auto">
        <CloneForm />
      </div>
    </div>
  );
}
