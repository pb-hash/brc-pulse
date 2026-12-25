#!/usr/bin/env python3
"""Checks search, block pages, waiting payments, saved addresses, alerts, holders and the chain check.

    python3 tests/more_page_test.py build-test/more.html archive _site/a build-test/more

Needs the chain archive (tools/fetch_archive.py) and its index (tools/accounts.py). The helper servers are
played by this test from the archive's own blocks, so nothing here depends on the network.
"""
import base64, hashlib, json, os, re, sys, time
from playwright.sync_api import sync_playwright, expect

page_html, archive, index, out = open(sys.argv[1]).read(), sys.argv[2], sys.argv[3], sys.argv[4]
os.makedirs(out, exist_ok=True)
SITE = 'https://pb-hash.github.io/brc-pulse/'
CRYPTEC = 'ff811ae0d83c0bde47bc10db95d1e869641d897975c1fe7fc61884efa6d5c698'
raw = {}
for f in sorted(x for x in os.listdir(archive) if x[0].isdigit() and x.endswith('.json')):
    for b in json.load(open(os.path.join(archive, f)))['blocks']:
        raw[int(b[:8], 16)] = b
TIP = max(raw) - 5                       # the test releases the last blocks itself
IDX = json.load(open(os.path.join(index, 'top.json')))['h']
# The page's built-in snapshot is swapped for one that ends where the played helpers do (and the CSP's script hash with it).
m = re.search(r'const SNAP = (\{.*?\});\n', page_html); snap = json.loads(m.group(1)); miners, rows = [], []
for h in range(TIP - 799, TIP + 1):
    b = raw[h]
    if b[232:296] not in miners: miners.append(b[232:296])
    rows.append([h, int(b[200:216], 16), int(b[216:224], 16), miners.index(b[232:296]), int(b[296:304], 16)])
snap.update(tip=TIP, at=rows[-1][1] * 1000 + 30000, miners=miners, rows=rows)
sha = lambda t: base64.b64encode(hashlib.sha256(re.search(r'<script>(.*?)</script>', t, re.S).group(1).encode()).digest()).decode()
was = sha(page_html); page_html = page_html[:m.start(1)] + json.dumps(snap, separators=(',', ':')) + page_html[m.end(1):]; page_html = page_html.replace(was, sha(page_html))
bid = lambda h: hashlib.sha256(bytes.fromhex(raw[h][:296])).hexdigest()
state = dict(tip=TIP, mempool=[], fork=False, down=set())
passed = 0


def ok(what):
    global passed
    passed += 1
    print('ok -', what)


def txs_of(h):
    b, n, p, t = raw[h], int(raw[h][296:304], 16), 304, []
    while len(t) < n and b[p:p + 8] == 'c01dfeed':
        t.append(b[p:p + 304]); p += 304
    return t


def helper(route):
    u = route.request.url; host = u.split('/')[2]; path = u.split(host, 1)[1]
    if host in state['down'] or host == 'api1.taitech.eu':
        return route.fulfill(status=502, body='')
    H = {'access-control-allow-origin': '*'}
    if path == '/tip': body = dict(height=state['tip'], tipHash=bid(state['tip']))
    elif path == '/stats': body = dict(peerCount=7)
    elif path == '/mempool': body = dict(txs=state['mempool'])
    elif path.startswith('/blocks'):
        q = dict(re.findall(r'(\w+)=(\d+)', path)); f, m = int(q['fromHeight']), int(q['max'])
        bs = [raw[h] for h in range(f, min(f + min(m, 200), state['tip'] + 1)) if h in raw]
        if state['fork'] and host == 'api1.cryptec.tech':   # a helper on its own chain: same heights, other nonces
            bs = [b[:224] + 'deadbeef' + b[232:] for b in bs]
        if state.get('gone'):   # the chain has a different block there now, without that payment
            bs = [b[:304 + 136] + '0' * 15 + '1' + b[304 + 152:] if int(b[:8], 16) == state['gone'] else b for b in bs]
        body = dict(blocks=bs)
    else: return route.fulfill(status=404, body='')
    route.fulfill(body=json.dumps(body), content_type='application/json', headers=H)


def site(route):
    path = route.request.url.split('#')[0].split('?')[0][len(SITE):]
    if path in ('', 'index.html'): return route.fulfill(body=page_html, content_type='text/html; charset=utf-8')
    f = os.path.join(index, path[2:])
    if path.startswith('a/') and os.path.exists(f): return route.fulfill(body=open(f).read(), content_type='application/json')
    route.fulfill(status=404, body='')


with sync_playwright() as p:
    browser = p.chromium.launch()
    ctx = browser.new_context(viewport=dict(width=1280, height=900), accept_downloads=True, locale='en-US', permissions=['clipboard-read', 'clipboard-write'])
    ctx.route('**/*', lambda r: r.abort())
    ctx.route(re.compile(r'https://(api\d\.browsercoin\.org|api1\.cryptec\.tech|api1\.taitech\.eu)/'), helper)
    ctx.route(SITE + '**', site)
    page = ctx.new_page(); errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'Failed to load' not in m.text else None)
    page.clock.install(time=int(raw[TIP][200:216], 16) + 40)
    page.goto(SITE)
    expect(page.locator('#mode-text')).to_contain_text('Live', timeout=15000)

    # ---- search
    def search(t):
        page.goto(SITE + '#top'); page.fill('#find', t); page.press('#find', 'Enter')
    search('87,649'); expect(page.locator('#b-title')).to_have_text('#87,649')
    expect(page.locator('#b-ids')).to_contain_text(bid(87649)); expect(page.locator('#b-ids')).to_contain_text(raw[87649][8:72])
    expect(page.locator('#b-kv')).to_contain_text('163, moving'); expect(page.locator('#b-flag')).to_have_text('Settled')
    ok('a block number (with a comma) opens its page, with the real block ID and payment count')
    expect(page.locator('#b-rows tr')).to_have_count(50); page.click('#b-all'); expect(page.locator('#b-rows tr')).to_have_count(163)
    ok('long blocks list 50 payments, then all of them')
    expect(page.locator('#b-agree')).to_contain_text('servers run by 2 different people have the same block')
    ok('a block is compared with the helper servers of other operators')
    page.locator('#b-rows tr').nth(6).locator('td.lk a').click(); t7 = txs_of(87649)[6]
    expect(page.locator('#b-pay')).to_contain_text('Payment 7 of 163'); expect(page.locator('#b-pay')).to_contain_text(t7[8:72]); expect(page.locator('#b-pay')).to_contain_text(t7[72:136]); page.click('#b-pay button')
    assert page.evaluate('navigator.clipboard.readText()') == SITE + '#block=87649&p=7'; page.goto(SITE + '#block=87649&p=900'); expect(page.locator('#b-pay')).to_contain_text('There is no payment 900'); 
    page.goto(SITE + '#block=87649&p=7'); expect(page.locator('#b-pay b').first).to_contain_text('BRC'); assert page.locator('#b-pay .want').count() == 0; to = page.locator('#b-pay dd a').last.inner_text(); amt = page.locator('#b-pay b').first.inner_text().replace(' BRC', '').replace(',', '')
    for (a, v, say) in ((to, amt, 'It matches'), (to, '99999999', 'less than what was asked'), (to, '0.00000001', 'more than'), ('cd' * 32, amt, 'different address')): page.goto('about:blank'); page.goto(SITE + f'#block=87649&p=7&to={a}&amt={v}'); expect(page.locator('#b-pay .want').first).to_contain_text(say)
    expect(page.locator('#b-pay')).to_contain_text('Is that after you asked?'); page.goto('about:blank'); page.goto(SITE + f'#block=87649&find={to}.10000000'); page.wait_for_selector('#b-body:not([hidden])'); assert page.locator('#b-pay').is_hidden() and page.url.endswith('#block=87649'), 'six alike: only the block'
    one = txs_of(87649)[21]; page.goto('about:blank'); page.goto(SITE + f'#block=87649&find={one[72:136]}.{int(one[136:152], 16)}'); expect(page.locator('#b-pay')).to_contain_text('Payment 22 of 163'); assert page.url.endswith('#block=87649&p=22'), page.url
    page.goto('about:blank'); page.goto(SITE + '#block=87649'); expect(page.locator('#b-pay')).to_be_hidden(); expect(page.locator('#b-body')).to_be_visible()
    ok('one payment has its own link, with both full addresses')
    page.keyboard.press('ArrowLeft'); expect(page.locator('#b-title')).to_have_text('#87,648')
    page.keyboard.press('ArrowRight'); expect(page.locator('#b-title')).to_have_text('#87,649')
    page.go_back(); expect(page.locator('#b-title')).to_have_text('#87,648')
    ok('arrow keys and the browser\'s Back move between blocks')
    page.goto(SITE + '#block=999999'); expect(page.locator('#b-msg')).to_contain_text("hasn't been found yet")
    page.goto(SITE + '#block=1'); expect(page.locator('#b-title')).to_have_text('#1'); expect(page.locator('#b-prev')).to_be_disabled()
    ok('the first block and a block that does not exist yet are handled')
    search(bid(TIP - 30)); expect(page.locator('#b-title')).to_have_text(f'#{TIP - 30:,}')
    ok('a recent block ID finds its block')
    search(CRYPTEC); expect(page.locator('#a-name')).to_have_text('Cryptec Pool'); ok('an address opens in My BRC')
    page.goto(SITE + '#top'); page.fill('#find', 'crypt'); expect(page.locator('#find-list li')).to_have_count(1)
    page.press('#find', 'ArrowDown'); page.press('#find', 'Enter'); expect(page.locator('#a-name')).to_have_text('Cryptec Pool')
    ok('part of a pool\'s name finds it, with the keyboard alone')
    search('9999999'); expect(page.locator('#find-msg')).to_contain_text("doesn't exist yet")
    search('zzzz'); expect(page.locator('#find-msg')).to_contain_text('Nothing matches')
    search('{"type":"browsercoin-wallet","privateKey":"' + 'ab' * 32 + '"}'); expect(page.locator('#find-msg')).to_contain_text('opens a wallet')
    assert page.input_value('#find') == '' and 'abab' not in page.url
    ok('nonsense gets a hint; a pasted wallet file is refused and cleared, and never reaches the address bar')

    # ---- longer windows, holders, records, history
    page.goto(SITE + '#top')
    top = json.load(open(os.path.join(index, 'top.json')))
    page.click('#w30d'); expect(page.locator('#top-who')).to_contain_text(f"{top['miners']['30']['top'][0][1]:,} of the last {top['miners']['30']['total']:,} blocks (30 days)")
    page.click('#wall'); expect(page.locator('#top-who')).to_contain_text(f"{top['miners']['all']['total']:,} blocks")
    page.click('#w24'); expect(page.locator('#top-who')).to_contain_text('24 hours')
    ok('who is finding blocks: 30 days and all time from the index, 24 hours live')
    expect(page.locator('#hold-n')).to_have_text(f"{top['hd'] - 1:,}")
    assert 'Burn' not in page.inner_text('#hold-list'); expect(page.locator('#hold-list li')).to_have_count(10)
    page.click('#hold-more'); expect(page.locator('#hold-list li')).to_have_count(99)
    n = sum(int(x.replace(',', '')) for x in page.locator('#hold-bands .n').all_inner_texts()); assert n == top['hd'] - 1, n
    ok('holders: the burn address is left out, the bands add up to every holder')
    expect(page.locator('#rec-list')).to_contain_text('#101,306'); ok('records link to their blocks')
    for h in ['tx', 'holders', 'active', 'hr', 'miners', 'top']:
        page.click(f'[data-h="{h}"]'); assert page.locator('#hist svg').count() == 1 and 'NaN' not in page.inner_html('#hist')
    with page.expect_download() as d: page.click('#hist-csv')
    rows = open(d.value.path(), encoding='utf-8-sig').read().strip().splitlines(); assert len(rows) > 200 and rows[0].startswith('"Day (UTC)"')
    ok('every history chart draws, and the daily numbers download')

    expect(page.locator('#wk > div')).to_have_count(4); page.click('#wk-copy'); t = page.evaluate('navigator.clipboard.readText()').split('\n'); assert t[0].startswith('BrowserCoin, ') and t[1].startswith('Blocks found: ') and t[-1] == SITE and not any('NaN' in x or 'undefined' in x for x in t), t
    ok('the last 7 days, and the same as text to share')

    # ---- payments waiting
    some = next(h for h in range(TIP, 0, -1) if len(txs_of(h)) >= 7); state['mempool'] = txs_of(some)[:7] + ['zz', '<img src=x onerror=alert(1)>', 'c01dfeed' * 60, 5]
    page.clock.run_for(35000); expect(page.locator('#wt-n')).to_have_text('7', timeout=10000); expect(page.locator('#wt-list tr')).to_have_count(5)
    page.click('#wt-more'); expect(page.locator('#wt-list tr')).to_have_count(7)
    ok('waiting payments are listed; junk from a helper is dropped')
    who = state['mempool'][0][8:72]; page.goto(SITE + '#my=' + who); expect(page.locator('#a-pending')).to_contain_text('Sending to', timeout=10000)
    ok('an address shows its own waiting payments above its balance')

    # ---- saved addresses
    page.goto(SITE + '#my=' + state['mempool'][0][72:136]); expect(page.locator('#a-pending')).to_contain_text('Coming from', timeout=10000)
    page.click('#a-save'); page.fill('#a-saven', '<b>Desk & miner</b>'); page.press('#a-saven', 'Enter')
    expect(page.locator('#a-name')).to_have_text('“<b>Desk & miner</b>”'); expect(page.locator('#book-list li')).to_have_count(1)
    # ---- waiting for a payment that was asked for
    h = next(x for x in range(TIP, 0, -1) if any(t[:8] == 'c01dfeed' for t in txs_of(x)) and x < TIP - 12); page.goto(SITE + f'#block={h}&p=1'); page.wait_for_selector('#b-pay b'); to = page.locator('#b-pay dd a').last.inner_text(); amt = page.locator('#b-pay b').first.inner_text().replace(' BRC', '').replace(',', '')
    amt = f'{int(txs_of(h)[0][136:152], 16) / 1e8:.8f}'.rstrip('0').rstrip('.')   # to the last unit: the page shows amounts rounded
    paid_at = int(raw[h][200:216], 16)
    page.goto(SITE + f'#my={to}&want={amt}&for=PAID'); w = page.locator('#a-want'); expect(w).to_contain_text('Check the dates', timeout=15000); expect(w.locator('h2')).to_have_text('Payments of this size to this address.'); expect(w).to_contain_text('Note in the link:'); expect(w).to_contain_text(to)
    page.goto(SITE + f'#my={to}&want={amt}&since={paid_at + 5}'); expect(w.locator('h2')).to_have_text('A payment from just before it was asked for.', timeout=15000)
    page.goto(SITE + f'#my={to}&want={amt}&since={paid_at - 5}&for=Seeds%20%3Cb%3E'); expect(w).to_contain_text('This amount arrived.', timeout=15000); expect(w).to_contain_text('Seeds <b>'); expect(w).to_contain_text('Settled')
    state['fork'] = True; page.goto(SITE + '#top'); page.goto(SITE + f'#my={to}&want={amt}&since={paid_at - 5}'); expect(w.locator('h2')).to_have_text("Don't count on this payment yet.", timeout=15000); state['fork'] = False
    state['down'] = {'api1.browsercoin.org', 'api2.browsercoin.org'} if 'cryptec' in page.evaluate('S.source') else {'api1.cryptec.tech'}; page.goto(SITE + '#top'); page.goto(SITE + f'#my={to}&want={amt}&since={paid_at - 5}'); expect(w).to_contain_text('Only one server could be asked', timeout=15000); expect(w.locator('h2')).to_have_text('This amount is on its way in.'); state['down'] = set()
    page.goto(SITE + '#top'); page.goto(SITE + f'#my={to}&want=99999999&since=1700000000'); expect(w).to_contain_text('more than a month ago', timeout=15000)
    state['gone'] = h; page.goto(SITE + '#top'); page.goto(SITE + f'#my={to}&want={amt}&since={paid_at - 5}'); expect(w.locator('h2')).not_to_have_text('This amount arrived.', timeout=15000); page.wait_for_timeout(1500); assert 'This amount arrived.' not in w.inner_text() and f'block={h}&' not in w.inner_html(), w.inner_text(); state['gone'] = 0
    ok('a payment is not called settled when servers disagree, or when its block was replaced')
    page.goto(SITE + '#top'); page.goto(SITE + f'#my={to}&want={amt}&since={paid_at - 5}'); w.locator('a.btn-ghost').first.click(); expect(page.locator('#b-title')).to_contain_text('#')
    page.goto(SITE + f'#my={to}&want=0.00000001&since=1700000000'); expect(w).to_contain_text('A larger payment came in.', timeout=15000)
    page.goto(SITE + f'#my={to}&want=99999999&since=4000000000'); expect(w).to_contain_text('Waiting for the payment.', timeout=15000); page.goto(SITE + '#my=' + to); expect(page.locator('#acct')).to_be_visible(); expect(w).to_be_hidden()
    page.click('#a-ask'); page.fill('#a-askv', 'x'); page.click('#a-askgo'); expect(page.locator('#a-askm')).to_contain_text("doesn't look right"); page.fill('#a-askv', '2,5'); page.fill('#a-askf', 'Two pots'); page.click('#a-askgo'); expect(page.locator('#a-askgo')).to_have_text('Copied'); link = page.evaluate('navigator.clipboard.readText()'); assert link.startswith(f'https://pb-hash.github.io/brc-pulse/#my={to}&want=2.5&since=') and link.endswith('&for=Two%20pots'), link
    ok('a payment asked for is watched for: waiting, arrived, settled; and a link to ask for one')
    page.goto(SITE + '#my=' + CRYPTEC); expect(page.locator('#a-name')).to_have_text('Cryptec Pool'); page.click('#a-save'); page.click('#a-savebox button')
    expect(page.locator('#book-list li')).to_have_count(2); page.clock.run_for(3000)
    expect(page.locator('#book-sum')).to_contain_text('All together', timeout=15000)
    shard = json.load(open(os.path.join(index, CRYPTEC[:3] + '.json')))['a'][CRYPTEC]
    book = page.locator('#book-list .bv').nth(1).inner_text(); bal = page.inner_text('#a-bal'); assert book.split()[0] == bal.split()[0].replace('BRC', ''), (book, bal)
    ok('saved addresses keep their names as plain text and add up; the list agrees with the address page')
    page.goto(SITE + '#top'); page.fill('#find', 'desk'); expect(page.locator('#find-list li')).to_have_count(1); ok('a saved name can be searched')
    page.reload(); expect(page.locator('#mode-text')).to_contain_text('Live', timeout=15000); page.goto(SITE + '#my=' + CRYPTEC); expect(page.locator('#book-list li')).to_have_count(2)
    page.click('#a-unsave'); expect(page.locator('#book-list li')).to_have_count(1); ok('the list survives a reload, and an address can be removed')
    page.click('#a-recv'); expect(page.locator('#qr')).to_be_visible(); page.wait_for_timeout(100); page.locator('#qr-pic').screenshot(path=f'{out}/qr.png')
    page.click('#qr-copy'); assert page.evaluate('navigator.clipboard.readText()') == CRYPTEC; page.click('#qr [data-close]'); expect(page.locator('#qr')).to_be_hidden()
    ok('the QR card copies the whole address and closes')

    # ---- activity
    page.click('[data-f="mined"]'); kinds = set(page.locator('#aa-rows tr td:nth-child(3)').all_inner_texts()); assert kinds == {'Found a block'}, kinds
    page.click('[data-f="all"]'); expect(page.locator('#aa-rows tr')).to_have_count(15); page.click('#aa-more'); assert page.locator('#aa-rows tr').count() >= 60
    with page.expect_download() as d: page.click('#at-csv')
    rows = open(d.value.path(), encoding='utf-8-sig').read().strip().splitlines(); end = float(rows[-1].split(',')[-1]); shown = float(re.sub(r'[^\d.]', '', page.inner_text('#a-bal')))
    assert abs(end - shown) < 0.01, (end, shown)
    with page.expect_download() as d: page.click('#aa-csv')
    assert '"Found a block"' in open(d.value.path(), encoding='utf-8-sig').read()
    ok('activity filters, shows more and downloads; the daily sheet ends at the balance on screen')

    days = {}
    for hr, m, i, o in shard['x']: days.setdefault((hr + json.load(open(os.path.join(index, CRYPTEC[:3] + '.json')))['hb']) // 24, [0])[0] += m
    expect(page.locator('#hl-list')).to_contain_text(f"{max(v[0] for v in days.values()) // 10**8:,}"); expect(page.locator('#hl-list')).to_contain_text(f'{len(days)}'); ok('highlights: the best mining day matches the index')

    # ---- alerts
    page.click('#bell'); page.locator('[data-al="mine"]').check(); page.locator('[data-al="every"]').check(); page.click('#alerts [data-close]')
    nxt = raw[TIP + 1]; miner = nxt[232:296]
    page.goto(SITE + '#my=' + miner); page.click('#a-save'); page.fill('#a-saven', 'Rig'); page.press('#a-saven', 'Enter')
    page.locator('#bell').click(); page.locator('[data-al="every"]').uncheck(); page.click('#alerts [data-close]')
    state['tip'] = TIP + 1; page.clock.run_for(7000); expect(page.locator('#toast-t')).to_have_text(f'You found block #{TIP + 1:,}', timeout=10000); expect(page.locator('#toast-s')).to_contain_text('Rig: +50')
    # the saved list follows the chain block by block, and still agrees with the address's own page
    state['asked'] = 0; state['tip'] = TIP + 3; page.clock.run_for(9000); page.wait_for_timeout(800); page.clock.run_for(3000); page.wait_for_timeout(500)
    own = page.inner_text('#a-bal').split()[0]; row = page.locator('#book-list li.cur .bv').inner_text().split()[0]; assert own.replace('BRC', '') == row, (own, row)
    ok('a saved address that finds a block sets off its alert')

    # ---- do helpers agree, and is my app in sync
    page.goto(SITE + '#sync-s'); page.clock.run_for(65000); expect(page.locator('#fork-t')).to_contain_text('Same chain everywhere: 3 helper servers agree', timeout=10000)
    state['fork'] = True; page.clock.run_for(65000); expect(page.locator('#fork-t')).to_contain_text('disagree', timeout=10000); expect(page.locator('#fork-t')).to_contain_text('api1.cryptec.tech')
    ok('helper servers on different chains are noticed'); state['fork'] = False; page.clock.run_for(65000); expect(page.locator('#fork-t')).to_contain_text('Same chain everywhere', timeout=10000)
    def sync(h, i=''):
        page.fill('#sync-h', str(h)); page.fill('#sync-id', i); page.click('#sync button'); return page.locator('#sync-out')
    T = state['tip']
    expect(sync(T)).to_contain_text('add the block\'s ID to be sure'); expect(sync(f'{T - 500:,}')).to_contain_text('500 blocks behind'); expect(sync(T + 900)).to_contain_text('ahead of every helper')
    expect(sync(T - 1, bid(T - 1))).to_contain_text('Yes. Servers run by 2 different people'); expect(sync(T - 6, bid(T - 9))).to_contain_text('No. Servers run by 2'); expect(sync(T, bid(T - 9))).to_contain_text('can race'); expect(sync(T, 'abc')).to_contain_text('64 characters')
    ok('Is my app in sync: same height, behind, ahead, same chain and split chain')
    state['fork'] = True; expect(sync(T - 1, bid(T - 1))).to_contain_text('no sure answer'); expect(sync(T - 1, bid(T - 9))).to_contain_text('no sure answer'); state['fork'] = False
    page.clock.run_for(65000); page.wait_for_timeout(800); state['down'] = {'api1.cryptec.tech'}; expect(sync(T - 1, bid(T - 1))).to_contain_text('one server is not proof'); state['down'] = set(); page.clock.run_for(65000); page.wait_for_timeout(800)
    ok('no Yes or No while helper servers disagree, or when only one operator answers')
    fake = CRYPTEC[:6] + 'ab' * 26 + CRYPTEC[-6:]; page.evaluate("(a) => localStorage.setItem('brc-pulse:book', JSON.stringify([{ a, n: 'Cryptec Pool' }]))", fake); page.reload(); expect(page.locator('#mode-text')).to_contain_text('Live', timeout=15000)
    assert 'look-alike!' in page.evaluate('(a) => nameHtml(a)', fake) and '“Cryptec Pool”' in page.evaluate('(a) => nameHtml(a)', fake)
    page.evaluate("localStorage.removeItem('brc-pulse:book')"); page.reload(); expect(page.locator('#mode-text')).to_contain_text('Live', timeout=15000); page.goto(SITE + '#my=' + fake); page.click('#a-save'); page.fill('#a-saven', 'x'); page.press('#a-saven', 'Enter'); expect(page.locator('#book')).to_be_hidden(); assert page.evaluate("localStorage.getItem('brc-pulse:book')") is None
    page.goto(SITE + '#my=' + miner); page.click('#a-save'); page.fill('#a-saven', 'cryptec pool'); page.press('#a-saven', 'Enter'); expect(page.locator('#book')).to_be_hidden()
    ok('a look-alike keeps its warning under any saved name, and known names cannot be given away')
    page.goto(SITE + '#top'); page.fill('#find', ' '.join(['abandon'] * 11 + ['about'])); page.press('#find', 'Enter'); expect(page.locator('#find-msg')).to_contain_text('recovery words'); assert page.input_value('#find') == ''; ok('recovery words pasted into search are refused and cleared')
    page.goto(SITE + '#sync-s')

    # ---- Check it takes BRC Post's links (made by BRC Post's own code, tests/post_links.json)
    L = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'post_links.json')))
    def check(t):
        page.goto(SITE + '#stamp'); page.fill('#stamp-receipt', ''); page.fill('#stamp-receipt', t); page.click('#stamp-go')
    check(L['signed']); expect(page.locator('#stamp-verdict')).to_contain_text(L['signer'][:6]); assert 'bad' not in (page.get_attribute('#stamp-verdict .v-head', 'class') or '')
    check(L['letter']); expect(page.locator('#stamp-verdict')).to_contain_text('A sealed letter for ' + L['to'][:6]); check(L['words']); expect(page.locator('#stamp-verdict')).to_contain_text('secret words'); assert page.locator('#v-acts a').get_attribute('href') == L['words']
    check(L['signed'][:-7]); expect(page.locator('#stamp-msg')).to_contain_text(re.compile('damaged|missing|END', re.I)); check('87,649'); expect(page.locator('#b-title')).to_have_text('#87,649')
    ok('Check it reads BRC Post links: signed, sealed, secret words, and a cut-off one')
    page.goto(SITE + '#calc')

    # ---- calculator
    page.locator('#c-more summary').click(); page.click('[data-per="month"]'); page.fill('#c-w', '100'); page.fill('#c-kwh', '0.2')
    expect(page.locator('#cm-power')).to_have_text('73 kWh'); expect(page.locator('#cm-cost')).to_have_text('$14.61'); ok('the calculator works out a month and its power bill')

    # ---- theme
    page.click('#theme'); page.click('#theme'); assert page.evaluate('document.documentElement.dataset.theme') == 'dark'
    page.reload(); assert page.evaluate('document.documentElement.dataset.theme') == 'dark'; page.wait_for_timeout(300); page.screenshot(path=f'{out}/dark.png')
    page.click('#theme'); assert page.evaluate('document.documentElement.dataset.theme') is None; ok('light, dark or automatic, and it is remembered')

    # ---- widths
    for w in [320, 390, 768, 1024, 1280, 1440, 1720]:
        page.set_viewport_size(dict(width=w, height=900))
        for h in ['top', 'block=87649', 'my=' + CRYPTEC, 'stamp']:
            page.goto(SITE + '#' + h); page.clock.run_for(1500); page.wait_for_timeout(250)
            over = page.evaluate('document.documentElement.scrollWidth - innerWidth'); assert over <= 0, (w, h, over)
    ok('nothing runs off the side from 320 to 1,720 pixels wide')
    assert not errors, errors; ok('no page errors')
    browser.close()
print(passed, 'checks passed')
