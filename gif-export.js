import { GIFEncoder, quantize, applyPalette } from 'gifenc';

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

// Ordered dithering spreads 256 colors across smooth shading so gradients band less.
function dither(data, width, strength = 10) {
  for (let y = 0, i = 0; y < data.length / 4 / width; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      const d = (BAYER4[(y & 3) * 4 + (x & 3)] / 16 - 0.5) * strength;
      data[i] = Math.max(0, Math.min(255, data[i] + d));
      data[i + 1] = Math.max(0, Math.min(255, data[i + 1] + d));
      data[i + 2] = Math.max(0, Math.min(255, data[i + 2] + d));
    }
  }
}

/**
 * renderFrame(i) must draw frame i and return a canvas of the output size.
 * A quick first pass samples evenly spaced frames to build one shared palette, so colors
 * don't flicker between frames. Frames are then rendered and encoded one at a time,
 * which keeps memory low even for large or long GIFs.
 */
export async function encodeGif({ frameCount, width, height, delay, renderFrame, useDither, onProgress, isCancelled }) {
  const grab = (i) => {
    const canvas = renderFrame(i);
    const data = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, width, height).data;
    if (useDither) dither(data, width);
    return data;
  };
  const yieldToBrowser = () => new Promise((r) => setTimeout(r, 0));

  onProgress(0, 'Building color palette');
  const samples = Math.min(frameCount, 12);
  const stride = 3; // keep every 3rd pixel of each sampled frame
  const pxPerFrame = Math.floor((width * height) / stride);
  const sample = new Uint8Array(samples * pxPerFrame * 4);
  let o = 0;
  for (let s = 0; s < samples; s++) {
    if (isCancelled()) return null;
    const f = grab(Math.floor((s * frameCount) / samples));
    for (let p = 0; p < pxPerFrame; p++) {
      const src = p * stride * 4;
      sample[o++] = f[src]; sample[o++] = f[src + 1]; sample[o++] = f[src + 2]; sample[o++] = 255;
    }
    onProgress((0.1 * (s + 1)) / samples, 'Building color palette');
    await yieldToBrowser();
  }
  const palette = quantize(sample, 256, { format: 'rgb565' });

  const gif = GIFEncoder();
  for (let i = 0; i < frameCount; i++) {
    if (isCancelled()) return null;
    const index = applyPalette(grab(i), palette, 'rgb565');
    gif.writeFrame(index, width, height, { palette: i === 0 ? palette : undefined, delay, repeat: 0 });
    onProgress(0.1 + (0.9 * (i + 1)) / frameCount, 'Rendering frames');
    if (i % 2 === 0) await yieldToBrowser();
  }
  gif.finish();
  return new Blob([gif.bytes()], { type: 'image/gif' });
}
