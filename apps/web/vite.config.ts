import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type ProxyOptions } from "vite";

const api: ProxyOptions = {
  target: "http://127.0.0.1:3001",
  changeOrigin: true,

  // When the server dies, the proxy leaves the browser's event stream open, so the page
  // would never reconnect. A response that ended normally is left to finish.
  configure: (proxy) => {
    proxy.on("proxyRes", (upstream, _request, response) => {
      upstream.on("close", () => {
        if (!response.writableEnded) response.destroy();
      });
    });
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: { "/api": api },
  },
});
