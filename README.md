# FitLink

**Share photo requirements, not photos.** Give your team one link for a headshot, badge or roster. Everyone opens it, crops a photo on their own device and downloads a JPG that fits the same pixel dimensions and file limit.

For example, a club needs **600 × 600 px, at most 200 KB**. Instead of explaining how to resize a phone photo, send a link ending in `#w=600&h=600&kb=200`. The link preselects those rules. It doesn't contain a photo, collect submissions or send files to the club.

**[Try FitLink in your browser](https://veki34715-create.github.io/FitLink/)** · [Open the 600 × 600 px club example](https://veki34715-create.github.io/FitLink/#w=600&h=600&kb=200)

## Try it locally

Download and extract the repository or clone it, then open a terminal in the folder containing `package.json`. With **Node.js 22 or 24** and npm:

```sh
npm run dev
```

Open [the editor](http://127.0.0.1:4173/) and choose **Try a sample**. Or open [the club example](http://127.0.0.1:4173/#w=600&h=600&kb=200) to see what a recipient sees. No install step, account, API key or backend is needed. Stop the preview with Ctrl+C.

**Local links only work on that device.** For a link other people can open, use [a hosted copy](#host-your-own-copy). Don't open `index.html` by double-clicking it: the app uses JavaScript modules served over HTTP or HTTPS.

## Use it

1. **Set requirements.** Enter the exact width, height and maximum file size. Select **Copy link** and send it in your usual channel. If clipboard access is blocked, copy the text in **Shareable link** manually.
2. **Fit a photo.** Open the link, choose or drop a photo, then drag to reposition it. You can also focus the preview and use the arrow keys. Adjust **Zoom** or select **Reset crop**. You can do this in the editor without making a link, too.
3. **Download JPG.** FitLink checks the encoded file's dimensions and byte count before offering it. Submit the downloaded file separately. Sending the link back only sends the settings. Use **Remove photo** (×) to clear the editor without losing the rules.

The rules from a link are locked against accidental edits, not tamper-proof. **Edit rules** changes the local settings. A receiving form should still validate submissions.

| Setting | Accepted values |
| --- | --- |
| Source | JPEG, PNG or WebP, up to 20 MiB, 40 megapixels and 32,768 pixels per side |
| Output | One JPEG, 1–4,096 pixels per side, up to 12 megapixels total |
| File limit | 1–10,000 KB, where 1 KB = 1,000 bytes |
| Crop | Fixed aspect ratio, 1×–4× zoom, white background for transparent areas |

FitLink changes JPEG quality rather than quietly reducing the requested dimensions. If the limit is impossible, choose a simpler photo or ask for a different limit. A small original can look soft when enlarged. If your phone saves HEIC files, export a JPEG first. FitLink doesn't check face position, lighting or any other ID-photo policy.

## Host your own copy

```sh
npm run build
```

Serve the **contents of `dist/`** on a trusted HTTPS static host. The five files use relative paths, including under project subdirectories such as `/FitLink/`. Serve `.mjs` as JavaScript (`text/javascript`), keep the trailing slash on the directory URL and open that URL before copying links. No rewrite rules, secrets or server-side code are needed. The development server listens only on `127.0.0.1`.

The app reads and re-encodes files in the browser. It has no upload route, third-party scripts, analytics or photo database. The shared fragment holds three integers; it isn't sent in the HTTP request, but anyone with the link can see it. As with any website, the host receives normal page requests and controls the files it serves. Use a copy you trust. Cropping isn't anonymization: look at the finished photo before sharing it.

## Test and contribute

Only the browser tests require a development dependency. From a clean checkout:

```sh
npm ci
npx playwright install chromium --only-shell
npm run check
```

On Linux, use `npx playwright install --with-deps chromium --only-shell` if system libraries are missing. To use an existing compatible Chromium binary, set `CHROMIUM_PATH` to its absolute path instead of downloading one.

- `npm test`: dependency-free tests of link parsing, crop geometry, input limits and encoder error handling.
- `npm run test:browser`: builds the static site and runs Chromium against a loopback project subdirectory. Tests generate their own images, inspect downloaded JPGs and watch for unexpected network requests.
- `npm run check`: both suites.

Please use synthetic images in bug reports and tests, not personal photos. Include the browser, dimensions, file limit and steps to reproduce.

[MIT license](LICENSE)
