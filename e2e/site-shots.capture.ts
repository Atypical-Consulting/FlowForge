import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { type App, type Repo, test } from "./fixtures";

/**
 * Takes the pictures of the website from the real app:
 *   npx playwright test -c e2e/site-shots.config.ts
 *   cd docs/public/shots && for f in *.png; do cwebp -q 88 $f -o ${f%.png}.webp && rm $f; done
 * It needs the e2e-bridge binary, see "test:e2e" in package.json.
 */

const out = "docs/public/shots";
mkdirSync(out, { recursive: true });

test.afterEach(({ page }) => page.close());

const people = ["Ada Moreau", "Noor Haddad", "Tomas Lind"];
let clock = Date.UTC(2026, 10, 30, 8, 0);

function commit(repo: Repo, who: number, message: string, file?: string) {
  clock += 1000 * 60 * 60 * 19;
  const date = new Date(clock).toISOString();
  if (file) repo.write(file, `// ${message}\n`);
  repo.git("add", "-A");
  // `git -c` sets the author; the dates only come from the environment.
  process.env.GIT_AUTHOR_DATE = process.env.GIT_COMMITTER_DATE = date;
  const mail = people[who].split(" ")[0].toLowerCase();
  repo.git(
    ...[
      "-c",
      `user.name=${people[who]}`,
      "-c",
      `user.email=${mail}@example.test`,
    ],
    ...["commit", "-q", "--allow-empty", "-m", message],
  );
}

function merge(repo: Repo, from: string, into: string) {
  clock += 1000 * 60 * 41;
  const date = new Date(clock).toISOString();
  process.env.GIT_AUTHOR_DATE = process.env.GIT_COMMITTER_DATE = date;
  repo.git("checkout", "-q", into);
  repo.git(
    ...["-c", `user.name=${people[0]}`, "-c", "user.email=ada@example.test"],
    ...[
      "merge",
      "-q",
      "--no-ff",
      from,
      "-m",
      `Merge branch '${from}' into ${into}`,
    ],
  );
}

const cart = `import { formatPrice } from "./price";

export interface Line {
  sku: string;
  quantity: number;
  unitPrice: number;
}

export function subtotal(lines: Line[]): number {
  let total = 0;
  for (const line of lines) {
    total += line.quantity * line.unitPrice;
  }
  return total;
}

export function summary(lines: Line[]): string {
  return formatPrice(subtotal(lines));
}
`;

/** A small shop kept with Gitflow: a release out, a hotfix, a feature open. */
function shop(repo: Repo) {
  const start = (name: string, from: string) =>
    repo.git("checkout", "-q", "-b", name, from);
  commit(repo, 0, "feat: product catalogue", "src/catalogue.ts");
  repo.git("tag", "v1.0.0");
  start("develop", "main");
  commit(repo, 1, "chore: set up the test runner", "vitest.config.ts");
  start("feature/search", "develop");
  commit(repo, 1, "feat(search): index product names", "src/search.ts");
  commit(repo, 1, "feat(search): tolerate typos", "src/fuzzy.ts");
  repo.git("checkout", "-q", "develop");
  start("feature/cart", "develop");
  repo.write("src/cart.ts", cart);
  commit(repo, 2, "feat(cart): add and remove lines");
  merge(repo, "feature/search", "develop");
  repo.git("checkout", "-q", "feature/cart");
  commit(repo, 2, "test(cart): cover an empty cart", "src/cart.test.ts");
  merge(repo, "feature/cart", "develop");
  start("release/1.1.0", "develop");
  commit(repo, 0, "docs: write the 1.1.0 notes", "NOTES.md");
  merge(repo, "release/1.1.0", "main");
  repo.git("tag", "v1.1.0");
  merge(repo, "release/1.1.0", "develop");
  start("hotfix/1.1.1", "main");
  commit(repo, 1, "fix(price): round to the cent", "src/price.ts");
  merge(repo, "hotfix/1.1.1", "main");
  repo.git("tag", "v1.1.1");
  merge(repo, "hotfix/1.1.1", "develop");
  start("feature/wishlist", "develop");
  commit(
    repo,
    2,
    "feat(wishlist): save a product for later",
    "src/wishlist.ts",
  );
  repo.git("checkout", "-q", "develop");
  start("feature/checkout", "develop");
  commit(repo, 0, "feat(checkout): ask for the address", "src/address.ts");
  commit(repo, 0, "feat(checkout): validate the postcode", "src/postcode.ts");
  for (const done of [
    ...["feature/search", "feature/cart", "release/1.1.0", "hotfix/1.1.1"],
  ])
    repo.git("branch", "-D", done);
}

/** Initials instead of the pictures of Gravatar. */
async function avatars(page: Page) {
  const colours = ["#e8c35c", "#7ccbc6", "#c592e4"];
  await page.route("https://gravatar.com/**", (route) => {
    const i = people.findIndex((name) => {
      const mail = `${name.split(" ")[0].toLowerCase()}@example.test`;
      const hash = createHash("sha256").update(mail).digest("hex");
      return route.request().url().includes(hash);
    });
    const initials = people[i]?.replace(/[^A-Z]/g, "") ?? "";
    return route.fulfill({
      contentType: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="${colours[i]}"/><text x="16" y="21" text-anchor="middle" font-family="sans-serif" font-size="14" font-weight="700" fill="#1a2026">${initials}</text></svg>`,
    });
  });
}

async function open(app: App, page: Page, repo: Repo, theme: string) {
  await avatars(page);
  app.settings.theme = theme;
  await app.open(repo);
  // Declare the branches, as "Initialize Gitflow" does.
  await app.invoke("init_gitflow", {
    config: {
      ...{ mainBranch: "main", developBranch: "develop" },
      ...{ featurePrefix: "feature/", releasePrefix: "release/" },
      hotfixPrefix: "hotfix/",
    },
    pushDevelop: false,
  });
  repo.git("checkout", "-q", "feature/checkout");
}

for (const theme of ["dark", "light"]) {
  test(`history ${theme}`, async ({ app, page, createRepo }) => {
    const repo = createRepo("shop");
    shop(repo);
    await open(app, page, repo, theme);
    await page.getByRole("button", { name: "History", exact: true }).click();
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${out}/history-${theme}.png` });
  });

  test(`changes ${theme}`, async ({ app, page, createRepo }) => {
    const repo = createRepo("shop");
    shop(repo);
    repo.write(
      "src/cart.ts",
      cart
        .replace(
          "  let total = 0;\n  for (const line of lines) {\n    total += line.quantity * line.unitPrice;\n  }\n  return total;",
          "  return lines.reduce(\n    (total, line) => total + line.quantity * line.unitPrice,\n    0,\n  );",
        )
        .replace(
          "export function summary",
          "export function shipping(total: number): number {\n  return total >= 50 ? 0 : 4.9;\n}\n\nexport function summary",
        ),
    );
    repo.write("src/shipping.test.ts", 'test("free from 50", () => {});\n');
    repo.write("src/address.ts", "export const required = true;\n");
    repo.git("add", "src/address.ts");
    await open(app, page, repo, theme);
    await page.getByText("cart.ts", { exact: true }).first().click();
    await page
      .getByPlaceholder("Commit message...")
      .fill("feat(cart): free shipping from 50");
    await page.waitForTimeout(3000);
    await page.screenshot({ path: `${out}/changes-${theme}.png` });
  });

  test(`finish ${theme}`, async ({ app, page, createRepo }) => {
    const repo = createRepo("shop");
    shop(repo);
    await open(app, page, repo, theme);
    await page.getByText("Gitflow", { exact: true }).click();
    await page.getByRole("button", { name: "Finish Feature" }).click();
    await page.waitForTimeout(1000);
    await page
      .getByRole("dialog")
      .screenshot({ path: `${out}/finish-${theme}.png` });
  });
}
