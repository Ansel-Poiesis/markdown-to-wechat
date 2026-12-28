import { fileURLToPath, URL } from 'node:url'
import { relative, resolve, sep } from 'node:path'

import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

const projectRoot = fileURLToPath(new URL('.', import.meta.url))
const artifactDirectories = new Set(['audit', 'browser-smoke', 'design', 'docs'])

function devCspPlugin(): Plugin {
  return {
    name: 'dev-hmr-csp',
    apply: 'serve',
    transformIndexHtml(html) {
      return html.replace(
        "connect-src 'self'",
        "connect-src 'self' ws://localhost:* ws://127.0.0.1:* ws://[::1]:*",
      )
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue(), tailwindcss(), devCspPlugin()],
  base: './',
  server: {
    watch: {
      // Generated media may be locked on Windows. Skip only these repository-root
      // artifact trees; Vite can still serve their files over HTTP for review.
      ignored: (watchedPath: string) => {
        const repositoryPath = relative(projectRoot, resolve(projectRoot, watchedPath))
        return artifactDirectories.has(repositoryPath.split(sep)[0] ?? '')
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              // Keep the reusable editor engine separate from Markdown features
              // and the Vue pane. Vite preloads both for the async EditorPane.
              name: 'editor-core',
              test: /node_modules[\\/]@codemirror[\\/](?:state|view)[\\/]/,
            },
          ],
        },
      },
    },
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
})
