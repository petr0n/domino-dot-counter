import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Local-only hand-scan test captures -- gitignored (.gitignore), not part
// of the eval corpus proper until reviewed and merged in deliberately.
const CAPTURES_DIR = path.resolve(__dirname, '../eval/handscan_captures');
// Corrected pip-box labels from pip-label.html land here as a ready-to-train
// YOLO layout (images/ + labels/); gitignored, fed to a pip-detector
// fine-tune once enough real tiles are corrected.
const PIP_CROPS_DIR = path.resolve(__dirname, 'public/pip_labeling/crops');
const PIP_LABELS_DIR = path.resolve(__dirname, '../train/data/pip_labels_real');
// Human-confirmed ground-truth corrections from gt-audit.html, keyed
// imageId -> tileId -> [first, second]; applied to corpus_merged.json by
// train/apply_gt_audit.py.
const GT_AUDIT_FILE = path.resolve(__dirname, '../eval/gt_audit_corrections.json');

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

// Dev-server-only save endpoint for the pip-box labeling tool
// (pip-label.html). Writes the human-corrected boxes as a YOLO label file
// and copies the matching rectified crop alongside it, producing a
// ready-to-train images/ + labels/ layout under train/data/pip_labels_real/.
// Same dev-only rationale as handscanSavePlugin (Phase 1 has no backend).
function pipLabelSavePlugin() {
  return {
    name: 'pip-label-save',
    configureServer(server) {
      server.middlewares.use('/api/pip-label', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method not allowed');
          return;
        }
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
          try {
            const { id, boxes } = JSON.parse(body);
            // basename-only guard: reject any id with path separators so a
            // crafted request can't write outside the labels dir.
            if (!/^[A-Za-z0-9_.-]+$/.test(id)) throw new Error('bad id');
            fs.mkdirSync(path.join(PIP_LABELS_DIR, 'images'), { recursive: true });
            fs.mkdirSync(path.join(PIP_LABELS_DIR, 'labels'), { recursive: true });
            const lines = boxes.map(b =>
              `0 ${b.cx.toFixed(6)} ${b.cy.toFixed(6)} ${b.w.toFixed(6)} ${b.h.toFixed(6)}`);
            fs.writeFileSync(path.join(PIP_LABELS_DIR, 'labels', `${id}.txt`),
              lines.length ? lines.join('\n') + '\n' : '');
            const src = path.join(PIP_CROPS_DIR, `${id}.png`);
            if (fs.existsSync(src)) {
              fs.copyFileSync(src, path.join(PIP_LABELS_DIR, 'images', `${id}.png`));
            }
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ ok: true, id, boxes: boxes.length }));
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

// Dev-server-only save endpoint for the ground-truth audit tool
// (gt-audit.html). Accumulates human-confirmed corrections into one JSON
// file; train/apply_gt_audit.py applies them to corpus_merged.json.
function gtAuditSavePlugin() {
  return {
    name: 'gt-audit-save',
    configureServer(server) {
      server.middlewares.use('/api/gt-audit', (req, res) => {
        // GET returns the accumulated corrections so the tool can resume at
        // the first un-reviewed candidate after a reload (no lost place).
        if (req.method === 'GET') {
          const store = fs.existsSync(GT_AUDIT_FILE)
            ? fs.readFileSync(GT_AUDIT_FILE, 'utf8') : '{}';
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json');
          res.end(store);
          return;
        }
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method not allowed');
          return;
        }
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
          try {
            const { imageId, gtTileId, first, second, changed, badCrop } = JSON.parse(body);
            if (!/^[A-Za-z0-9_.-]+$/.test(imageId) || !/^[A-Za-z0-9_.-]+$/.test(gtTileId)) {
              throw new Error('bad id');
            }
            let store = {};
            if (fs.existsSync(GT_AUDIT_FILE)) {
              store = JSON.parse(fs.readFileSync(GT_AUDIT_FILE, 'utf8'));
            }
            store[imageId] = store[imageId] || {};
            // badCrop = the detection is garbage (two-tile / junk), NOT a real
            // tile whose GT could be wrong -- recorded distinctly so it never
            // edits ground truth and isn't conflated with a good tile.
            store[imageId][gtTileId] = badCrop
              ? { badCrop: true }
              : { first, second, changed: !!changed };
            fs.writeFileSync(GT_AUDIT_FILE, JSON.stringify(store, null, 1));
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ ok: true }));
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
  // Multi-page build: the product app (index.html) plus the dev-only
  // component gallery (gallery.html) so the visual system can be reviewed on
  // the deployed Pages site, not just a LAN dev server.
  build: {
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'index.html'),
        gallery: path.resolve(__dirname, 'gallery.html'),
      },
    },
  },
  plugins: [basicSsl({ name: 'domino-scanner-dev', ttlDays: 30 }),
            handscanSavePlugin(), pipLabelSavePlugin(), gtAuditSavePlugin()],
  server: {
    https: true,
    host: true, // listen on 0.0.0.0 so the phone can reach it over LAN
  },
}));
