import { defineConfig } from "vitepress";

const site = "https://atypical-consulting.github.io/FlowForge/";

export default defineConfig({
  title: "FlowForge",
  description:
    "A desktop Git client that runs Gitflow for you, on macOS, Windows and Linux",
  base: "/FlowForge/",

  sitemap: { hostname: site },

  head: [
    ["link", { rel: "icon", type: "image/png", href: "/FlowForge/logo.png" }],
    ["meta", { property: "og:type", content: "website" }],
    ["meta", { property: "og:site_name", content: "FlowForge" }],
    ["meta", { property: "og:image", content: `${site}social.png` }],
    ["meta", { name: "twitter:card", content: "summary_large_image" }],
  ],

  // Shared links show the title and description of their own page.
  transformHead: ({ title, description }) => [
    ["meta", { property: "og:title", content: title }],
    ["meta", { property: "og:description", content: description }],
  ],

  themeConfig: {
    logo: { src: "/logo.png", alt: "" },

    nav: [
      { text: "Guide", link: "/getting-started" },
      { text: "Features", link: "/features/" },
      { text: "Concepts", link: "/concepts/" },
      { text: "Reference", link: "/reference/keyboard-shortcuts" },
      { text: "Download", link: "/download" },
    ],

    sidebar: [
      {
        text: "Start",
        items: [
          { text: "Download", link: "/download" },
          { text: "Getting Started", link: "/getting-started" },
        ],
      },
      {
        text: "Features",
        items: [
          { text: "Overview", link: "/features/" },
          { text: "Gitflow Workflow", link: "/features/gitflow" },
          { text: "Staging & Commits", link: "/features/staging" },
          { text: "Branch Management", link: "/features/branches" },
          { text: "Repository Initialization", link: "/features/init-repo" },
          {
            text: "Conventional Commits",
            link: "/features/conventional-commits",
          },
          { text: "GitHub Integration", link: "/features/github-integration" },
        ],
      },
      {
        text: "Concepts",
        items: [
          { text: "Overview", link: "/concepts/" },
          { text: "GitFlow", link: "/concepts/gitflow" },
          {
            text: "Conventional Commits",
            link: "/concepts/conventional-commits",
          },
          { text: "Blade Navigation", link: "/concepts/blade-navigation" },
        ],
      },
      {
        text: "Reference",
        items: [
          { text: "Keyboard Shortcuts", link: "/reference/keyboard-shortcuts" },
          { text: "Settings", link: "/reference/settings" },
        ],
      },
      {
        text: "Extensions",
        items: [
          { text: "Extension API", link: "/extension-api" },
          { text: "Manifest", link: "/extension-manifest" },
          { text: "Trust Levels", link: "/trust-levels" },
        ],
      },
    ],

    search: { provider: "local" },

    notFound: {
      title: "This page does not exist",
      quote: "Check the address, or search the docs.",
      linkText: "Go to the home page",
    },

    footer: {
      message: "Free and open source, under the MIT licence.",
      copyright:
        'Made by <a href="https://www.atypical.consulting">Atypical Consulting</a>',
    },

    socialLinks: [
      {
        icon: "github",
        link: "https://github.com/Atypical-Consulting/FlowForge",
      },
    ],
  },

  markdown: {
    theme: {
      light: "github-light-high-contrast",
      dark: "catppuccin-mocha",
    },
  },
});
