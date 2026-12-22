import type { Theme } from "vitepress";
import DefaultTheme from "vitepress/theme-without-fonts";
import "@fontsource-variable/archivo/standard.css";
import "@fontsource-variable/jetbrains-mono";
import "./style.css";
import Downloads from "./Downloads.vue";
import Home from "./Home.vue";

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component("Downloads", Downloads);
    app.component("Home", Home);
  },
} satisfies Theme;
