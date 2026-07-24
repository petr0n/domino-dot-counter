import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Local-only hand-scan test captures -- gitignored (.gitignore), not part
// of the eval corpus proper until reviewed and merged in deliberately.
const CAPTURES_DIR = path.resolve(__dirname, '../eval/handscan_captures');

// Dev-server-only save endpoint for the hand-scan testing tool (render.js's
// Submit button). Phase 1 has no backend for the real app -- this exists
// purely so a phone on the same LAN as this dev server can save a photo +
// corrected pip values straight to disk here, without any file-transfer
// step (no AirDrop, no iPhone assumed). Never runs in the GitHub Pages
// production build -- configureServer only hooks `vite dev`/`vite preview`,
// not the static files a real deploy serves.
function handscanSavePlugin() {
  return {
    name: 'handscan-save',
    configureServer(server) {
      server.middlewares.use('/api/handscan', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method not allowed');
          return;
        }
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
          try {
            const { photoDataUrl, ...data } = JSON.parse(body);
            fs.mkdirSync(CAPTURES_DIR, { recursive: true });
            const stamp = data.capturedAt.replace(/[:.]/g, '-');
            const base64 = photoDataUrl.split(',')[1];
            fs.writeFileSync(path.join(CAPTURES_DIR, `handscan_${stamp}.jpg`), Buffer.from(base64, 'base64'));
            fs.writeFileSync(path.join(CAPTURES_DIR, `handscan_${stamp}.json`), JSON.stringify(data, null, 1));
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ ok: true, stamp }));
          } catch (err) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ ok: false, error: err.message }));
          }
        });
      });
    },
  };
}

export default defineConfig(({ command }) => ({
  // GitHub Pages serves this app from /domino-counter-app/, not root --
  // local dev keeps base '/' so the LAN-served dev server is unaffected.
  base: command === 'build' ? '/domino-counter-app/' : '/',
  plugins: [basicSsl({ name: 'domino-scanner-dev', ttlDays: 30 }), handscanSavePlugin()],
  server: {
    https: true,
    host: true, // listen on 0.0.0.0 so the phone can reach it over LAN
  },
}));
