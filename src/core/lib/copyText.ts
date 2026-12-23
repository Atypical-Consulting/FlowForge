import { toast } from "@/framework/stores/toast";

/** Copy to the clipboard; a refusal is announced and resolves to false. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    toast.error(
      `Could not copy to the clipboard: ${e instanceof Error ? e.message : String(e)}`,
    );
    return false;
  }
}
