# Tare3 brand sources

- `icon.svg`: the app icon, t³ (a lowercase t whose crossbar fans out into three branches ending in dots, with a raised 3): teal #14B8A6 t, white dots and 3, on navy #0F172A.
- `mark.svg`: the same mark on a transparent square, used by the Icon Composer projects, Android and the in-app marks.
- `wordmark.svg`: tare³, navy lowercase letters with a raised teal 3.
- `icon.png`, `wordmark.png`: renders of the above for READMEs and listings.
- `icon-source-1024.png`, `wordmark-source.png`: the raster directions the SVGs were hand-traced from (generated with Gemini 3 Pro Image, chosen 2026-12-21). For the wordmark, only the lettering was used, not the tile beside it.

The in-app marks (`apps/web/src/components/Tare3Brand.tsx`, `apps/mobile/src/components/Tare3Brand.tsx`) repeat these shapes; keep them in sync. `vp run icons:export` and `vp run icons:export:tare3` render every shipped icon from these files (see `../README.md`).

None of T3 Code's logos, icons or trade dress are used. Tare3 is an unofficial fork based on the T3 Code source code.
