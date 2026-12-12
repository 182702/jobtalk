import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "VoiceBill Pro",
    // Same as the old default (start_url), so phones that already installed the app keep one app, not two.
    id: "/new",
    scope: "/",
    short_name: "VoiceBill",
    description: "Talk through the job. Get the invoice.",
    start_url: "/new",
    display: "standalone",
    background_color: "#06102a",
    theme_color: "#06102a",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
      { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/brand/icon.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/brand/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
