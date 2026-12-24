import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// Link previews for the public demo only. Installed copies do not point at the website.
const DEMO_TAGS = {
  "og:title": "My Borg demo: click through a backup dashboard",
  "og:description": "Browse backups by date and restore a file. Nothing to install, and all the data is made up.",
  "og:url": "https://myborg.joshuagoth.com/demo/",
  "og:type": "website",
  "og:image": "https://myborg.joshuagoth.com/og-image.png",
  "og:image:width": "1200",
  "og:image:height": "630",
  "og:image:alt": "My Borg logo. A clean web dashboard for BorgBackup, free and open source.",
};
const demoPreview = {
  name: "demo-preview",
  transformIndexHtml: () => [
    ...Object.entries(DEMO_TAGS).map(([property, content]) => ({ tag: "meta", attrs: { property, content } })),
    { tag: "meta", attrs: { name: "twitter:card", content: "summary_large_image" } },
  ],
};

export default defineConfig({
  plugins: [react(), tailwindcss(), ...(process.env.VITE_DEMO ? [demoPreview] : [])],
  build: {
    outDir: "../backend/myborg/static",
    emptyOutDir: true,
  },
  server: {
    proxy: {
      "/api": {
        target: "http://localhost:8420",
        changeOrigin: false,
      },
    },
  },
});
