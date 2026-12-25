import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
export default defineConfig({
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
