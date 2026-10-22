/**
 * Copyright 2026 The Scenvo Authors
 * SPDX-License-Identifier: Apache-2.0
 */

import { fileURLToPath, URL } from 'node:url'

import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const resolvePath = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': resolvePath('./src'),
      // Point at source rather than dist so the canvas and the core package hot
      // reload together during development.
      '@scenvo/core': resolvePath('../../packages/core/src/index.ts'),
    },
  },
  server: {
    port: 5600,
    // Exposed on the LAN so the workbench can be opened from another machine,
    // which is the normal way Scenvo is used inside an organisation.
    host: true,
    strictPort: false,
    /**
     * ComfyUI sends no CORS headers, so a browser page served from :5600 cannot
     * call :8188 directly. Proxying through the dev server keeps the client on a
     * relative path and avoids asking anyone to restart ComfyUI with
     * `--enable-cors-header` — the local ComfyUI is a service other work depends
     * on, and it is not ours to restart.
     */
    proxy: {
      '/comfy': {
        target: process.env.SCENVO_COMFY_URL ?? 'http://127.0.0.1:8188',
        /**
         * `changeOrigin` must stay off.
         *
         * ComfyUI refuses any request whose `Host` and `Origin` disagree when the
         * host is loopback, which is exactly what rewriting the Host header would
         * produce: browser sends `Origin: http://127.0.0.1:5600`, proxy rewrites
         * `Host: 127.0.0.1:8188`, and every POST /prompt comes back 403.
         */
        changeOrigin: false,
        ws: true,
        rewrite: (path) => path.replace(/^\/comfy/, ''),
      },
    },
  },
  preview: {
    port: 5600,
    host: true,
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      // Two entry points: the workbench and the test environment. The lab is a
      // real page rather than a dev-only route so that it also works against a
      // production build when reviewing a release.
      input: {
        main: resolvePath('./index.html'),
        lab: resolvePath('./lab.html'),
      },
    },
  },
})
