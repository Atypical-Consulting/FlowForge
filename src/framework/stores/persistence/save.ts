import { toast } from "../toast";
import { getStore } from "./tauri";

/** Said once until a write works again: some choices are saved in passing. */
let isFailing = false;

/** Remember a choice for the next start, or say that it will be forgotten. */
export async function savePreference(
  key: string,
  value: unknown,
): Promise<void> {
  try {
    const store = await getStore();
    await store.set(key, value);
    await store.save();
    isFailing = false;
  } catch (e) {
    console.error(`Failed to save ${key}:`, e);
    if (!isFailing) {
      toast.error(
        "Your preferences cannot be saved. Changes last until the app closes.",
      );
    }
    isFailing = true;
  }
}
