<script setup lang="ts">
import { withBase } from "vitepress";
import { computed } from "vue";
import { currentInstallers } from "./current";
import Downloads from "./Downloads.vue";
import GitflowBench from "./GitflowBench.vue";
import type { Target } from "./release";

const { files, target } = currentInstallers();

const systems: Partial<Record<Target, string>> = {
  mac: "macOS",
  windows: "Windows",
  appimage: "Linux",
  appimageArm: "Linux on ARM",
};
const file = computed(() => target.value && files.value[target.value]);
const version = computed(() => file.value ?? files.value.mac);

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
    name: "Keyboard",
    text: "Open the command palette with Cmd or Ctrl and K. Stage, commit and switch views without the mouse.",
    link: "/reference/keyboard-shortcuts",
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
    <div class="hero">
      <h1>Finish the branch. FlowForge does the merges.</h1>
      <div class="pitch">
        <p>
          A desktop Git client that runs Gitflow for you. It names the branch,
          picks its base, merges it where it belongs and tags the release.
        </p>
        <a v-if="file" class="ff-button" :href="file.url">
          Download for {{ systems[target!] }}
        </a>
        <a v-else class="ff-button" href="#download">Download FlowForge</a>
        <p class="fine">
          <template v-if="file">
            Version {{ file.version }}, {{ file.megabytes }} MB.
            <a href="#download">Other systems and first launch</a>
          </template>
          <template v-else>
            <template v-if="version">Version {{ version.version }} for</template>
            <template v-else>For</template>
            macOS, Windows and Linux.
          </template>
          Free and open source.
        </p>
      </div>
    </div>

    <GitflowBench />

    <section class="wide">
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
          v-for="theme in ['light', 'dark']"
          :key="theme"
          :class="theme"
          :src="withBase(`/shots/history-${theme}.webp`)"
          width="2560"
          height="1600"
          loading="lazy"
          alt="The history of a repository in FlowForge: the graph, branch and tag labels, subject, author and date of each commit"
        />
      </div>
    </section>

    <section class="wide">
      <div class="words">
        <h2>Commit the lines you mean</h2>
        <p>
          Stage a file, a hunk, or only the lines you tick. The diff, the files
          and the message share one view, so you see what goes in before you
          commit it.
        </p>
      </div>
      <div class="shot">
        <img
          v-for="theme in ['light', 'dark']"
          :key="theme"
          :class="theme"
          :src="withBase(`/shots/changes-${theme}.webp`)"
          width="2560"
          height="1600"
          loading="lazy"
          alt="The Changes view: staged and changed files, the commit message, and a diff with a checkbox on each changed line"
        />
      </div>
    </section>

    <section class="pair">
      <div class="words">
        <h2>One last look before the merge</h2>
        <p>
          Finishing a branch says exactly what will be merged and where, with
          your own checklist beside it. If the second merge of a release fails,
          the first is undone too.
        </p>
        <p><a :href="withBase('/features/gitflow')">How Gitflow works in FlowForge</a></p>
      </div>
      <div class="shot">
        <img
          v-for="theme in ['light', 'dark']"
          :key="theme"
          :class="theme"
          :src="withBase(`/shots/finish-${theme}.webp`)"
          loading="lazy"
          alt="The Finish Feature dialog: merge feature/checkout into develop, with a review checklist of three items"
        />
      </div>
    </section>

    <section>
      <h2>Also inside</h2>
      <dl>
        <div v-for="i in inside" :key="i.name">
          <dt><a :href="withBase(i.link)">{{ i.name }}</a></dt>
          <dd>{{ i.text }}</dd>
        </div>
      </dl>
    </section>

    <section id="download">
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
  max-width: 1240px;
  margin: 0 auto;
  padding: clamp(2rem, 5vw, 4.5rem) clamp(1.25rem, 4vw, 3rem) 5rem;
}

.hero {
  display: grid;
  grid-template-columns: 1.9fr 1fr;
  gap: 2rem 4rem;
  align-items: end;
  margin-bottom: clamp(2rem, 4vw, 3.5rem);
}

h1 {
  font-size: clamp(2.6rem, 5.4vw, 4.75rem);
  font-weight: 850;
  font-stretch: 118%;
  line-height: 0.98;
  letter-spacing: -0.035em;
  text-wrap: balance;
}

h2 {
  font-size: clamp(1.8rem, 3.4vw, 2.75rem);
  font-weight: 800;
  font-stretch: 112%;
  line-height: 1.08;
  letter-spacing: -0.025em;
  text-wrap: balance;
}

.pitch > p:first-child,
.words p {
  font-size: 1.1875rem;
  line-height: 1.55;
  color: var(--ink-soft);
}

.ff-button {
  margin-top: 1.5rem;
}

.fine {
  margin-top: 0.9rem;
  color: var(--ink-soft);
  line-height: 1.5;
}

p a,
dt a {
  color: var(--ink);
  text-decoration: underline;
  text-decoration-color: var(--heat);
  text-decoration-thickness: 2px;
  text-underline-offset: 4px;
}

p a:hover,
dt a:hover {
  color: var(--heat);
}

section:not(.bench) {
  margin-top: clamp(5rem, 10vw, 8.5rem);
  scroll-margin-top: 5rem;
}

.wide .words {
  display: grid;
  grid-template-columns: 1fr 1.25fr;
  gap: 1rem 4rem;
  margin-bottom: 2rem;
}

.pair {
  display: grid;
  grid-template-columns: 1fr 1.25fr;
  gap: 2rem 4rem;
  align-items: center;
}

.pair .words p {
  margin-top: 1.1rem;
}

.shot img {
  width: 100%;
  height: auto;
  border-radius: 8px;
  border: 1px solid var(--line);
}

.pair .shot img {
  border-radius: 14px;
}

.shot .dark,
.dark .shot .light {
  display: none;
}

.dark .shot .dark {
  display: block;
}

dl {
  columns: 2;
  column-gap: 4rem;
  margin-top: 2rem;
}

dl div {
  break-inside: avoid;
  padding-bottom: 1.75rem;
}

dt {
  font-size: 1.25rem;
  font-weight: 700;
}

dd {
  margin: 0.35rem 0 0;
  max-width: 34rem;
  color: var(--ink-soft);
  line-height: 1.55;
}

#download h2 {
  margin-bottom: 1.75rem;
}

.after {
  margin-top: 1.5rem;
  color: var(--ink-soft);
}

@media (max-width: 860px) {
  .hero,
  .wide .words,
  .pair {
    grid-template-columns: 1fr;
  }

  dl {
    columns: 1;
  }

  /* The whole window would be unreadable: show its left part at full size */
  .wide .shot {
    overflow-x: auto;
    border-radius: 8px;
  }

  .wide .shot img {
    width: 760px;
    max-width: none;
  }
}
</style>
