# STL to GIF

A browser tool that turns STL files into rotating turntable GIFs. Upload a part or an assembly, color and finish each part, preview it live, and download the GIF. Everything runs on your computer in the browser, so files are never uploaded anywhere.

## Features

- Upload one STL or several at once (drag and drop works too)
- Assemblies are detected two ways: each uploaded file becomes a part, and each file can also be split into separate parts wherever the geometry doesn't touch
- Click a part in the preview, or pick it from the list, to change it on its own
- 16-color palette plus a custom color picker
- Material presets: matte, glossy and translucent plastic, rubber, steel, brushed aluminum, chrome, brass, copper, glass and wood
- Per-part opacity and show/hide
- Move a selected part left/right, up/down and back/forward, with an adjustable step
- Rotate a selected part, or the whole model, on all three axes, with optional 5° snapping
- Rotation speed slider (RPM) and clockwise or counterclockwise direction
- Light, dark, or match-device background, any color you pick, or your own image
- GIF size from 320 to 1080 px, frame rates from 14 to 50 fps, optional dithering
- Preview of the finished GIF before you download it

## Put it on GitHub Pages

1. Create a new public repository on GitHub (for example `stl-to-gif`).
2. Unzip the download, open the `stl-to-gif` folder, and upload everything inside it to the repository root. GitHub's web uploader doesn't unpack zip files, so upload the files and folders, not the zip.
3. In the repository, go to **Settings → Pages**.
4. Under **Build and deployment**, set **Source** to **Deploy from a branch**, choose the `main` branch and the `/ (root)` folder, then select **Save**.
5. After a minute or two, the site is live at `https://YOUR-USERNAME.github.io/stl-to-gif/`.

## Run it on your own computer

Browsers block JavaScript modules opened straight from a file, so serve the folder with any local web server. With Python installed:

```
cd stl-to-gif
python -m http.server 8000
```

Then open http://localhost:8000. An internet connection is needed the first time, because three.js and the GIF encoder load from the jsDelivr CDN.

## How to use it

1. Select **Upload STL files**, drop files onto the preview, or try **Load sample lock**.
2. If the model lies on its side, switch **Up direction** between Z up and Y up.
3. Pick **All parts** or a single part, then choose a color, material and opacity.
4. To reposition a part, select it and use **Move** and **Rotate**. With **All parts** selected, **Rotate** turns the whole model, which is handy for standing it up the way you want.
5. Set the speed and direction. The outline in the preview shows the square area the GIF captures. A background image fills that square. Orbit and zoom until the framing looks right.
6. Choose a size and frame rate, select **Create GIF**, check the result, and select **Download GIF**.

## Notes and limits

**Part detection.** STL files store triangles only, with no part names or assembly structure. With splitting on, any group of triangles that doesn't touch the rest becomes its own part. Parts that share faces or are fused together stay as one piece, and a part with a sealed internal cavity may split into an inner and outer shell. For exact parts, export the assembly from your CAD tool as one STL per component and upload them together, or turn splitting off. Tiny loose fragments are grouped into a single "small fragments" part.

**GIF format.** A GIF holds at most 256 colors, so smooth shading on metal can band a little; dithering helps. GIFs have no partial transparency either, so glass and translucent plastic are blended with the background color in the exported file rather than being see-through. Frame timing is stored in steps of 10 ms, which is why the frame rates are fixed values.

**Moving parts.** Moves are in millimetres (strictly, whatever unit the STL was saved in) along the model's own left/right, up/down and back/forward directions. Select **Reset view** to re-centre the spin and camera after big moves.

**File size.** Slow speeds at high frame rates make long loops with many frames. The panel shows the frame count before you export; raise the speed or lower the frame rate to keep files small.

## Files

```
index.html            page layout
css/style.css         styles, including light and dark themes
js/app.js             viewer, controls and part selection
js/splitter.js        splits a mesh into connected parts
js/materials.js       color palette and material presets
js/gif-export.js      renders frames and encodes the GIF
examples/             sample lock, two STL parts
fonts/                Hanken Grotesk (OFL)
images/               favicon and link preview
```

## Credits

Built with [three.js](https://threejs.org) (MIT) and [gifenc](https://github.com/mattdesl/gifenc) (MIT).

## License

MIT
