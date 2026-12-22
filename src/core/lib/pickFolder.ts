import { open } from "@tauri-apps/plugin-dialog";
import { toast } from "@/framework/stores/toast";

/** Ask for a folder. Null when none was chosen, or when the dialog failed. */
export async function pickFolder(title: string): Promise<string | null> {
  try {
    const selected = await open({ directory: true, multiple: false, title });
    return typeof selected === "string" ? selected : null;
  } catch (e) {
    toast.error(
      `Could not choose a folder: ${e instanceof Error ? e.message : String(e)}`,
    );
    return null;
  }
}
