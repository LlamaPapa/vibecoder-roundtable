import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5180,
    proxy: {
      '/api': {
        target: 'http://localhost:3010',
        changeOrigin: true,
        // Increase timeout for long-running API calls (synthesize can take 60+ seconds)
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq) => {
            // Set timeout to 5 minutes for API calls
            proxyReq.socket?.setTimeout(300000);
          });
          proxy.on('error', (err, req, res) => {
            console.error('Proxy error:', err.message, req.url);
          });
        },
      },
    },
  },
});
