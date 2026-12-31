import { defineConfig } from 'astro/config';

const target = 'http://127.0.0.1:' + (process.env.API_PORT || '8787');
const proxy = { '/api': target, '/__local': target };
const mock = process.env.MOCK_API === '1' ? await import('./mock.ts') : null;
const local = process.env.LOCAL_LOGIN === '1';
export default defineConfig({
  output: 'static',
  // The port keeps local builds that run at the same time out of each other's folder.
  outDir: local ? `./.local/${process.env.WEB_PORT || 4399}/dist` : './dist',
  build: { inlineStylesheets: 'never' },
  devToolbar: { enabled: false },
  server: { host: '127.0.0.1', port: Number(process.env.WEB_PORT || 4399) },
  vite: {
    define: { 'import.meta.env.LOCAL_LOGIN': JSON.stringify(local) },
    build: { assetsInlineLimit: 0 },
    server: { strictPort: true, ...(!mock && { proxy }) },
    preview: { strictPort: true, proxy },
    plugins: mock
      ? [
          {
            name: 'contract-fixtures',
            apply: 'serve',
            configureServer(server) {
              server.middlewares.use(mock.respond);
            },
          },
        ]
      : [],
  },
});
