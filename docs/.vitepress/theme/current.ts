import { onMounted, ref } from "vue";
import { installers, releasesApi, type Target, targetOf } from "./release";
import { data } from "./release.data";

const files = ref(data);
const target = ref<Target | null>(null);
let asked = false;

/** The installers of the build, then those GitHub has now. */
export function currentInstallers() {
  onMounted(async () => {
    target.value = targetOf(navigator.userAgent, navigator.maxTouchPoints);
    if (asked) return;
    asked = true;
    try {
      const reply = await fetch(releasesApi);
      if (reply.ok)
        files.value = { ...files.value, ...installers(await reply.json()) };
    } catch {
      // Offline or refused: the links of the build still work.
    }
  });
  return { files, target };
}
