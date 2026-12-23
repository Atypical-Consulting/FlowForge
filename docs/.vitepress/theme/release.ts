/** Which file of which release each system downloads. */

export const releasesPage =
  "https://github.com/Atypical-Consulting/FlowForge/releases";
export const releasesApi =
  "https://api.github.com/repos/Atypical-Consulting/FlowForge/releases?per_page=10";

export interface Release {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  assets: { name: string; size: number; browser_download_url: string }[];
}

const patterns = {
  mac: /_aarch64\.dmg$/,
  windows: /_x64-setup\.exe$/,
  msi: /_x64_[\w-]+\.msi$/,
  appimage: /_amd64\.AppImage$/,
  deb: /_amd64\.deb$/,
  rpm: /\.x86_64\.rpm$/,
  appimageArm: /_aarch64\.AppImage$/,
  debArm: /_arm64\.deb$/,
  rpmArm: /\.aarch64\.rpm$/,
};

export type Target = keyof typeof patterns;
export interface Installer {
  url: string;
  name: string;
  version: string;
  megabytes: number;
}
export type Installers = Partial<Record<Target, Installer>>;

/**
 * The newest installer of each target. A release exists up to an hour before
 * its installers are built: until then, a target keeps the previous one.
 */
export function installers(releases: Release[]): Installers {
  const found: Installers = {};
  for (const release of releases) {
    if (release.draft || release.prerelease) continue;
    for (const target of Object.keys(patterns) as Target[]) {
      const asset = release.assets.find((a) => patterns[target].test(a.name));
      if (!asset || found[target]) continue;
      found[target] = {
        url: asset.browser_download_url,
        name: asset.name,
        version: release.tag_name.replace(/^v/, ""),
        megabytes: Math.round(asset.size / 1e6),
      };
    }
  }
  return found;
}

/** The installer to offer first, or none on a phone or an unknown system. */
export function targetOf(userAgent: string, touchPoints = 0): Target | null {
  if (/Android|iPhone|iPad|CrOS/.test(userAgent)) return null;
  if (/Windows/.test(userAgent)) return "windows";
  // An iPad says it is a Mac, but no Mac has a touch screen.
  if (/Macintosh/.test(userAgent)) return touchPoints > 1 ? null : "mac";
  if (/Linux/.test(userAgent))
    return /aarch64|arm64/.test(userAgent) ? "appimageArm" : "appimage";
  return null;
}
