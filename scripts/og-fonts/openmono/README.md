# OpenMono TTFs for the Open Graph cards

`scripts/build-og-images.ts` renders SVGs through sharp and librsvg, which find
fonts through fontconfig rather than CSS. These TTFs are the same faces the site
serves as WOFF2 from `../../../static/fonts/openmono/`:

- `OpenMono-Regular.ttf` from `OpenMono-Regular.woff2`
- `OpenMono-SemiBold.ttf` from `OpenMono-SemiBold.woff2`
- `OpenMono-Bold.ttf` from `OpenMono-Bold.woff2`

Regenerate with `woff2_decompress <file>.woff2` (the `woff2` package, for
example Debian's `woff2_decompress`) and move the resulting `.ttf` here. The
build writes a temporary fontconfig file that points at this directory and
checks with `fc-match` that OpenMono resolves to these files before rendering.

The typeface is licensed under the SIL Open Font License 1.1; see `OFL.txt`
beside this file.
