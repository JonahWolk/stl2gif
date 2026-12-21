import { GIFEncoder } from 'gifenc';

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

// Ordered dithering spreads the palette across smooth shading so gradients band less.
// The pattern is fixed to the screen, so it doesn't crawl from frame to frame.
function dither(data, width, strength) {
  for (let y = 0, i = 0; y < data.length / 4 / width; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      const d = (BAYER4[(y & 3) * 4 + (x & 3)] / 16 - 0.5) * strength;
      data[i] = Math.max(0, Math.min(255, data[i] + d));
      data[i + 1] = Math.max(0, Math.min(255, data[i + 1] + d));
      data[i + 2] = Math.max(0, Math.min(255, data[i + 2] + d));
    }
  }
}

// Median cut on full 8-bit colour. Unlike coarse binning, dark or low-contrast scenes
// still get a full set of shades, because boxes split wherever the colours actually are.
function medianCut(samples, maxColors) {
  const n = samples.length / 3;
  let idx = new Uint32Array(n);
  for (let i = 0; i < n; i++) idx[i] = i;
  const boxes = [{ start: 0, end: n }];
  const range = (b) => {
    let lo = [255, 255, 255], hi = [0, 0, 0];
    for (let k = b.start; k < b.end; k++) {
      const o = idx[k] * 3;
      for (let c = 0; c < 3; c++) {
        const v = samples[o + c];
        if (v < lo[c]) lo[c] = v;
        if (v > hi[c]) hi[c] = v;
      }
    }
    const r = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
    const ch = r[0] >= r[1] && r[0] >= r[2] ? 0 : r[1] >= r[2] ? 1 : 2;
    b.ch = ch;
    b.score = r[ch] * Math.sqrt(b.end - b.start);
  };
  range(boxes[0]);
  while (boxes.length < maxColors) {
    let bi = -1, best = 0;
    for (let i = 0; i < boxes.length; i++) {
      if (boxes[i].end - boxes[i].start > 1 && boxes[i].score > best) { best = boxes[i].score; bi = i; }
    }
    if (bi < 0) break;
    const b = boxes[bi];
    const ch = b.ch;
    const sub = idx.subarray(b.start, b.end);
    sub.sort((a, c) => samples[a * 3 + ch] - samples[c * 3 + ch]);
    const mid = b.start + ((b.end - b.start) >> 1);
    const a = { start: b.start, end: mid }, c = { start: mid, end: b.end };
    range(a); range(c);
    boxes.splice(bi, 1, a, c);
  }
  return boxes.map((b) => {
    let r = 0, g = 0, bl = 0;
    for (let k = b.start; k < b.end; k++) {
      const o = idx[k] * 3;
      r += samples[o]; g += samples[o + 1]; bl += samples[o + 2];
    }
    const m = b.end - b.start || 1;
    return [Math.round(r / m), Math.round(g / m), Math.round(bl / m)];
  });
}

// Maps pixels to the nearest palette colour, caching the answer for every exact colour
function makeMapper(palette) {
  const lut = new Int16Array(1 << 24).fill(-1);
  const pr = palette.map((p) => p[0]), pg = palette.map((p) => p[1]), pb = palette.map((p) => p[2]);
  const len = palette.length;
  return (data, out) => {
    for (let i = 0, j = 0; i < data.length; i += 4, j++) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const key = (r << 16) | (g << 8) | b;
      let best = lut[key];
      if (best < 0) {
        let bd = Infinity;
        for (let k = 0; k < len; k++) {
          const dr = r - pr[k], dg = g - pg[k], db = b - pb[k];
          const d = dr * dr * 2 + dg * dg * 4 + db * db * 3;
          if (d < bd) { bd = d; best = k; }
        }
        lut[key] = best;
      }
      out[j] = best;
    }
    return out;
  };
}

/**
 * renderFrame(i) must draw frame i and return a canvas of the output size.
 * A first pass samples evenly spaced frames to build one shared palette, so colours
 * don't flicker between frames. Frames are then rendered and encoded one at a time,
 * which keeps memory low even for large or long GIFs.
 */
export async function encodeGif({ frameCount, width, height, delay, renderFrame, useDither, onProgress, isCancelled }) {
  const grab = (i) => {
    const canvas = renderFrame(i);
    const data = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, width, height).data;
    if (useDither) dither(data, width, 6);
    return data;
  };
  const yieldToBrowser = () => new Promise((r) => setTimeout(r, 0));

  onProgress(0, 'Building color palette');
  const samples = Math.min(frameCount, 12);
  const stride = 5; // keep every 5th pixel of each sampled frame
  const pxPerFrame = Math.floor((width * height) / stride);
  const sample = new Uint8Array(samples * pxPerFrame * 3);
  let o = 0;
  for (let s = 0; s < samples; s++) {
    if (isCancelled()) return null;
    const f = grab(Math.floor((s * frameCount) / samples));
    for (let p = 0; p < pxPerFrame; p++) {
      const src = p * stride * 4;
      sample[o++] = f[src]; sample[o++] = f[src + 1]; sample[o++] = f[src + 2];
    }
    onProgress((0.08 * (s + 1)) / samples, 'Building color palette');
    await yieldToBrowser();
  }
  const palette = medianCut(sample, 256);
  while (palette.length < 2) palette.push([0, 0, 0]);
  const mapPixels = makeMapper(palette);
  onProgress(0.1, 'Rendering frames');
  await yieldToBrowser();

  const gif = GIFEncoder();
  const index = new Uint8Array(width * height);
  for (let i = 0; i < frameCount; i++) {
    if (isCancelled()) return null;
    mapPixels(grab(i), index);
    gif.writeFrame(index, width, height, { palette: i === 0 ? palette : undefined, delay, repeat: 0 });
    onProgress(0.1 + (0.9 * (i + 1)) / frameCount, 'Rendering frames');
    if (i % 2 === 0) await yieldToBrowser();
  }
  gif.finish();
  return new Blob([gif.bytes()], { type: 'image/gif' });
}
