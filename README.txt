BRC Pulse
=========

BrowserCoin, beat by beat. A live dashboard for the BrowserCoin (BRC) network.

BRC Pulse is a single web page, dist/brc-pulse.html. It reads the public
BrowserCoin helper servers straight from your browser. There is no server of
ours, no account, no cookies and no analytics.

Use it online:  https://pb-hash.github.io/brc-pulse/
Or download it: dist/brc-pulse.html, save it, and open the saved file. It
                connects and runs live from your desktop too.
English / 中文: the button in the top bar switches the page to Simplified Chinese.
It changes only the words shown, never keys, addresses, codes or what you type.

BRC Works: Vault (https://pb-hash.github.io/brc-vault/) · Post
(https://brc-post.github.io/) · Pulse.
Independent tools by pb-hash. Not part of the official BrowserCoin project.

What it shows
-------------
- The latest block, who found it, and a live timer against the 2:30 target.
  The logo's frame is the timer, and its pulse redraws on every new block.
- Who is finding blocks over 24 h or 6 h, with the 50% majority line. A miner
  or pool past half could rewrite recent history, so this is the number to
  watch.
- The last 144 blocks as a heartbeat strip, plus the 8 most recent blocks.
- Estimated value: what one BRC costs to make, compared with Bitcoin, in sats
  and dollars, with a daily chart since the Sandglass fork (see below).
- A mining calculator: your share, expected BRC per day, its estimated value,
  and solo odds at the current network hashrate.
- The pools, with fees and payouts, and each pool's 24 h share where its
  payout address is confirmed from the pool's own public stats.
- Helper server status, including the likely cause of the app's
  "1/2 helper server" message.
- History since launch from the full chain archive: concentration, hashrate
  and miners per day.
- Supply, burned coins, script locks and the countdown to the first halving.

- Search, and a page for every block (#block=123456) and payment
  (#block=123456&p=7).
- Payments waiting for a block, the last 7 days against the 7 before, who holds
  BRC, and the chain's records.
- Is my app in sync? Compares the block your app shows with the network.
- Alerts while the page is open, if you turn them on.

Check it
--------
https://pb-hash.github.io/brc-pulse/#stamp checks proof straight from the
chain, in your browser: postmark receipts of files, messages signed on the
chain and mailbox links made in BRC Post, and whether a BRC Works file you were
given is a genuine release. Nothing you check is uploaded.

My BRC
------
Paste any address (https://pb-hash.github.io/brc-pulse/#my) to see its
balance and its estimated value, the blocks it found and its 30-day mining,
who pays it (pool payouts), and its recent transfers. Click any miner name on
the dashboard to look it up.

- Balances come from replaying the whole chain with BrowserCoin's own rules
  (tools/accounts.py, following src/chain/state.ts): transfers, script locks
  and redeems, and 50 BRC plus fees per block found. The replay checks every
  nonce, never lets a balance go negative, and confirms that all balances plus
  locked coins equal exactly 50 BRC times the blocks mined.
- The page then applies every newer block itself, fetched from the helper
  servers, so the balance is current to the latest block.
- Your address never leaves your browser in full: the index is split into
  small files by the first three characters of the address, and the page finds
  yours on your device. It is remembered on your device only, until you click
  Forget. Saved addresses and their names are kept the same way.
- What the site's host (GitHub) can see: which small files you fetch. There are
  about as many files as addresses, so a file nearly names the address, and
  fetching the files for several saved addresses together suggests they belong
  to the same person. Names never leave your browser.

Estimated value
---------------
BRC has no exchange, so Pulse estimates its value from what it costs to make:
- Every block's difficulty gives the hashes it took, on average. Over the
  last 24 hours that is about 1.7 million hashes per new BRC (Nov 7, 2026).
- A Sandglass hash takes about 0.05 joules on today's mining hardware: about
  0.03 on server processors, up to 0.10 on graphics cards (Sandglass
  benchmarks: RTX 5090 2,464 H/s at 262 W, H100 2,097 H/s at 157 W).
- Bitcoin's difficulty gives the hashes per new bitcoin, at about 20 joules
  per trillion hashes across its mining machines (18 to 25).
- Energy per BRC divided by energy per bitcoin is the value in bitcoin; times
  Bitcoin's price, in dollars. The range uses the low and high ends of both
  energy figures. Only the newly minted reward counts, not fees.
The constants are E_BRC and E_BTC in src/template.html. The chart starts at
the Sandglass fork (Jul 22, 2026); the hash before it isn't described by these
figures.

How it gets its data
--------------------
- Live: every 6 seconds the page asks the most up-to-date helper server that
  agrees with the others (api1/api2.browsercoin.org, api1.cryptec.tech,
  api1.taitech.eu) for new blocks; speed only breaks ties. It leaves a helper
  that falls behind and re-checks all helpers every minute. Block headers are decoded in
  the page. Hashrate is the expected work behind each block's difficulty,
  divided by elapsed time.
- Snapshot: each build embeds the last 800 blocks and a daily history replayed
  from the chain archive (github.com/swompythesecond/browsercoin-archive), so
  the page shows real data before it connects. If it can't reach the network
  at all, it replays the last 20 real blocks at 20x speed and says so.
- Bitcoin figures: Bitcoin's price, difficulty and block reward, and a daily
  history since Jul 22, from mempool.space's public API, fetched by the build
  (tools/btc.py) and built into the page. Your browser never contacts
  mempool.space. If it can't be reached, the build uses data/btc.json and the
  page says how old the figures are.
- A GitHub Action (.github/workflows/pages.yml) rebuilds and publishes the
  site every hour: snapshot, history, Bitcoin figures and the My BRC index. Nothing is
  committed; GitHub Pages serves the workflow's output.

Privacy
-------
The published page carries a Content-Security-Policy: only its own script
runs (pinned by SHA-256), fonts are embedded in the page, and it can connect
only to the four helper servers above and to this site (for the My BRC
index). It loads nothing from anywhere else.

Verify your copy
----------------
dist/SHA256.txt holds the SHA-256 of dist/brc-pulse.html:
    shasum -a 256 dist/brc-pulse.html
The hash changes whenever the page is rebuilt, because the embedded snapshot
does. The copy in dist/ is updated with code changes; the hourly published
page has a fresher snapshot.

Build
-----
Python 3, no packages needed.
    python3 tools/fetch_archive.py archive          # chain archive, cached
    python3 tools/history.py archive history.json   # daily history
    python3 tools/accounts.py archive _site/a       # My BRC address index
    python3 tools/btc.py btc.json                   # Bitcoin figures (estimated value)
    python3 build.py history.json --site _site      # the site, plus dist/

Check the giveaway draw yourself
--------------------------------
tools/check_draw.py recomputes the block 100,000 giveaway winner without BRC
Pulse: Python 3, nothing to install. It downloads the published entry list,
checks it against the fingerprint signed on the chain, fetches drand's beacon
for the draw round from two relays run by different operators, and prints the
winner. Run it after Fri Nov 13, 2026, 18:00 UTC:
    python3 tools/check_draw.py
BRC Pulse also checks drand's signature cryptographically; this script instead
requires the two relays to agree, so it needs no crypto library.

Pool labels
-----------
Pool names are shown only where a payout address is confirmed from the pool's
own public stats (currently Cryptec Pool and Tabpool). Pool operators: post
your payout address in the BrowserCoin Discord or open an issue here, and it
will be added.

Brand
-----
brand/ holds the BRC Pulse mark (SVG and PNG, light, dark and app icon), the
social preview image and gen_logo.py, which draws the mark's geometry.

Credits and license
-------------------
Community project, not made by the BrowserCoin developers. MIT License, see
LICENSE. Fonts: Manrope (The Manrope Project Authors) and Geist / Geist Mono
(Vercel), SIL Open Font License 1.1, see fonts/.
