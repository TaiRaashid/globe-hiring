import client from "./public-client.json";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
export default defineConfig({
  // Public client configuration for our Pages builds. Local builds and
  // other hosts supply their own VITE_SUPABASE_* variables.
  define:
    (process.env.CF_PAGES === "1" ||
      process.env.ORBIT_CHECK === "1" ||
      process.env.GITHUB_ACTIONS === "true") &&
    !process.env.VITE_SUPABASE_URL &&
    !process.env.VITE_SUPABASE_PUBLISHABLE_KEY
      ? {
          "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(client.url),
          "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(
            client.publishableKey,
          ),
        }
      : {},
  plugins: [react(), tailwind()],
  worker: { format: "es" },
  optimizeDeps: {
    include: [
      "react-dom/client",
      "lucide-react",
      "maplibre-gl",
      "leaflet",
      "d3-geo",
      "topojson-client",
    ],
  },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
});
