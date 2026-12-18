import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';

function winvestDevRoutesPlugin(): Plugin {
  const winvestDir = path.resolve(__dirname, 'Winvest');
  const mainHtml = path.join(winvestDir, 'Winvest _ AI-Powered Bitcoin Investment Platform.html');
  const mainAssetsDir = path.join(winvestDir, 'Winvest _ AI-Powered Bitcoin Investment Platform_files');
  const loginHtml = path.join(winvestDir, 'login', 'login.html');
  const loginAssetsDir = path.join(winvestDir, 'login', 'login_files');

  const mimeMap: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.download': 'application/javascript; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.avif': 'image/avif',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
  };

  function sendStatic(res: any, filePath: string) {
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return false;
    const ext = path.extname(filePath).toLowerCase();
    const baseName = path.basename(filePath);
    let contentType = mimeMap[ext] || 'application/octet-stream';
    if (baseName === 'css2' || baseName === 'css2(1)') contentType = 'text/css; charset=utf-8';
    res.setHeader('Content-Type', contentType);
    fs.createReadStream(filePath).pipe(res);
    return true;
  }

  return {
    name: 'winvest-dev-routes',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);

        if (urlPath === '/' || urlPath === '/index.html') {
          if (sendStatic(res, mainHtml)) return;
        }
        if (urlPath === '/login' || urlPath === '/login/' || urlPath === '/login.html' || urlPath === '/account/login') {
          if (sendStatic(res, loginHtml)) return;
        }
        if (urlPath.startsWith('/Winvest _ AI-Powered Bitcoin Investment Platform_files/')) {
          const rel = path.basename(urlPath);
          if (sendStatic(res, path.join(mainAssetsDir, rel))) return;
        }
        if (urlPath.startsWith('/login_files/') || urlPath.startsWith('/login/login_files/')) {
          const rel = path.basename(urlPath);
          if (sendStatic(res, path.join(loginAssetsDir, rel))) return;
        }
        if (urlPath.startsWith('/images/flags/')) {
          const rel = path.basename(urlPath);
          if (sendStatic(res, path.join(mainAssetsDir, rel))) return;
        }

        next();
      });
    }
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), winvestDevRoutesPlugin()],
  server: {
    port: 5173,
    allowedHosts: true,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
      '/health': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      }
    }
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalizedId = id.replace(/\\/g, '/');
          if (normalizedId.includes('/node_modules/')) {
            if (normalizedId.includes('/react/') || normalizedId.includes('/react-dom/')) {
              return 'vendor-react';
            }
            if (normalizedId.includes('/ethers/') || normalizedId.includes('/web3/')) {
              return 'vendor-web3';
            }
            if (normalizedId.includes('/lucide-react/')) {
              return 'vendor-icons';
            }
            return 'vendor-misc';
          }
        }
      }
    }
  }
});
