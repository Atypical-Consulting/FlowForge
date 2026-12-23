<script setup lang="ts">
import { withBase } from "vitepress";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { finish, type Kind, layout, opening, start } from "./bench";

type Key = Kind | "finish";

const bench = ref(opening());
/** Commits from this one on are new, and are drawn. */
const fresh = ref(0);
const pressed = ref<Key | null>(null);
const hint = ref("");
const width = ref(1440);
const mat = ref<HTMLElement>();

/** Printed by e2e/keypad.blender.py: left, top, width and height in %. */
const keys: { id: Key; label: string; box: number[] }[] = [
  { id: "feature", label: "Start a feature", box: [35.2, 22.34, 14.51, 19.5] },
  { id: "release", label: "Start a release", box: [50.3, 22.34, 14.51, 19.5] },
  { id: "hotfix", label: "Start a hotfix", box: [65.14, 22.34, 14.77, 19.5] },
  { id: "finish", label: "Finish the branch", box: [19.51, 41.9, 60.98, 20.6] },
];

const wide = computed(() => width.value >= 960);
const step = computed(() => (wide.value ? 116 : 66));
const row = computed(() => (wide.value ? 62 : 46));
const top = 40;
const drawing = computed(() =>
  layout(bench.value.commits, step.value, row.value),
);
const shift = computed(() => {
  const end = (bench.value.commits.length - 1) * step.value;
  // Under the headline, even where the page is wider than its text
  const margin = Math.max(0, (width.value - 1440) / 2);
  const left = margin + (wide.value ? 150 : 90);
  return Math.min(left, width.value - margin - end - (wide.value ? 220 : 40));
});
const keyName = computed(
  () => bench.value.key[0].toUpperCase() + bench.value.key.slice(1),
);
const wait = (at: number) =>
  `${Math.max(0, at - fresh.value) * (fresh.value ? 280 : 110)}ms`;

let up: ReturnType<typeof setTimeout> | undefined;
function press(key: Key) {
  pressed.value = key;
  clearTimeout(up);
  up = setTimeout(() => {
    pressed.value = null;
  }, 170);

  const { flow, commits } = bench.value;
  if (key === "finish" && !flow) {
    hint.value = "Nothing to finish yet. Press Feature, Release or Hotfix.";
    return;
  }
  if (key !== "finish" && flow) {
    hint.value = `${flow.kind}/${flow.name} is still open. Press Finish first.`;
    return;
  }
  hint.value = "";
  fresh.value = commits.length;
  bench.value =
    key === "finish" ? finish(bench.value) : start(bench.value, key);
}

let watcher: ResizeObserver | undefined;
onMounted(() => {
  watcher = new ResizeObserver(([entry]) => {
    width.value = entry.contentRect.width;
  });
  if (mat.value) watcher.observe(mat.value);
  // So that the first press is not a blank picture
  for (const { id } of keys) {
    const picture = new Image();
    picture.fetchPriority = "low";
    picture.src = withBase(`/keys/${id}.avif`);
  }
});
onBeforeUnmount(() => {
  watcher?.disconnect();
  clearTimeout(up);
});
</script>

<template>
  <div ref="mat" class="mat">
    <svg
      :height="row * 2 + top + 34"
      width="100%"
      role="img"
      aria-label="Gitflow graph: main above, develop below, and the feature, release and hotfix branches between them"
    >
      <g class="track" :style="{ transform: `translate(${shift}px, ${top}px)` }">
        <!-- main and develop go on, past both edges of the desk -->
        <path class="casing" d="M-3000 0H9000" />
        <path class="casing" :d="`M${step} ${row * 2}H9000`" />
        <path class="line main" d="M-3000 0H9000" />
        <path class="line develop" :d="`M${step} ${row * 2}H9000`" />
        <g v-for="layer in ['casing', 'line']" :key="layer">
          <path
            v-for="e in drawing.edges"
            :key="e.key"
            :d="e.path"
            pathLength="1"
            :class="[layer, e.lane, { fresh: e.at >= fresh }]"
            :style="{ animationDelay: wait(e.at) }"
          />
        </g>
        <g
          v-for="c in bench.commits"
          :key="c.id"
          :transform="`translate(${drawing.position(c).x} ${drawing.position(c).y})`"
        >
          <g
            :class="['commit', c.lane, { fresh: c.id >= fresh }]"
            :style="{ animationDelay: wait(c.id + 1) }"
          >
            <circle :r="wide ? 11 : 8" />
            <text v-if="c.tag" y="-22" text-anchor="middle">{{ c.tag }}</text>
            <text v-if="c.branch && wide" x="-10" y="-22">{{ c.branch }}</text>
          </g>
        </g>
      </g>
    </svg>

    <div class="desk">
      <p class="said" aria-live="polite">{{ hint || bench.said }}</p>

      <div class="pad">
        <img
          :src="withBase(`/keys/${pressed ?? 'idle'}.avif`)"
          width="2600"
          height="1200"
          fetchpriority="high"
          alt=""
        />
        <button
          v-for="k in keys"
          :key="k.id"
          type="button"
          :aria-label="k.label"
          :style="{
            left: `${k.box[0]}%`,
            top: `${k.box[1]}%`,
            width: `${k.box[2]}%`,
            height: `${k.box[3]}%`,
          }"
          @click="press(k.id)"
        />
      </div>

      <div class="typed">
        <p>{{ keyName }} replaces {{ bench.commands.length }} commands</p>
        <ol>
          <li v-for="(c, i) in bench.commands" :key="i">
            <code>{{ c }}</code>
          </li>
        </ol>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mat {
  position: relative;
  overflow: hidden;
  padding-bottom: 1rem;
}

svg {
  display: block;
  overflow: visible;
}

.track {
  transition: transform 0.8s cubic-bezier(0.16, 1, 0.3, 1);
}

.casing,
.line {
  fill: none;
  stroke: var(--case-deep);
  stroke-width: 15;
  stroke-linecap: round;
}

.line {
  stroke: var(--lane);
  stroke-width: 9;
}

.main {
  --lane: var(--coral);
}
.develop {
  --lane: var(--cream);
}
.feature {
  --lane: var(--mauve);
}
.release {
  --lane: var(--mint);
}
.hotfix {
  --lane: #ffd166;
}

.fresh:is(path) {
  stroke-dasharray: 1 1;
  animation: draw 0.55s cubic-bezier(0.65, 0, 0.35, 1) backwards;
}

.commit circle {
  fill: var(--lane);
  stroke: var(--case-deep);
  stroke-width: 5;
}

.commit text {
  fill: var(--case-deep);
  font-size: 17px;
  font-weight: 700;
}

.commit.fresh {
  animation: land 0.4s cubic-bezier(0.16, 1, 0.3, 1) backwards;
}

@keyframes draw {
  from {
    stroke-dashoffset: 1;
  }
}

@keyframes land {
  from {
    opacity: 0;
    transform: scale(0.2);
  }
}

.desk {
  display: grid;
  grid-template-columns: 1fr minmax(0, 860px) 1fr;
  align-items: center;
  max-width: 1440px;
  margin: 0 auto;
  padding: 0 4rem;
}

/* The picture is wider than the pad, to hold its shadow */
.pad {
  position: relative;
  z-index: 1;
  margin: -12% -20% -7%;
  pointer-events: none;
}

.pad img {
  width: 100%;
  height: auto;
  mask-image:
    linear-gradient(#000 88%, transparent),
    linear-gradient(90deg, transparent, #000 12% 88%, transparent);
  mask-composite: intersect;
}

.pad button {
  position: absolute;
  border-radius: 14px;
  cursor: pointer;
  pointer-events: auto;
  -webkit-tap-highlight-color: transparent;
}

/* A light on the cap, which is narrower at the top */
.pad button::before {
  position: absolute;
  inset: 0;
  clip-path: polygon(5% 0, 95% 0, 100% 100%, 0 100%);
  content: "";
}

.pad button:last-of-type::before {
  clip-path: polygon(1.5% 0, 98.5% 0, 100% 100%, 0 100%);
}

@media (hover: hover) {
  .pad button:hover::before {
    backdrop-filter: brightness(1.09);
  }
}

.pad button:focus-visible {
  outline: 4px solid var(--case-deep);
  outline-offset: -2px;
}

.said {
  z-index: 2;
  font-size: 1.3125rem;
  font-weight: 700;
  line-height: 1.3;
  text-wrap: balance;
  overflow-wrap: anywhere;
}

.typed {
  z-index: 2;
  min-height: 12.5rem;
  padding-left: 0.5rem;
}

.typed p {
  text-wrap: balance;
  margin-bottom: 0.6rem;
  font-weight: 700;
  line-height: 1.3;
}

.typed li {
  margin-bottom: 0.3rem;
  line-height: 1.35;
}

.typed code {
  font-family: var(--vp-font-family-mono);
  font-size: 0.8125rem;
  white-space: nowrap;
}

@media (max-width: 1239px) {
  .desk {
    grid-template-columns: 1fr 1fr;
    gap: 0 2rem;
    padding: 0 clamp(1.25rem, 4vw, 3rem);
  }

  .pad {
    grid-column: 1 / -1;
    grid-row: 1;
    margin: -11% -14% -4%;
  }

  .said,
  .typed {
    align-self: start;
    padding: 0;
  }
}

@media (max-width: 640px) {
  .desk {
    grid-template-columns: 1fr;
    gap: 1rem;
  }

  .pad {
    margin: -9% -18% -4%;
  }

  .said {
    min-height: 3.5rem;
  }
}

@media (prefers-reduced-motion: reduce) {
  .fresh:is(path),
  .commit.fresh {
    animation: none;
  }

  .track {
    transition: none;
  }
}
</style>
