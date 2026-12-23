<script setup lang="ts">
import { onBeforeUnmount, ref } from "vue";

const props = defineProps<{ text: string }>();
const label = ref("Copy");

let reset: ReturnType<typeof setTimeout> | undefined;
async function copy() {
  try {
    await navigator.clipboard.writeText(props.text);
    label.value = "Copied";
  } catch {
    label.value = "Not copied";
  }
  clearTimeout(reset);
  reset = setTimeout(() => {
    label.value = "Copy";
  }, 2000);
}
onBeforeUnmount(() => clearTimeout(reset));
</script>

<template>
  <div class="command">
    <code tabindex="0">{{ text }}</code>
    <button type="button" :aria-label="`Copy ${text}`" @click="copy">
      {{ label }}
    </button>
    <span class="visually-hidden" role="status">{{
      label === "Copy" ? "" : label
    }}</span>
  </div>
</template>

<style scoped>
.command {
  display: flex;
  align-items: stretch;
  margin-top: 0.8rem;
  border-radius: 8px;
  background: var(--case-deep);
  color: var(--cream);
}

.command code {
  flex: 1;
  min-width: 0;
  padding: 0.85rem 0 0.85rem 0.9rem;
  border-radius: 8px 0 0 8px;
  background: none;
  color: inherit;
  font-family: var(--vp-font-family-mono);
  font-size: 0.75rem;
  line-height: 1.5;
  white-space: nowrap;
  overflow-x: auto;
  scrollbar-width: none;
}

button {
  flex: none;
  padding: 0 0.9rem;
  border-radius: 0 8px 8px 0;
  color: var(--cream);
  font-size: 0.9375rem;
  font-weight: 700;
}

button:hover {
  background: var(--case);
}

:focus-visible {
  outline-color: var(--mauve);
  outline-offset: -3px;
}
</style>
