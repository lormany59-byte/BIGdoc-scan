// Copies browser builds of the libraries into ./vendor so the app works offline without a CDN.
import { copyFileSync, mkdirSync } from 'node:fs';

const files = [
  ['node_modules/@techstark/opencv-js/dist/opencv.js', 'vendor/opencv.js'],
  ['node_modules/jspdf/dist/jspdf.umd.min.js', 'vendor/jspdf.umd.min.js'],
  ['node_modules/sortablejs/Sortable.min.js', 'vendor/Sortable.min.js'],
];

mkdirSync('vendor', { recursive: true });
for (const [from, to] of files) {
  copyFileSync(from, to);
  console.log(`${from} -> ${to}`);
}
