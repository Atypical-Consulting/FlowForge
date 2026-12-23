<script setup lang="ts">
import { withBase } from "vitepress";
import { computed } from "vue";
import { currentInstallers } from "./current";
import Downloads from "./Downloads.vue";
import Keypad from "./Keypad.vue";
import type { Target } from "./release";

const { files, target } = currentInstallers();

const systems: Partial<Record<Target, string>> = {
  mac: "macOS",
  windows: "Windows",
  appimage: "Linux",
  appimageArm: "Linux on ARM",
};
const file = computed(() => target.value && files.value[target.value]);

const inside = [
  {
    name: "GitHub",
    text: "Read issues and pull requests, open your own, and merge them. You sign in through the browser, and the token stays in your system keychain.",
    link: "/features/github-integration",
  },
  {
    name: "Conventional Commits",
    text: "Pick a type and a scope, and see the message as it will be written.",
    link: "/features/conventional-commits",
  },
  {
    name: "Conflicts",
    text: "Take ours, theirs or both for each hunk, or edit the result by hand.",
    link: "/features/branches",
  },
  {
    name: "Worktrees",
    text: "Keep two branches open in two folders, and move between them.",
    link: "/features/",
  },
  {
    name: "File previews",
    text: "Look at Markdown, images, 3D models and NuGet packages without leaving the repository.",
    link: "/features/",
  },
  {
    name: "Only what you use",
    text: "Gitflow, GitHub and the previews are extensions. Turn off the ones you don't need.",
    link: "/features/",
  },
];
</script>

<template>
  <main class="home">
    <section class="opening">
      <div class="top">
        <h1>Press Finish. <br />FlowForge does the merges.</h1>
        <div class="get">
          <p>A free Git client that runs Gitflow for you.</p>
          <a class="keycap" :href="file ? file.url : '#download'">
            <img :src="withBase('/keys/download.avif')" alt="" />
            <img :src="withBase('/keys/download-down.avif')" alt="" />
            <span>{{
              file ? `Download for ${systems[target!]}` : "Download FlowForge"
            }}</span>
          </a>
          <p class="fine">
            <template v-if="file">
              {{ file.version }}, {{ file.megabytes }} MB.
              <a href="#download">Other systems and first launch</a>
            </template>
            <template v-else>For macOS, Windows and Linux</template>
          </p>
        </div>
      </div>
      <Keypad />
    </section>

    <section class="history">
      <div class="words">
        <h2>Every branch in one table</h2>
        <p>
          One commit per row, beside the graph that links them. Search it,
          filter it by author or branch, and right-click a commit to branch or
          tag from there.
        </p>
      </div>
      <div class="shot">
        <img
          :src="withBase('/shots/history-dark.webp')"
          width="2560"
          height="1600"
          loading="lazy"
          alt="The history of a repository in FlowForge: the graph, branch and tag labels, subject, author and date of each commit"
        />
      </div>
    </section>

    <section class="changes">
      <div class="shot">
        <img
          :src="withBase('/shots/changes-light.webp')"
          width="2560"
          height="1600"
          loading="lazy"
          alt="The Changes view: staged and changed files, the commit message, and a diff with a checkbox on each changed line"
        />
      </div>
      <div class="words">
        <h2>Commit the lines you mean</h2>
        <p>
          Stage a file, a hunk, or only the lines you tick. The files, the diff
          and the message share one view, so you see what goes in before you
          commit it.
        </p>
      </div>
    </section>

    <section class="last">
      <div class="words">
        <h2>One last look before the merge</h2>
        <p>
          Finish says what will be merged and where, with your own checklist
          beside it. If the second merge of a release fails, the first is
          undone too.
        </p>
        <p>
          <a :href="withBase('/features/gitflow')">
            How Gitflow works in FlowForge
          </a>
        </p>
      </div>
      <img
        :src="withBase('/shots/finish-dark.webp')"
        loading="lazy"
        alt="The Finish Feature dialog: merge feature/checkout into develop, with a review checklist of three items"
      />
    </section>

    <section class="inside">
      <div>
        <h2>And the rest of your Git day</h2>
        <img
          class="palette"
          :src="withBase('/keys/palette.avif')"
          width="1200"
          height="760"
          loading="lazy"
          alt=""
        />
        <p>
          Cmd or Ctrl with K opens every command.
          <a :href="withBase('/reference/keyboard-shortcuts')">All shortcuts</a>
        </p>
      </div>
      <dl>
        <div v-for="i in inside" :key="i.name">
          <dt>
            <a :href="withBase(i.link)">{{ i.name }}</a>
          </dt>
          <dd>{{ i.text }}</dd>
        </div>
      </dl>
    </section>

    <section id="download" class="download">
      <h2>Download FlowForge</h2>
      <Downloads />
      <p class="after">
        Older versions are on the
        <a href="https://github.com/Atypical-Consulting/FlowForge/releases">releases page</a>.
        To build it yourself, follow the
        <a :href="withBase('/getting-started')">guide</a>.
      </p>
    </section>
  </main>
</template>

<style scoped>
.home {
  --edge: max(clamp(1.25rem, 4.4vw, 4rem), calc((100vw - 1440px) / 2 + 4rem));
  color: var(--case-deep);
  font-size: 1.1875rem;
  overflow-x: clip;
}

h1 {
  font-size: clamp(2.7rem, 5vw, 4.5rem);
  font-weight: 800;
  line-height: 1;
  letter-spacing: -0.03em;
}

h2 {
  font-size: clamp(2.2rem, 4.2vw, 3.75rem);
  font-weight: 800;
  line-height: 1.04;
  letter-spacing: -0.025em;
  text-wrap: balance;
}

p,
dd {
  line-height: 1.5;
}

p a,
dt a {
  text-decoration: underline;
  text-decoration-thickness: 2px;
  text-underline-offset: 4px;
}

p a:hover,
dt a:hover {
  text-decoration-thickness: 4px;
}

.opening,
.download {
  background: var(--desk);
}

.top {
  display: flex;
  align-items: end;
  justify-content: space-between;
  gap: 1.75rem 3rem;
  padding: clamp(1.75rem, 3.4vw, 3rem) var(--edge) clamp(0.75rem, 1.4vw, 1.25rem);
}

.get {
  flex: none;
  width: 20.5rem;
}

.get > p:first-child {
  text-wrap: balance;
  font-weight: 600;
}

/* The shadows fade out before the edges of their pictures */
.keycap img,
.palette {
  mask-image:
    linear-gradient(transparent, #000 20% 78%, transparent),
    linear-gradient(90deg, transparent, #000 9% 91%, transparent);
  mask-composite: intersect;
}

/* The box of the cap in its picture, printed by e2e/keypad.blender.py:
   10.31% from the left, 33.59% from the top, 79.38% wide, 34.96% high */
.keycap {
  position: relative;
  display: block;
  aspect-ratio: 3.585;
  margin: 0.6rem 0 1.25rem;
  border-radius: 14px;
  color: var(--cream);
  font-size: 1.375rem;
  font-weight: 700;
  line-height: 1;
  text-align: center;
  -webkit-tap-highlight-color: transparent;
}

.keycap img {
  position: absolute;
  top: -96.1%;
  left: -13%;
  width: 126%;
  max-width: none;
  pointer-events: none;
}

.keycap img + img {
  visibility: hidden;
}

.keycap span {
  position: absolute;
  inset: 28% 0 auto;
  transform: translateY(-50%);
}

.keycap:hover img {
  filter: brightness(1.18);
}

.keycap:active img {
  visibility: hidden;
}

.keycap:active img + img {
  visibility: visible;
}

.keycap:active span {
  inset-block-start: 38%;
}

.fine {
  font-size: 1rem;
}

.history,
.changes,
.last {
  display: grid;
  align-items: center;
  gap: 2.5rem clamp(2.5rem, 5vw, 5rem);
  padding-block: clamp(4.5rem, 9vw, 8.5rem);
}

.words p {
  max-width: 32rem;
  margin-top: 1.35rem;
}

/* Each window runs off the page, on the side of its less useful half. */
.history {
  grid-template-columns: minmax(18rem, 25rem) 1fr;
  padding-left: var(--edge);
  background: var(--case);
  color: var(--cream);
}

.changes {
  grid-template-columns: 1fr minmax(18rem, 25rem);
  padding-right: var(--edge);
  background: var(--mauve);
}

.shot {
  height: clamp(22rem, 48vw, 44rem);
  overflow: hidden;
}

.shot img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: right top;
}

/* Ends under the last commit: below it, the table is empty */
.history .shot {
  height: clamp(18rem, 37vw, 34rem);
  border-radius: 14px 0 0 14px;
  box-shadow: 0 40px 70px -20px rgb(10 0 15 / 75%);
}

.history img {
  height: 130%;
  object-position: left top;
}

.changes .shot {
  border-radius: 0 14px 14px 0;
  box-shadow: 0 40px 60px -24px rgb(75 25 120 / 70%);
}

.last {
  grid-template-columns: 1fr 1.15fr;
  padding-inline: var(--edge);
  background: var(--mint);
}

.last img {
  width: 100%;
  border-radius: 20px;
  box-shadow: 0 40px 60px -24px rgb(8 74 62 / 75%);
}

.inside {
  display: grid;
  grid-template-columns: 1fr 1.25fr;
  gap: 3rem clamp(3rem, 7vw, 7rem);
  padding: clamp(4.5rem, 9vw, 8rem) var(--edge);
  background: var(--cream);
}

.palette {
  --w: min(118%, 36rem);
  width: var(--w);
  max-width: none;
  height: auto;
  margin: -3.5rem 0 -4rem calc(var(--w) * -0.1);
}

.inside p {
  font-weight: 600;
}

dl {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 2.75rem clamp(2rem, 4vw, 3.5rem);
  margin: 0.75rem 0 0;
}

dt {
  font-size: 1.4375rem;
  font-weight: 750;
}

dd {
  margin: 0.5rem 0 0;
}

.download {
  padding: clamp(4.5rem, 9vw, 8rem) var(--edge);
  scroll-margin-top: 3rem;
}

.download h2 {
  margin-bottom: 1.5rem;
}

.after {
  margin-top: 3.5rem;
}

@media (max-width: 960px) {
  .top,
  .history,
  .changes,
  .last,
  .inside {
    grid-template-columns: 1fr;
  }

  .top {
    flex-direction: column;
    align-items: start;
  }

  .changes {
    padding-left: 0;
  }

  .changes .words {
    order: -1;
    padding-left: var(--edge);
  }

  .history .shot {
    height: clamp(24rem, 55vw, 30rem);
  }

}

/* Not the whole window, but large enough to read */
@media (max-width: 640px) {
  .get {
    width: 100%;
  }

  .shot {
    height: 24rem;
  }

  .shot img {
    height: 30rem;
  }

  .history img {
    height: 36rem;
    object-position: 33% top;
  }

  dl {
    grid-template-columns: 1fr;
    gap: 2rem;
  }
}
</style>
