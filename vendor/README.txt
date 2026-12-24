brc-kit.js is BRC Seal code that BRC Pulse runs in the page:
- drand quicknet beacon checking (BLS12-381), so a stamp's "made after" moment and the giveaway draw
  don't depend on trusting a drand relay;
- the giveaway: sealing an entry to the giveaway mailbox, list fingerprints, and the draw;
- chain-signed messages and mailbox links: reading them, and the script their lock must hold.
It is built from BRC Seal's src/drand-core.js, src/giveaway-core.js, src/chain-core.js and src/seal-core.js with:  node tools/build-pulse-kit.mjs
(@noble/curves, @noble/hashes, @noble/ed25519, @noble/ciphers, @scure/bip39, @scure/base; MIT License.)

qrcode.js is qrcode-generator 1.5.2 by Kazuhiko Arase (MIT License), minified with:
  npx esbuild node_modules/qrcode-generator/qrcode.js --bundle --format=iife --global-name=BRCQR --minify
It draws the QR code of an address in My BRC. "QR Code" is a trademark of DENSO WAVE INCORPORATED.
