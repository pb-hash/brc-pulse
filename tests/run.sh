#!/bin/sh
# Runs every BRC Pulse page check. Needs BRC Post next to this folder (../brc-post), with its
# test fixtures built (npm test there), because Pulse's kit and fixtures come from BRC Post.
set -e
POST=../brc-post
(cd $POST && node test/pulse-fixture.mjs && node test/giveaway-fixture.mjs && node tools/build-pulse-kit.mjs)
cmp $POST/dist/brc-kit.js vendor/brc-kit.js || { echo "vendor/brc-kit.js is out of date: copy $POST/dist/brc-kit.js"; exit 1; }
mkdir -p build-test
python3 build.py history.json --official $POST/build/pulse-official.json --releases $POST/build/pulse-releases > /dev/null && cp dist/brc-pulse.html build-test/stamps.html
python3 tests/stamp_page_test.py build-test/stamps.html $POST/build/pulse-fixture.json build-test
for v in open open-nolaunch drawn drawn-nocommit drawn-late drawn-moved; do
  python3 build.py history.json --official $POST/build/giveaway-official.json --giveaway $POST/build/giveaway-$v.json > /dev/null || exit 1; cp dist/brc-pulse.html build-test/gv-$v.html
done
python3 build.py history.json --official $POST/build/giveaway-official.json --giveaway $POST/build/giveaway-drawn.json --releases $POST/build/giveaway-releases > /dev/null || exit 1; cp dist/brc-pulse.html build-test/gv-drawn-rel.html
# After the payout: the drawn fixture plus a recorded payout, to the drawn winner and to some other address.
python3 tests/paid_fixture.py $POST/build/giveaway-drawn.json $POST/build/giveaway-fixture.json build-test
for v in paid paid-wrong; do
  python3 build.py history.json --official $POST/build/giveaway-official.json --giveaway build-test/giveaway-$v.json > /dev/null || exit 1; cp dist/brc-pulse.html build-test/gv-$v.html
done
python3 tests/giveaway_page_test.py build-test/gv-open.html build-test/gv-drawn.html $POST/build/giveaway-chain.json $POST/build/giveaway-fixture.json $POST/build/seal-core.mjs build-test build-test/gv-drawn-nocommit.html build-test/gv-drawn-late.html build-test/gv-open-nolaunch.html build-test/gv-drawn-moved.html build-test/gv-drawn-rel.html build-test/gv-paid.html build-test/gv-paid-wrong.html
python3 tests/i18n_page_test.py build-test/stamps.html build-test/gv-open.html $POST/build/seal-core.mjs build-test/i18n
# Search, blocks, waiting payments, saved addresses, alerts: needs the chain archive and its index (tools/).
if [ -d archive ] && [ -f _site/a/top.json ]; then
  python3 build.py history.json --tops _site/a/top.json > /dev/null && cp dist/brc-pulse.html build-test/more.html
  python3 tests/more_page_test.py build-test/more.html archive _site/a build-test/more
else echo "SKIPPED tests/more_page_test.py: run tools/fetch_archive.py archive and tools/accounts.py archive _site/a first"; fi
git checkout -q dist   # test builds never replace the published page
