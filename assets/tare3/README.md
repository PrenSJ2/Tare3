# Tare3 brand sources

- `icon.svg`: the app icon, the tare³ wordmark in white with a teal raised 3, on navy #0F172A. The Icon Composer projects carry the same wordmark as their one layer.
- `mark.svg`: t³ (a teal lowercase t with a raised white 3) on a transparent square, for icon-sized slots: the in-app marks, the Android monochrome and notification icons, and the widgets.
- `wordmark.svg`: tare³, navy lowercase letters with a raised teal 3.
- `icon.png`, `wordmark.png`: renders of the above for READMEs and listings.
- `icon-source-1024.png`, `wordmark-source.png`: the raster directions the SVGs were hand-traced from (generated with Gemini 3 Pro Image, chosen 2026-12-21). For the wordmark, only the lettering was used, not the tile beside it.

The in-app marks (`apps/web/src/components/Tare3Brand.tsx`, `apps/mobile/src/components/Tare3Brand.tsx`) repeat these shapes; keep them in sync. `vp run icons:export` and `vp run icons:export:tare3` render every shipped icon from these files (see `../README.md`).

None of T3 Code's logos, icons or trade dress are used. Tare3 is an unofficial fork based on the T3 Code source code.
