# Attachment runtime notices

The exact browser and server dependency versions and registry integrity hashes are recorded in `package-lock.json`. Nori uses Microsoft's Monaco Editor (MIT), Mozilla's PDF.js (Apache-2.0, with separately licensed bundled data), sharp and libvips, `libheif-js`, yauzl, saxes, and the pinned audiojs codec modules. Browser notices are in `licenses/` and alongside PDF.js cmap, font, ICC and WASM assets. Runtime packages retain their own license and notice files in `node_modules/`.

The HEIF decoder is distributed as a separate, replaceable LGPL-3.0 library, `node_modules/libheif-js`. Source and build tooling for the pinned npm package: https://github.com/catdad-experiments/libheif-js/tree/d8ec4bc3bc5bf8055975577bccbbc7e1d7313c2d .

The browser assets are bundled at build time and loaded as same-origin files. Conversion and extraction operate offline on local attachments.
