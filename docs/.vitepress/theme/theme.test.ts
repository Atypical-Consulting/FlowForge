import { finish, layout, opening, start } from "./bench";
import { installers, type Release, targetOf } from "./release";

const release = (tag: string, ...names: string[]): Release => ({
  tag_name: tag,
  draft: false,
  prerelease: false,
  assets: names.map((name) => ({
    name,
    size: 12_493_874,
    browser_download_url: `https://example.test/${name}`,
  })),
});

const v190 = release(
  "v1.9.0",
  "CHANGELOG.md",
  "FlowForge-1.9.0-1.x86_64.rpm",
  "FlowForge_1.9.0_aarch64.dmg",
  "FlowForge_1.9.0_amd64.AppImage",
  "FlowForge_1.9.0_amd64.deb",
  "FlowForge_1.9.0_x64-setup.exe",
  "FlowForge_1.9.0_x64_en-US.msi",
  "FlowForge_aarch64.app.tar.gz",
);

describe("installers", () => {
  it("finds one file per target, and none that is not published", () => {
    const found = installers([v190]);
    expect(Object.keys(found).sort()).toEqual(
      ["appimage", "deb", "mac", "msi", "rpm", "windows"].sort(),
    );
    expect(found.mac).toMatchObject({ version: "1.9.0", megabytes: 12 });
  });

  it("keeps the previous installer while the new one is being built", () => {
    const found = installers([
      release("v2.0.0", "FlowForge_2.0.0_aarch64.dmg"),
      v190,
    ]);
    expect(found.mac?.version).toBe("2.0.0");
    expect(found.windows?.version).toBe("1.9.0");
  });

  it("ignores drafts and prereleases", () => {
    expect(
      installers([
        { ...v190, draft: true },
        { ...v190, prerelease: true },
      ]),
    ).toEqual({});
  });
});

it.each([
  ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0, "mac"],
  ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5, null],
  ["Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 10, "windows"],
  ["Mozilla/5.0 (X11; Linux x86_64)", 0, "appimage"],
  ["Mozilla/5.0 (X11; Linux aarch64)", 0, "appimageArm"],
  ["Mozilla/5.0 (Linux; Android 15)", 5, null],
])("offers the right file to %s", (agent, touch, target) => {
  expect(targetOf(agent, touch)).toBe(target);
});

describe("the Gitflow graph", () => {
  it("merges a release into main, tagged, and into develop", () => {
    expect(opening().commands).toEqual(finish(opening()).commands);
    const { commits, flow, version } = finish(opening());
    const [main, develop] = commits.slice(-2);
    expect(main).toMatchObject({ lane: "main", tag: "v1.1.0" });
    expect(develop.lane).toBe("develop");
    expect(main.parents[1]).toBe(develop.parents[1]);
    expect(flow).toBeNull();
    expect(version).toEqual([1, 1, 0]);
  });

  it("starts a hotfix from main and a feature from develop", () => {
    const ready = finish(opening());
    const from = (kind: "hotfix" | "feature") => {
      const { commits } = start(ready, kind);
      return commits[commits[ready.commits.length].parents[0]].lane;
    };
    expect(from("hotfix")).toBe("main");
    expect(from("feature")).toBe("develop");
  });

  it("allows one flow at a time, as the app does", () => {
    const open = opening();
    expect(start(open, "feature")).toBe(open);
  });

  it("draws every parent", () => {
    const { commits } = finish(opening());
    expect(layout(commits, 80, 60).edges).toHaveLength(
      commits.reduce((n, c) => n + c.parents.length, 0),
    );
  });

  it("draws a hotfix clear of the feature finished before it", () => {
    let bench = finish(start(finish(opening()), "feature"));
    const feature = bench.commits.findLast((c) => c.lane === "feature");
    bench = start(bench, "hotfix");
    const first = bench.commits.length - 2;
    const edge = layout(bench.commits, 100, 60).edges.find(
      (e) => e.at === first,
    );
    const from = Number(edge?.path.match(/^M([\d.]+)/)?.[1]);
    expect(from).toBeGreaterThan((feature?.id ?? 0) * 100);
  });
});
