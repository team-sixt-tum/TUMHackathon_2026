import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHARED_MODELS_DIR = path.resolve(__dirname, '../models');

/**
 * Serves vehicle GLB/glTF assets from the repo-level `../models` folder under
 * `/models/vehicles/*` without duplicating large binary files in git.
 * Files placed in `public/models/vehicles/` still take precedence.
 */
function sharedParentModelsPlugin(): Plugin {
  const serveFromSharedDir = (
    reqUrl: string | undefined,
    method: string | undefined,
    res: import('node:http').ServerResponse,
    next: () => void
  ) => {
    if (!reqUrl || !reqUrl.startsWith('/models/vehicles/')) {
      next();
      return;
    }

    const fileName = path.basename(decodeURIComponent(reqUrl.split('?')[0]));
    const localPublicPath = path.resolve(__dirname, 'public/models/vehicles', fileName);
    if (fs.existsSync(localPublicPath)) {
      next();
      return;
    }

    const sharedPath = path.resolve(SHARED_MODELS_DIR, fileName);
    if (!sharedPath.startsWith(SHARED_MODELS_DIR) || !fs.existsSync(sharedPath)) {
      next();
      return;
    }

    const stat = fs.statSync(sharedPath);
    const contentType = fileName.endsWith('.glb')
      ? 'model/gltf-binary'
      : fileName.endsWith('.gltf')
        ? 'model/gltf+json'
        : 'application/octet-stream';

    res.statusCode = 200;
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Length', String(stat.size));
    if (method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(sharedPath).pipe(res);
  };

  return {
    name: 'shared-parent-models',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        serveFromSharedDir(req.url, req.method, res, next);
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        serveFromSharedDir(req.url, req.method, res, next);
      });
    },
    closeBundle() {
      if (!fs.existsSync(SHARED_MODELS_DIR)) return;
      const outDir = path.resolve(__dirname, 'dist/models/vehicles');
      fs.mkdirSync(outDir, { recursive: true });
      const registryPath = path.resolve(__dirname, 'src/config/vehicleRegistry.ts');
      const registryText = fs.existsSync(registryPath) ? fs.readFileSync(registryPath, 'utf8') : '';
      for (const file of fs.readdirSync(SHARED_MODELS_DIR)) {
        if (!file.endsWith('.glb') && !file.endsWith('.gltf')) continue;
        if (!registryText.includes(file)) continue;
        const dst = path.join(outDir, file);
        if (!fs.existsSync(dst)) {
          fs.copyFileSync(path.join(SHARED_MODELS_DIR, file), dst);
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), sharedParentModelsPlugin()],
  server: {
    port: 5173,
    host: true,
  },
  optimizeDeps: {
    exclude: ['@dimforge/rapier3d-compat'],
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
  },
});
