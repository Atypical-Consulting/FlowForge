<script setup lang="ts">
import { withBase } from "vitepress";
import { currentInstallers } from "./current";
import { type Installer, releasesPage, type Target } from "./release";

const { files } = currentInstallers();

interface Row {
  target: Target;
  label: string;
}
const systems: { id: string; name: string; needs: string; rows: Row[] }[] = [
  {
    id: "macos",
    name: "macOS",
    needs: "A Mac with an Apple chip, M1 or later",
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
    needs: "GTK 3 and WebKitGTK 4.1",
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

const latest = `${releasesPage}/latest`;
const available = (rows: Row[]) =>
  rows.flatMap((r) => {
    const file: Installer | undefined = files.value[r.target];
    return file ? [{ ...r, file }] : [];
  });
</script>

<template>
  <div class="downloads">
    <section v-for="s in systems" :key="s.id">
      <a
        class="key"
        :href="available(s.rows)[0]?.file.url ?? latest"
        :aria-label="`Download FlowForge for ${s.name}`"
      >
        <img
          :src="withBase(`/keys/${s.id}.webp`)"
          width="1200"
          height="760"
          loading="lazy"
          alt=""
        />
      </a>

      <p class="needs">{{ s.needs }}</p>
      <ul>
        <li v-for="r in available(s.rows)" :key="r.target">
          <a :href="r.file.url">{{ r.label }}</a>
          <span>{{ r.file.version }}, {{ r.file.megabytes }} MB</span>
        </li>
        <li v-if="!available(s.rows).length">
          <a :href="latest">Get it from GitHub</a>
        </li>
      </ul>

      <div class="first">
        <template v-if="s.id === 'macos'">
          <p>
            Drag FlowForge to Applications, then run this once in Terminal.
            Apple has not notarized it, so macOS says it is damaged until you
            do.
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
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(17rem, 1fr));
  gap: 3rem clamp(1.5rem, 4vw, 4rem);
}

section {
  min-width: 0;
}

.key {
  display: block;
  margin: -6% -14% 0;
  transition: transform 0.12s;
}

.key:hover {
  transform: translateY(3px);
}

.key:active {
  transform: translateY(9px) scale(0.985);
}

.key img {
  width: 100%;
  height: auto;
  mask-image:
    linear-gradient(transparent, #000 15% 85%, transparent),
    linear-gradient(90deg, transparent, #000 15% 85%, transparent);
  mask-composite: intersect;
}

.needs {
  margin: 0 0 1rem;
  font-weight: 700;
}

ul {
  margin: 0 0 1.5rem;
  padding: 0;
  list-style: none;
}

li {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0 1rem;
  margin: 0;
  padding: 0.55rem 0;
  border-top: 1px solid color-mix(in srgb, currentcolor 35%, transparent);
}

li a {
  color: inherit;
  font-weight: 700;
  text-decoration: underline;
  text-decoration-thickness: 2px;
  text-underline-offset: 4px;
}

li a:hover {
  text-decoration-thickness: 4px;
}

li span {
  font-variant-numeric: tabular-nums;
}

.first p {
  margin: 0;
  line-height: 1.5;
}

pre {
  margin: 0.8rem 0 0;
  padding: 0.75rem 0.9rem;
  border-radius: 8px;
  background: var(--case-deep);
  color: var(--cream);
  overflow-x: auto;
}

pre code {
  padding: 0;
  background: none;
  color: inherit;
  font-family: var(--vp-font-family-mono);
  font-size: 0.75rem;
}
</style>
