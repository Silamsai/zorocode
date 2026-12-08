'use strict';
// Turns personal/picture.jpg into the app icon, the logo and the welcome picture. Run with `npm run icon`.
// The crops below fit the current picture; adjust them when you replace it.

const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const folder = path.join(__dirname, '..', 'personal');
const portrait = { x: 133, y: -12, size: 450 }; // head and shoulders
const face = { x: 196, y: -2, size: 328 }; // for small sizes, where details get lost
const icoSizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];

/** Runs in a page, as that has image decoding and drawing built in. */
async function render(source, jobs) {
  const image = new Image();
  image.src = source;
  await image.decode();
  const { width, height } = image;
  const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
  const cutout = canvas(width, height);
  const pen = cutout.getContext('2d', { willReadFrequently: true });
  pen.drawImage(image, 0, 0);
  const pixels = pen.getImageData(0, 0, width, height);
  const { data } = pixels;

  // The background is pale and soft, and the figure has a dark outline. So start
  // at the top and side edges and spread until something dark or colourful.
  const brightness = (i) => (data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]) / 3;
  const colour = (i) => Math.max(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]) - Math.min(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
  const isBackground = new Uint8Array(width * height);
  const queue = [];
  const visit = (i) => {
    const isBlue = data[i * 4 + 2] > data[i * 4 + 1] && data[i * 4 + 2] > data[i * 4]; // the sky; nothing on the figure is
    if (!isBackground[i] && brightness(i) > (isBlue ? 120 : 150) && colour(i) < (isBlue ? 130 : 75)) {
      isBackground[i] = 1;
      queue.push(i);
    }
  };
  for (let x = 0; x < width; x++) visit(x);
  for (let y = 0; y < height; y++) { visit(y * width); visit(y * width + width - 1); }
  const neighbours = (i) => {
    const x = i % width;
    return [x > 0 && i - 1, x < width - 1 && i + 1, i >= width && i - width, i < width * (height - 1) && i + width].filter((n) => n !== false);
  };
  while (queue.length) neighbours(queue.pop()).forEach(visit);

  // Outline pixels next to the background are a mix of both: make them a see-through outline.
  for (let i = 0; i < isBackground.length; i++) {
    if (isBackground[i]) data[i * 4 + 3] = 0;
    else if (colour(i) < 60 && neighbours(i).some((n) => isBackground[n])) {
      data[i * 4 + 3] = Math.round(255 * Math.min(1, Math.max(0, (215 - brightness(i)) / 175)));
      data[i * 4] = 18; data[i * 4 + 1] = 24; data[i * 4 + 2] = 20;
    }
  }
  pen.putImageData(pixels, 0, 0);

  const images = jobs.map(({ size, crop }) => {
    const scale = 4; // draw large and shrink, for smooth edges
    const big = canvas(size * scale, size * scale);
    const c = big.getContext('2d');
    c.imageSmoothingQuality = 'high';
    c.scale(big.width / 512, big.height / 512);
    const inset = size <= 48 ? 0 : 14;
    const shape = new Path2D();
    shape.roundRect(inset, inset, 512 - inset * 2, 512 - inset * 2, 112);
    c.save();
    c.clip(shape);
    const back = c.createRadialGradient(256, 190, 20, 256, 256, 380);
    back.addColorStop(0, '#1f6a43');
    back.addColorStop(0.55, '#0e3524');
    back.addColorStop(1, '#05130c');
    c.fillStyle = back;
    c.fillRect(0, 0, 512, 512);
    const zoom = 512 / crop.size;
    c.drawImage(cutout, -crop.x * zoom, -crop.y * zoom, width * zoom, height * zoom);
    if (size > 48) {
      const shade = c.createLinearGradient(0, 340, 0, 512);
      shade.addColorStop(0, '#05130c00');
      shade.addColorStop(1, '#05130ccc');
      c.fillStyle = shade;
      c.fillRect(0, 0, 512, 512);
      c.strokeStyle = '#4fd39466';
      c.lineWidth = 10;
      c.stroke(shape);
    }
    c.restore();
    let current = big;
    while (current.width > size) {
      const next = canvas(current.width / 2, current.height / 2);
      const n = next.getContext('2d');
      n.imageSmoothingQuality = 'high';
      n.drawImage(current, 0, 0, next.width, next.height);
      current = next;
    }
    return current.toDataURL('image/png').split(',')[1];
  });
  return [cutout.toDataURL('image/png').split(',')[1], ...images];
}

/** An .ico file is a small table followed by the pictures. */
function buildIco(images) {
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, i) => {
    const entry = 6 + i * 16;
    header.writeUInt8(size % 256, entry); // 0 means 256
    header.writeUInt8(size % 256, entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map((image) => image.png)]);
}

app.whenReady().then(async () => {
  const source = `data:image/jpeg;base64,${fs.readFileSync(path.join(folder, 'picture.jpg')).toString('base64')}`;
  const page = new BrowserWindow({ show: false });
  await page.loadURL('data:text/html,');
  const jobs = [
    { size: 1024, crop: portrait },
    { size: 256, crop: face },
    ...icoSizes.map((size) => ({ size, crop: size <= 64 ? face : portrait })),
  ];
  const result = await page.webContents.executeJavaScript(`(${render})(${JSON.stringify(source)}, ${JSON.stringify(jobs)})`);
  const [welcome, icon, logo, ...small] = result.map((text) => Buffer.from(text, 'base64'));
  fs.writeFileSync(path.join(folder, 'welcome.png'), welcome);
  fs.writeFileSync(path.join(folder, 'icon.png'), icon);
  fs.writeFileSync(path.join(folder, 'logo.png'), logo);
  fs.writeFileSync(path.join(folder, 'icon.ico'), buildIco(small.map((png, i) => ({ size: icoSizes[i], png }))));
  console.log('Created icon.png, icon.ico, logo.png and welcome.png in personal/');
  app.exit(0);
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
