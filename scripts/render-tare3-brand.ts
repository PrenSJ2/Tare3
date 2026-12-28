#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- a one-shot asset renderer with no Effect runtime
// Renders every Tare3 raster that Icon Composer does not export (`vp run icons:export` covers the
// iOS, universal, web and Windows icons). The sources are the hand-authored SVGs in assets/tare3.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import sharp from "sharp";

import { encodePngIco } from "./lib/icon-export.ts";

const root = NodePath.resolve(import.meta.dirname, "..");
const at = (relativePath: string) => NodePath.join(root, relativePath);

const NAVY = "#0F172A";
const TEAL = "#14B8A6";
const WHITE = "#FFFFFF";
const VARIANT_BACKGROUNDS = { dev: "#1E3A5F", nightly: "#1E1B4B", prod: NAVY } as const;
const MAC_ICON_PATHS = {
  dev: "assets/dev/blueprint-macos-1024.png",
  nightly: "assets/nightly/nightly-macos-1024.png",
  prod: "assets/prod/black-macos-1024.png",
} as const;

const markSource = await NodeFSP.readFile(at("assets/tare3/mark.svg"), "utf8");
const wordmarkSource = await NodeFSP.readFile(at("assets/tare3/wordmark.svg"), "utf8");
// The mark's square viewBox, in the 1024 drawing it was traced from.
const MARK_VIEW = { x: 180, y: 90, size: 780 };
const markBody = markSource.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");

// The wordmark's box: 444 × 172, starting 38 down in its own drawing.
const WORDMARK_VIEW = { y: 38, width: 444, height: 172 };
const wordmarkBody = wordmarkSource.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");

/** The tare³ wordmark `fraction` of the canvas wide, centered, its letters in `letters`. */
const wordmarkOnCanvas = (input: {
  readonly width: number;
  readonly height?: number;
  readonly fraction: number;
  readonly letters: string;
  readonly background?: string;
}) => {
  const height = input.height ?? input.width;
  const scale = (input.width * input.fraction) / WORDMARK_VIEW.width;
  const tx = (input.width - WORDMARK_VIEW.width * scale) / 2;
  const ty = (height - WORDMARK_VIEW.height * scale) / 2 - WORDMARK_VIEW.y * scale;
  const background = input.background
    ? `<rect width="${input.width}" height="${height}" fill="${input.background}"/>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${input.width}" height="${height}" viewBox="0 0 ${input.width} ${height}" fill="none">${background}<g fill="none" transform="translate(${tx.toFixed(3)} ${ty.toFixed(3)}) scale(${scale.toFixed(5)})">${wordmarkBody.replaceAll(NAVY, input.letters)}</g></svg>`;
};

const recolor = (body: string, colors: { readonly t: string; readonly dots: string }) =>
  body.replaceAll(TEAL, colors.t).replaceAll(WHITE, colors.dots);

/** The mark scaled into `fraction` of a square canvas, centered. */
const markOnCanvas = (input: {
  readonly size: number;
  readonly fraction: number;
  readonly colors?: { readonly t: string; readonly dots: string };
  readonly background?: string;
  readonly offsetY?: number;
}) => {
  const scale = (input.size * input.fraction) / MARK_VIEW.size;
  const inset = (input.size - MARK_VIEW.size * scale) / 2;
  const tx = inset - MARK_VIEW.x * scale;
  const ty = inset - MARK_VIEW.y * scale + (input.offsetY ?? 0);
  const body = input.colors ? recolor(markBody, input.colors) : markBody;
  const background = input.background
    ? `<rect width="${input.size}" height="${input.size}" fill="${input.background}"/>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${input.size}" height="${input.size}" viewBox="0 0 ${input.size} ${input.size}" fill="none">${background}<g transform="translate(${tx.toFixed(3)} ${ty.toFixed(3)}) scale(${scale.toFixed(5)})">${body}</g></svg>`;
};

const png = (svg: string, width: number, height = width) =>
  sharp(Buffer.from(svg), { density: 300 }).resize(width, height).png().toBuffer();

const write = async (relativePath: string, contents: Buffer | string) => {
  await NodeFSP.mkdir(NodePath.dirname(at(relativePath)), { recursive: true });
  await NodeFSP.writeFile(at(relativePath), contents);
  console.log(`wrote ${relativePath}`);
};

// macOS (pre-Tahoe): an 824pt rounded body inset 100pt, with a soft shadow in the margin.
for (const [variant, background] of Object.entries(VARIANT_BACKGROUNDS)) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
    <defs><filter id="s" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="14"/></filter></defs>
    <rect x="100" y="112" width="824" height="824" rx="185" fill="#000" opacity="0.35" filter="url(#s)"/>
    <rect x="100" y="100" width="824" height="824" rx="185" fill="${background}"/>
    <g transform="translate(100 100)">${wordmarkOnCanvas({ width: 824, fraction: 0.7, letters: WHITE }).replace(/^<svg[^>]*>|<\/svg>$/g, "")}</g>
  </svg>`;
  await write(MAC_ICON_PATHS[variant as keyof typeof MAC_ICON_PATHS], await png(svg, 1024));
}

// Android adaptive icons keep the wordmark inside the central 66% safe zone of a 108dp canvas.
const ANDROID = 432;
await write(
  "apps/mobile/assets/android-icon-foreground.png",
  await png(wordmarkOnCanvas({ width: ANDROID, fraction: 0.56, letters: WHITE }), ANDROID),
);
await write(
  "apps/mobile/assets/android-icon-mark.png",
  await png(
    markOnCanvas({ size: ANDROID, fraction: 0.5, colors: { t: WHITE, dots: WHITE } }),
    ANDROID,
  ),
);
for (const variant of ["dev", "nightly"] as const) {
  await write(
    `apps/mobile/assets/android-icon-background-${variant}.png`,
    await png(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${ANDROID}" height="${ANDROID}"><rect width="100%" height="100%" fill="${VARIANT_BACKGROUNDS[variant]}"/></svg>`,
      ANDROID,
    ),
  );
}
await write(
  "apps/mobile/assets/android-notification-icon.png",
  await png(markOnCanvas({ size: 96, fraction: 0.86, colors: { t: WHITE, dots: WHITE } }), 96),
);

// The widget asset catalog renders this as a template image, so one solid color is enough.
await write(
  "apps/mobile/assets/widget/T3Mark.svg",
  `<svg width="${MARK_VIEW.size}" height="${MARK_VIEW.size}" viewBox="${MARK_VIEW.x} ${MARK_VIEW.y} ${MARK_VIEW.size} ${MARK_VIEW.size}" fill="none" xmlns="http://www.w3.org/2000/svg">${recolor(markBody, { t: "#000000", dots: "#000000" })}</svg>\n`,
);

// Apple Watch: one opaque 1024 icon the system masks to a circle, so the wordmark keeps clear of the rim.
await write(
  "apps/mobile/watch/TareWatch/Assets.xcassets/AppIcon.appiconset/icon-1024.png",
  await sharp(
    await png(
      wordmarkOnCanvas({ width: 1024, fraction: 0.62, letters: WHITE, background: NAVY }),
      1024,
    ),
  )
    .removeAlpha()
    .png()
    .toBuffer(),
);
await write("apps/mobile/watch/TareWatch/Assets.xcassets/TareMark.imageset/mark.svg", markSource);

// Welcome art: 640 × 380 illustration units at 3×. Frame 0 (the launch splash) draws the horizon
// at 0.28 opacity, the mark and the spark; see packages/client-runtime/src/welcomeMotion.ts.
const UNIT = 3;
const horizonSvg = (scheme: "dark" | "light") => {
  const dark = scheme === "dark";
  const sky = dark ? NAVY : "#F8FAFC";
  const planet = dark ? "#0B1120" : "#E2E8F0";
  const rim = dark ? TEAL : "#0D9488";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1140" viewBox="0 0 640 380">
    <defs>
      <radialGradient id="glow" cx="320" cy="250" r="330" gradientUnits="userSpaceOnUse">
        <stop stop-color="${rim}" stop-opacity="${dark ? 0.35 : 0.18}"/>
        <stop offset="1" stop-color="${rim}" stop-opacity="0"/>
      </radialGradient>
      <filter id="blur"><feGaussianBlur stdDeviation="3"/></filter>
    </defs>
    <rect width="640" height="380" fill="${dark ? "#020617" : "#FFFFFF"}"/>
    <rect width="640" height="380" fill="${sky}" opacity="0.55"/>
    <rect width="640" height="380" fill="url(#glow)"/>
    <circle cx="320" cy="826" r="598" fill="${planet}"/>
    <circle cx="320" cy="826" r="598" stroke="${rim}" stroke-width="4" opacity="0.5" filter="url(#blur)" fill="none"/>
    <circle cx="320" cy="826" r="598" stroke="${rim}" stroke-width="1.2" fill="none"/>
  </svg>`;
};
const welcomeMark = (scheme: "dark" | "light") =>
  wordmarkOnCanvas({
    width: 420,
    height: 324,
    fraction: 0.94,
    letters: scheme === "dark" ? WHITE : NAVY,
  });

for (const scheme of ["dark", "light"] as const) {
  const dir =
    scheme === "dark"
      ? "apps/mobile/assets/welcome-motion"
      : "apps/mobile/assets/welcome-motion/light";
  const horizon = await sharp(Buffer.from(horizonSvg(scheme)))
    .jpeg({ quality: 90 })
    .toBuffer();
  const mark = await png(welcomeMark(scheme), 420, 324);
  await write(`${dir}/horizon.jpg`, horizon);
  await write(`${dir}/mark.png`, mark);

  const spark = await NodeFSP.readFile(at(`${dir}/spark.png`));
  const sparkWidth = Math.round(128 * 0.7 * UNIT);
  const sparkHeight = 44 * UNIT;
  const sparkImage = await sharp(spark).resize(sparkWidth, sparkHeight).png().toBuffer();
  const rise = 32;
  const sparkY = 826 - Math.sqrt(598 ** 2 - (205 - 320) ** 2) + rise;
  const fadedHorizon = await sharp(horizon).ensureAlpha(0.28).png().toBuffer();
  const splash = await sharp({
    create: {
      width: 1920,
      height: 1140,
      channels: 4,
      background: scheme === "dark" ? "#000000" : "#FFFFFF",
    },
  })
    .composite([
      { input: fadedHorizon, left: 0, top: rise * UNIT },
      {
        input: sparkImage,
        left: Math.round(205 * UNIT - sparkWidth / 2),
        top: Math.round(sparkY * UNIT - sparkHeight / 2),
      },
      { input: mark, left: (320 - 70) * UNIT, top: (136 + rise - 54) * UNIT },
    ])
    .png()
    .toBuffer();
  await write(`apps/mobile/assets/splash/welcome-${scheme}.png`, splash);
}

// Docs and marketing sites.
const iconSvg = await NodeFSP.readFile(at("assets/tare3/icon.svg"), "utf8");
const icoFrom = async (sizes: ReadonlyArray<number>) =>
  encodePngIco(
    await Promise.all(sizes.map(async (size) => ({ size, contents: await png(iconSvg, size) }))),
  );
await write("apps/docs/public/favicon.ico", await icoFrom([16, 32, 48]));
await write("apps/docs/public/apple-touch-icon.png", await png(iconSvg, 180));
await write(
  "apps/docs/public/logo.svg",
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${MARK_VIEW.x} ${MARK_VIEW.y} ${MARK_VIEW.size} ${MARK_VIEW.size}" fill="none">${recolor(markBody, { t: "currentColor", dots: "currentColor" })}</svg>\n`,
);
await write("apps/marketing/public/favicon.ico", await icoFrom([16, 32, 48]));
await write("apps/marketing/public/favicon-16x16.png", await png(iconSvg, 16));
await write("apps/marketing/public/favicon-32x32.png", await png(iconSvg, 32));
await write("apps/marketing/public/apple-touch-icon.png", await png(iconSvg, 180));
for (const [file, background] of [
  ["icon.webp", NAVY],
  ["icon-nightly.webp", VARIANT_BACKGROUNDS.nightly],
] as const) {
  const { width } = await sharp(at(`apps/marketing/src/assets/${file}`)).metadata();
  await write(
    `apps/marketing/src/assets/${file}`,
    await sharp(Buffer.from(iconSvg.replace(`fill="${NAVY}"`, `fill="${background}"`)), {
      density: 300,
    })
      .resize(width, width)
      .webp({ quality: 92 })
      .toBuffer(),
  );
}

// Previews of the wordmark for READMEs and stores.
await write(
  "assets/tare3/wordmark.png",
  await sharp(Buffer.from(wordmarkSource), { density: 600 }).resize(1332).png().toBuffer(),
);
await write("assets/tare3/icon.png", await png(iconSvg, 1024));
