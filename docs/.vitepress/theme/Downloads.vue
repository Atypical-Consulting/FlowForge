<script setup lang="ts">
import { currentInstallers } from "./current";
import { releasesPage, type Target } from "./release";

const { files, target } = currentInstallers();

interface Row {
  target: Target;
  label: string;
}
const systems: { id: string; name: string; needs: string; rows: Row[] }[] = [
  {
    id: "macos",
    name: "macOS",
    needs: "A Mac with an Apple chip (M1 or later)",
    rows: [{ target: "mac", label: "Disk image" }],
  },
  {
    id: "windows",
    name: "Windows",
    needs: "Windows 10 or later, 64-bit",
    rows: [
      { target: "windows", label: "Installer" },
      { target: "msi", label: "MSI package" },
    ],
  },
  {
    id: "linux",
    name: "Linux",
    needs: "A distribution with GTK 3 and WebKitGTK 4.1",
    rows: [
      { target: "appimage", label: "AppImage" },
      { target: "deb", label: "Debian, Ubuntu" },
      { target: "rpm", label: "Fedora, RHEL" },
      { target: "appimageArm", label: "AppImage, ARM" },
      { target: "debArm", label: "Debian, Ubuntu, ARM" },
      { target: "rpmArm", label: "Fedora, RHEL, ARM" },
    ],
  },
];

const mine = (rows: Row[]) => rows.some((r) => r.target === target.value);
const extension = (name: string) =>
  name.endsWith("-setup.exe") ? ".exe" : name.slice(name.lastIndexOf("."));
</script>

<template>
  <div class="downloads">
    <section
      v-for="s in systems"
      :key="s.id"
      :class="{ mine: mine(s.rows) }"
      :aria-labelledby="`download-${s.id}`"
    >
      <header>
        <h3 :id="`download-${s.id}`">{{ s.name }}</h3>
        <p>{{ s.needs }}</p>
      </header>

      <ul>
        <template v-for="r in s.rows" :key="r.target">
          <li v-if="files[r.target]">
            <a :href="files[r.target]!.url">
              <strong>{{ r.label }}</strong>
              <span>
                {{ extension(files[r.target]!.name) }},
                {{ files[r.target]!.megabytes }} MB
              </span>
              <span class="version">{{ files[r.target]!.version }}</span>
            </a>
          </li>
        </template>
        <li v-if="!s.rows.some((r) => files[r.target])">
          <a :href="`${releasesPage}/latest`">
            <strong>Get it from the releases on GitHub</strong>
          </a>
        </li>
      </ul>

      <div class="first">
        <template v-if="s.id === 'macos'">
          <p>
            Drag FlowForge to Applications, then run this once in Terminal.
            FlowForge is not notarized by Apple, so macOS says it is damaged
            until you do.
          </p>
          <pre><code>xattr -cr /Applications/FlowForge.app</code></pre>
        </template>
        <p v-else-if="s.id === 'windows'">
          The installer is not signed. If SmartScreen stops it, choose
          <b>More info</b>, then <b>Run anyway</b>.
        </p>
        <template v-else>
          <p>Make the AppImage executable, then open it.</p>
          <pre><code>chmod +x FlowForge_*.AppImage</code></pre>
        </template>
      </div>
    </section>
  </div>
</template>

<style scoped>
.downloads {
  border-top: 2px solid var(--ink);
}

section {
  display: grid;
  grid-template-columns: 1fr 1.35fr 1.35fr;
  gap: 1rem 2.5rem;
  padding: 1.75rem 0;
  border-bottom: 1px solid var(--line);
}

/* The system of the visitor comes first */
.downloads {
  display: flex;
  flex-direction: column;
}

.mine {
  order: -1;
}

h3 {
  margin: 0;
  font-size: 1.75rem;
  font-weight: 800;
  font-stretch: 112%;
  line-height: 1.2;
}

header p,
.first p {
  margin: 0.4rem 0 0;
  color: var(--ink-soft);
  line-height: 1.5;
}

.first p {
  margin-top: 0;
}

ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

li {
  margin: 0 0 0.5rem;
}

li a {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.1rem 0.75rem;
  padding: 0.75rem 1rem;
  border: 2px solid var(--line);
  border-radius: 4px;
  background: var(--raised);
  color: var(--ink);
  text-decoration: none;
  transition: border-color 0.15s;
}

li a:hover {
  border-color: var(--heat);
}

.mine li:first-child a {
  border-color: var(--heat);
  background: var(--heat);
  color: var(--on-heat);
}

.mine li:first-child a:hover {
  background: var(--heat-hover);
}

.version {
  margin-left: auto;
}

pre {
  margin: 0.75rem 0 0;
  padding: 0.7rem 0.9rem;
  border-radius: 4px;
  background: var(--plate);
  color: var(--plate-ink);
  overflow-x: auto;
}

pre code {
  padding: 0;
  background: none;
  color: inherit;
  font-family: var(--vp-font-family-mono);
  font-size: 0.8125rem;
}

@media (max-width: 960px) {
  section {
    grid-template-columns: 1fr;
  }
}

/* Beside the sidebar of the docs there is no room for three columns */
.vp-doc section {
  grid-template-columns: 1fr;
}
</style>
