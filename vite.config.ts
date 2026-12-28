import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
export default defineConfig({
  // Public client configuration for our Pages builds. Local builds and
  // other hosts supply their own VITE_SUPABASE_* variables.
  define: process.env.CF_PAGES === "1" && !process.env.VITE_SUPABASE_URL && !process.env.VITE_SUPABASE_PUBLISHABLE_KEY ? {
    "import.meta.env.VITE_SUPABASE_URL": JSON.stringify("https://aiwwavegzeeihkpzmjip.supabase.co"),
    "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify("sb_publishable_H30eXMGe02pE3T9U0UX99A_LKRfOMVr"),
  } : {},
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
