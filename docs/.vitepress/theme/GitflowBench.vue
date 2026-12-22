<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import {
  edges,
  finish,
  type Kind,
  laneHeight,
  lanes,
  opening,
  position,
  start,
  step,
} from "./bench";

const bench = ref(opening());
/** Commits from this one on are new: they come out of the fire. */
const fresh = ref(0);
const width = ref(1100);
const view = ref<HTMLElement>();
const finishButton = ref<HTMLButtonElement>();
const startButtons = ref<HTMLButtonElement[]>([]);
const kinds: { kind: Kind; label: string }[] = [
  { kind: "feature", label: "Feature" },
  { kind: "release", label: "Release" },
  { kind: "hotfix", label: "Hotfix" },
];

const lines = computed(() => edges(bench.value.commits));
const shift = computed(() => {
  const end = (bench.value.commits.length - 1) * step;
  return Math.min(56, width.value - end - 96);
});
const delay = (at: number) =>
  `${Math.max(0, at - fresh.value) * (fresh.value ? 260 : 130)}ms`;

async function begin(kind: Kind) {
  fresh.value = bench.value.commits.length;
  bench.value = start(bench.value, kind);
  // The button that had the focus is disabled now.
  await nextTick();
  finishButton.value?.focus({ preventScroll: true });
}

async function end() {
  fresh.value = bench.value.commits.length;
  bench.value = finish(bench.value);
  await nextTick();
  startButtons.value[0]?.focus({ preventScroll: true });
}

let watcher: ResizeObserver | undefined;
onMounted(() => {
  watcher = new ResizeObserver(([entry]) => {
    width.value = entry.contentRect.width;
  });
  if (view.value) watcher.observe(view.value);
});
onBeforeUnmount(() => watcher?.disconnect());
</script>

<template>
  <section class="bench" aria-label="Try Gitflow">
    <div class="controls">
      <p class="said" aria-live="polite">{{ bench.said }}</p>
      <div class="buttons">
        <button
          v-if="bench.flow"
          ref="finishButton"
          type="button"
          class="finish"
          @click="end"
        >
          Finish {{ bench.flow.kind }}
        </button>
        <template v-else>
          <span class="start">Start a</span>
          <button
            v-for="k in kinds"
            :key="k.kind"
            ref="startButtons"
            type="button"
            :style="{ '--lane': `var(--lane-${k.kind})` }"
            @click="begin(k.kind)"
          >
            {{ k.label }}
          </button>
        </template>
      </div>
    </div>

    <div class="graph">
      <ol class="lanes" aria-hidden="true">
        <li
          v-for="lane in lanes"
          :key="lane"
          :style="{ color: `var(--lane-${lane})`, height: `${laneHeight}px` }"
        >
          {{ lane }}
        </li>
      </ol>
      <div ref="view" class="view">
        <svg
          :height="lanes.length * laneHeight"
          width="100%"
          role="img"
          aria-label="Graph of the main, hotfix, release, develop and feature branches"
        >
          <g
            class="track"
            :style="{ transform: `translate(${shift}px, ${laneHeight / 2}px)` }"
          >
            <path
              v-for="e in lines"
              :key="e.key"
              :d="e.path"
              pathLength="1"
              :class="['edge', { hot: e.at >= fresh }]"
              :style="{
                '--lane': `var(--lane-${e.lane})`,
                animationDelay: delay(e.at),
              }"
            />
            <g
              v-for="c in bench.commits"
              :key="c.id"
              :transform="`translate(${position(c).x} ${position(c).y})`"
            >
              <g
                :class="['commit', { hot: c.id >= fresh }]"
                :style="{
                  '--lane': `var(--lane-${c.lane})`,
                  animationDelay: delay(c.id + 1),
                }"
              >
                <circle :r="c.parents.length > 1 ? 6 : 7" :class="{ merge: c.parents.length > 1 }" />
                <text v-if="c.tag" y="-14" text-anchor="middle">{{ c.tag }}</text>
              </g>
            </g>
          </g>
        </svg>
      </div>
    </div>

    <div class="typed">
      <p>In a terminal, that click is {{ bench.commands.length }} commands:</p>
      <ol>
        <li v-for="(c, i) in bench.commands" :key="i"><code>{{ c }}</code></li>
      </ol>
    </div>
  </section>
</template>

<style scoped>
.bench {
  background: var(--plate);
  color: var(--plate-ink);
  border-radius: 6px;
  overflow: hidden;
}

.controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 1rem 2rem;
  min-height: 6rem;
  padding: 1.25rem 1.75rem;
}

.said {
  flex: 1 1 20rem;
  max-width: 36rem;
  font-size: 1.125rem;
  font-weight: 600;
  line-height: 1.4;
}

.buttons {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.6rem;
}

.start {
  color: var(--plate-soft);
}

button {
  padding: 0.6rem 1.1rem;
  border: 2px solid var(--lane, var(--plate-ink));
  border-radius: 4px;
  font-weight: 700;
  transition:
    background-color 0.15s,
    color 0.15s;
}

button:hover,
button.finish {
  background: var(--lane, var(--plate-ink));
  color: var(--plate);
}

button.finish:hover {
  background: #fff;
}

button:focus-visible {
  outline-color: #ffd9a0;
}

.graph {
  display: flex;
  border-block: 1px solid var(--plate-line);
  padding-block: 1rem 0.75rem;
}

.lanes {
  flex: none;
  padding: 0 1rem 0 1.75rem;
  font-weight: 600;
}

.lanes li {
  display: flex;
  align-items: center;
}

.view {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  mask-image: linear-gradient(to right, transparent, #000 32px);
}

svg {
  display: block;
  overflow: visible;
}

.track {
  transition: transform 0.7s cubic-bezier(0.3, 0, 0.1, 1);
}

.edge {
  fill: none;
  stroke: var(--lane);
  stroke-width: 4;
  stroke-linecap: round;
}

.edge.hot {
  stroke-dasharray: 1 1;
  animation:
    draw 0.45s ease-out backwards,
    temper 2.6s ease-out backwards;
}

.commit circle {
  fill: var(--lane);
  stroke: var(--lane);
  stroke-width: 4;
}

.commit circle.merge {
  fill: var(--plate);
}

.commit text {
  fill: var(--plate-ink);
  font-size: 13px;
  font-weight: 700;
}

.commit.hot {
  animation: strike 0.3s ease-out backwards;
}

@keyframes draw {
  from {
    stroke-dashoffset: 1;
  }
}

/* White-hot, then orange, then the colour of the branch */
@keyframes temper {
  0%,
  15% {
    stroke: #fff4d6;
    filter: drop-shadow(0 0 9px #ff9a3c);
  }
  45% {
    stroke: #ff8a3c;
    filter: drop-shadow(0 0 7px #ff5a1f);
  }
}

@keyframes strike {
  from {
    opacity: 0;
    transform: scale(2);
  }
}

.typed {
  display: grid;
  grid-template-columns: minmax(9rem, 1fr) 3fr;
  gap: 0.75rem 2rem;
  align-content: start;
  min-height: 8.75rem;
  padding: 1.25rem 1.75rem 1.5rem;
}

.typed p {
  color: var(--plate-soft);
  line-height: 1.5;
}

.typed ol {
  display: grid;
  grid: repeat(3, auto) / auto-flow auto;
  justify-content: start;
  gap: 0.35rem 2rem;
}

.typed code {
  font-family: var(--vp-font-family-mono);
  font-size: 0.875rem;
  white-space: nowrap;
}

@media (max-width: 720px) {
  .controls,
  .typed {
    padding-inline: 1.1rem;
  }

  .controls {
    min-height: 10.5rem;
    align-content: space-between;
  }

  .lanes {
    padding: 0 0.25rem 0 1.1rem;
    font-size: 0.875rem;
  }

  .typed {
    grid-template-columns: 1fr;
    min-height: 15rem;
  }

  .typed ol {
    grid: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .edge.hot,
  .commit.hot {
    animation: none;
  }

  .track {
    transition: none;
  }
}
</style>
