import { type Installers, installers, releasesApi } from "./release";

declare const data: Installers;

export { data };

/** The installers known when the site is built, so links work without script. */
export default {
  async load(): Promise<Installers> {
    const token = process.env.GITHUB_TOKEN;
    try {
      const reply = await fetch(releasesApi, {
        headers: token ? { authorization: `Bearer ${token}` } : {},
      });
      if (!reply.ok) throw new Error(`GitHub answered ${reply.status}`);
      return installers(await reply.json());
    } catch (error) {
      console.warn("No release data, linking to the releases page:", error);
      return {};
    }
  },
};
