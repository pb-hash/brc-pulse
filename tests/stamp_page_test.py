"""Headless check of BRC Pulse's "Check a stamp" view against a simulated chain.
Usage: python3 tests/stamp_page_test.py dist/brc-pulse.html <pulse-fixture.json from brc-post test/pulse-fixture.mjs> <out-dir>"""
import json, pathlib, sys, re
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright, expect

page_path, fx_path, out = sys.argv[1], sys.argv[2], pathlib.Path(sys.argv[3])
out.mkdir(parents=True, exist_ok=True)
fx = json.load(open(fx_path))
blocks = {int(k): v for k, v in fx['blocks'].items()}
FAKE_DRAND = {'on': False}
DRAND_HOSTS = {'drand.cloudflare.com', 'api.drand.sh', 'api2.drand.sh', 'api3.drand.sh'}
HELPERS = {'api1.browsercoin.org', 'api2.browsercoin.org', 'api1.cryptec.tech', 'api1.taitech.eu'}
calls = []
LIAR = {'host': None, 'mode': None}
DOWN = set()
CORS = {'Access-Control-Allow-Origin': '*'}
def handle(route):
    u = urlparse(route.request.url)
    if u.hostname in DOWN: return route.abort()
    if u.hostname in DRAND_HOSTS:
        if u.path.endswith('/public/latest'):
            b = dict(fx['beacon'], round=fx['beacon']['round'] + 1) if FAKE_DRAND['on'] else fx['beacon']
            return route.fulfill(json=b, headers=CORS)
        return route.fulfill(status=404, body='')
    if u.hostname in HELPERS:
        calls.append(u.path + '?' + u.query)
        inflate = LIAR['mode'] == 'inflate' and u.hostname == LIAR['host']
        if u.path == '/tip':
            import hashlib
            if inflate: return route.fulfill(json={'height': 99999, 'tipHash': hashlib.sha256(bytes.fromhex(fx['fakeBlock'][:296])).hexdigest()}, headers=CORS)
            tiphash = hashlib.sha256(bytes.fromhex(blocks[fx['tip']][:296])).hexdigest()
            return route.fulfill(json={'height': fx['tip'], 'tipHash': tiphash}, headers=CORS)
        if u.path == '/blocks':
            q = parse_qs(u.query); f = int(q['fromHeight'][0]); m = int(q.get('max', ['100'])[0])
            out = []
            for h in range(f, f + m):
                if inflate and h == 99999: out.append(fx['fakeBlock'])
                elif h in blocks:
                    if LIAR['mode'] == 'fork' and u.hostname == LIAR['host'] and h == 92510:
                        out.append('0001695e' + blocks[92509][8:])  # a different block claiming height 92,510
                    else: out.append(blocks[h])
            if LIAR['mode'] == 'markup':  # a hostile helper puts markup where an address goes
                inj = ('"><a id=pwn href=//evil.example/x>CLAIM 500 BRC</a>' + ' ' * 64)[:64]
                out = [x[:232] + inj + x[296:] for x in out]
            return route.fulfill(json={'blocks': out}, headers=CORS)
        if u.path == '/stats':
            return route.fulfill(json={'peerCount': 9}, headers=CORS)
        return route.fulfill(status=404, body='')
    if u.scheme == 'file': return route.continue_()
    return route.abort()

passed = []
def ok(m): passed.append(m); print('ok -', m)
with sync_playwright() as pw:
    b = pw.chromium.launch()
    page = b.new_page(viewport={'width': 1200, 'height': 900})
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.route('**/*', handle)
    page.goto(pathlib.Path(page_path).resolve().as_uri() + '#stamp')
    expect(page.locator('#stamp-top h1')).to_have_text('Is it real? Check it.')
    expect(page.locator('.live-mark')).to_be_hidden()
    assert not [c for c in calls if c.startswith('/blocks')], 'Check it read blocks before anything was asked'
    page.click('#check-more summary')
    expect(page.locator('#stamp-latest-h')).to_have_text('Block 92,524', timeout=15000)  # tip 92,530 minus 6
    expect(page.locator('#stamp-drand-h')).to_contain_text('Round 33,522,523, Oct 30, 2026, 2:35:33 PM UTC', timeout=15000)
    ok('#stamp opens Check it; the hand-made-postmark helpers (drand beacon, settled block) load only when opened')

    page.fill('#stamp-receipt', fx['receipt'])
    page.locator('#stamp-file').set_input_files({'name': 'lease-v3.txt', 'mimeType': 'text/plain', 'buffer': bytes.fromhex(fx['fileHex'])})
    expect(page.locator('#stamp-file-name')).to_have_text('lease-v3.txt')
    page.click('#stamp-go')
    expect(page.locator('#stamp-result')).to_be_visible(timeout=20000)
    v = page.locator('#stamp-verdict')
    expect(v).to_have_class(re.compile('good'), timeout=20000)
    expect(page.locator('#check-kind')).to_have_text('\u2713 Postmark receipt')
    expect(v).to_contain_text('Real. Made between 2:35 and 2:55 PM UTC on Oct 30, 2026.')
    expect(v).to_contain_text('Your file is the same one, byte for byte.')
    expect(page.locator('#stamp-details')).not_to_have_attribute('open', '')
    expect(page.locator('#stamp-facts')).to_contain_text('Made after (drand time beacon)')
    expect(page.locator('#stamp-facts')).to_contain_text('signature checked')
    facts = page.locator('#stamp-facts')
    expect(facts).to_contain_text('92,510')
    expect(facts).to_contain_text('The file may be older')
    expect(facts).to_contain_text('The same file, byte for byte')
    expect(page.locator('#stamp-facts')).to_contain_text('Block 92,500')
    expect(page.locator('#stamp-updated pre')).to_contain_text('Block: 92510')
    expect(facts).to_contain_text('3 independent operators agree')
    page.screenshot(path=str(out / 'pulse-stamp-good.png'), full_page=True)
    ok('finds the lock by searching recent blocks: one plain verdict ("Real."), the evidence behind Details')

    good_receipt_fixed = page.locator('#stamp-updated pre').text_content()
    page.fill('#stamp-receipt', fx['noLockId'])
    page.click('#stamp-go')
    expect(v).to_have_class(re.compile('good'), timeout=20000)
    expect(facts).to_contain_text('92,510')
    expect(page.locator('#stamp-updated pre')).to_contain_text('Block: 92510')
    lock_line = re.search(r'Lock ID: [0-9a-f]{64}', good_receipt_fixed).group(0)
    expect(page.locator('#stamp-updated pre')).to_contain_text(lock_line)
    ok('a receipt with no Lock ID finds the lock by its script, and the Lock ID is added to the updated receipt')
    page.fill('#stamp-receipt', fx['receipt'])
    page.click('#stamp-go')
    expect(page.locator('#stamp-updated pre')).to_contain_text('Block: 92510', timeout=20000)

    fixed = page.locator('#stamp-updated pre').text_content()
    n0 = len(calls)
    page.fill('#stamp-receipt', fixed)
    page.click('#stamp-go')
    expect(v).to_have_class(re.compile('good'), timeout=20000)
    page_calls = [c for c in calls[n0:] if c.startswith('/blocks') and 'max=200' in c]
    assert not page_calls, f'a receipt with Block: should not scan, got {page_calls}'
    ok('a receipt with its block number is checked with no searching')

    page.locator('#stamp-file').set_input_files({'name': 'lease-v4.txt', 'mimeType': 'text/plain', 'buffer': bytes.fromhex(fx['fileHex']).replace(b'3', b'4')})
    expect(page.locator('#stamp-file-name')).to_have_text('lease-v4.txt')
    page.click('#stamp-go')
    expect(v).to_have_class(re.compile('bad'), timeout=20000)
    expect(v).to_contain_text("This isn't the file that was postmarked.")
    expect(facts).to_contain_text('A different file')
    ok('a changed file is flagged')

    page.fill('#stamp-receipt', fx['edited'])
    page.click('#stamp-go')
    expect(v).to_contain_text('This receipt was edited.', timeout=20000)
    ok('an edited receipt is caught')

    page.fill('#stamp-receipt', fx['missing'])
    page.click('#stamp-go')
    expect(v).to_contain_text('Not on the chain yet.', timeout=30000)
    expect(v).to_have_class(re.compile('wait'))
    expect(facts).not_to_contain_text('byte for byte')
    ok('with an After line, the whole range since that block is searched; a missing postmark is "not on the chain yet", never a green file line')

    page.fill('#stamp-receipt', fx['fakeReceiptNoBlock'])  # not on the honest chain, no After line
    page.click('#stamp-go')
    expect(v).to_contain_text('Not on the chain yet.', timeout=30000)
    expect(v).to_contain_text('looks again at every new block')
    page.click('#stamp-details summary')
    expect(page.locator('#stamp-older')).to_be_visible()
    ok('without an After line, a lock not in recent blocks is reported, with a way to search older blocks')

    page.fill('#stamp-receipt', fx['badDrand'])
    page.click('#stamp-go')
    expect(page.locator('#stamp-msg')).to_contain_text('drand beacon is not genuine')
    ok('a receipt with a forged drand beacon is refused')

    page.fill('#stamp-receipt', 'hello')
    page.click('#stamp-go')
    expect(page.locator('#stamp-msg')).to_contain_text("couldn't be recognised")
    ok('a paste that is nothing it knows is explained')

    page.locator('#stamp-file').set_input_files({'name': 'lease-v3.txt', 'mimeType': 'text/plain', 'buffer': bytes.fromhex(fx['fileHex'])})
    expect(page.locator('#stamp-file-name')).to_have_text('lease-v3.txt')
    for liar in sorted(HELPERS):  # whichever helper the page picks first, one run makes it the liar
        LIAR.update(host=liar, mode='fork')
        page.fill('#stamp-receipt', fixed)
        page.click('#stamp-go')
        expect(v).to_contain_text('Helper servers disagree', timeout=20000)
    LIAR.update(host=None, mode=None)
    ok('a helper server reporting a different block is caught, whether or not it is the one the page reads from')

    LIAR.update(host='api1.taitech.eu', mode='inflate')
    for rc in (fx['fakeReceipt'], fx['fakeReceiptNoBlock']):
        page.fill('#stamp-receipt', rc)
        page.click('#stamp-go')
        expect(page.locator('#stamp-result')).to_be_visible(timeout=30000)
        expect(v).not_to_have_class(re.compile('good'))
        expect(v).not_to_contain_text('Real.')
    LIAR.update(host=None, mode=None)
    ok('a lying helper that claims a higher tip and invents a block cannot produce a stamp')

    DOWN.update({'api1.cryptec.tech', 'api1.taitech.eu'})
    page.fill('#stamp-receipt', fixed)
    page.click('#stamp-go')
    expect(v).to_contain_text('Found, not confirmed yet', timeout=20000)
    expect(v).to_have_class(re.compile('warn'))
    DOWN.clear()
    ok('with only one operator reachable, the stamp is shown as not yet confirmed')

    page.fill('#stamp-receipt', fx['wrongOwner'])
    page.click('#stamp-go')
    expect(facts).to_contain_text("Owner line was wrong", timeout=20000)
    expect(page.locator('#stamp-updated pre')).to_contain_text('Owner: ' + fx['owner'])
    ok('a wrong Owner line is explained and a corrected receipt offered')

    FAKE_DRAND['on'] = True
    p3 = b.new_page(); p3.route('**/*', handle)
    p3.goto(pathlib.Path(page_path).resolve().as_uri() + '#stamp')
    p3.click('.check-more summary')
    expect(p3.locator('#stamp-latest-h')).to_be_visible(timeout=15000)
    p3.wait_for_timeout(1500)
    expect(p3.locator('#stamp-drand')).to_be_hidden()
    p3.close(); FAKE_DRAND['on'] = False
    ok('a drand relay serving a beacon that does not verify is never shown')

    page.goto(pathlib.Path(page_path).resolve().as_uri() + '#share')
    expect(page.locator('#stamp-top')).to_be_hidden()
    ok('the network view is unaffected')
    LIAR['mode'] = 'markup'
    pm = b.new_page(viewport={'width': 1200, 'height': 900}); pm.route('**/*', handle)
    pm.goto(pathlib.Path(page_path).resolve().as_uri())
    pm.wait_for_timeout(8000)
    assert pm.locator('#pwn').count() == 0 and 'evil.example' not in pm.content(), 'helper markup reached the page'
    pm.close(); LIAR['mode'] = None
    ok('a helper that puts markup where an address goes cannot get it onto the page')

    ph = b.new_page(viewport={'width': 390, 'height': 844}, is_mobile=True)
    ph.route('**/*', handle)
    ph.goto(pathlib.Path(page_path).resolve().as_uri() + '#stamp')
    ph.fill('#stamp-receipt', fx['receipt'])
    ph.click('#stamp-go')
    expect(ph.locator('#stamp-result')).to_be_visible(timeout=20000)
    assert ph.evaluate('document.documentElement.scrollWidth') <= 390
    ph.screenshot(path=str(out / 'pulse-stamp-phone.png'), full_page=True)
    ok('fits a phone screen')
    # --- Messages signed on the chain, and mailbox links (BRC Post 0.5) ---
    page.goto(pathlib.Path(page_path).resolve().as_uri() + '#stamp')
    expect(page.locator('#stamp-top h1')).to_be_visible()
    def check(text):
        page.fill('#stamp-receipt', text)
        page.click('#stamp-go')
    check(fx['chainSigned'])
    expect(page.locator('#stamp-verdict')).to_contain_text('Signed by ' + fx['owner'][:6] + '\u2026', timeout=30000)
    expect(page.locator('#stamp-verdict')).to_contain_text('Nobody else could have put this exact message on the chain')
    expect(page.locator('#check-kind')).to_have_text('\u2713 Message signed on the chain')
    expect(page.locator('#stamp-facts')).to_contain_text(fx['chainMessage'])
    expect(page.locator('#stamp-facts')).to_contain_text(fx['owner'])
    expect(page.locator('#stamp-facts')).not_to_contain_text('Fingerprint')
    upd = page.locator('#stamp-updated pre').text_content()
    assert 'Block: 92520' in upd and 'Lock ID: ' in upd and upd.rstrip().endswith('-----END BRC CHAIN SIGNATURE-----'), upd
    page.screenshot(path=str(pathlib.Path(out) / 'pulse-chain-signed.png'), full_page=True)
    ok('a message signed on the chain is found, shown with its signer, and given back with its Lock ID and block')
    check(fx['chainLink'])
    expect(page.locator('#stamp-verdict')).to_contain_text('This mailbox belongs to', timeout=30000)
    expect(page.locator('#stamp-facts')).to_contain_text("the mailbox's own signature agrees")
    hrefs = [x.get_attribute('href') for x in page.locator('#v-acts a').all()]; assert len(hrefs) == 2 and hrefs[0].startswith('https://brc-post.github.io/mail/#to=') and hrefs[1].startswith('https://brc-post.github.io/#to='), hrefs
    assert json.loads(page.evaluate("localStorage.getItem('brc-pulse:boxes')") or '{}') in ({}, {fx['linkCoin'] if 'linkCoin' in fx else fx['owner']: hrefs[0].split('=')[1]})
    ok('a mailbox link is checked on both sides: the coin address on the chain, the mailbox by its signature')
    check(fx['chainCopy'])
    expect(page.locator('#stamp-verdict')).to_contain_text('Not on the chain yet.', timeout=30000)
    check(fx['chainCopyWithId'])
    expect(page.locator('#stamp-verdict')).to_contain_text('Not signed by this address', timeout=30000)
    ok("a copy of a message locked by someone else is not taken as the address's signature")
    check(fx['chainEdited'])
    expect(page.locator('#stamp-verdict')).to_contain_text('Not on the chain yet.', timeout=30000)
    check(fx['chainBadLink'])
    expect(page.locator('#stamp-verdict')).to_contain_text("isn't valid")
    ok('an edited message, or a link to a mailbox that never agreed, is refused')

    # --- Is this file genuine? Official addresses and look-alikes (build with the test list and releases) ---
    page.goto(pathlib.Path(page_path).resolve().as_uri() + '#stamp')
    expect(page.locator('#official-box')).to_be_visible()
    expect(page.locator('#official-list')).to_contain_text('BRC Works release address')
    ok('the Stamps view lists the BRC Works addresses')
    def genuine(hexbytes, name):
        page.fill('#stamp-receipt', '')  # a file on its own: is it a BRC Works release?
        page.locator('#stamp-file').set_input_files({'name': name, 'mimeType': 'text/html', 'buffer': bytes.fromhex(hexbytes)})
    genuine(fx['relFileHex'], 'brc-vault.html')
    expect(page.locator('#stamp-verdict')).to_contain_text('Genuine: BRC Vault 1.1.0', timeout=30000)
    expect(page.locator('#stamp-verdict')).to_contain_text('matches it byte for byte')
    page.screenshot(path=str(pathlib.Path(out) / 'pulse-genuine.png'), full_page=True)
    ok('a genuine release file is matched to its release and its chain signature by the release address is checked, even with a copy of its script locked in a newer block')
    genuine('00' * 40, 'brc-vault.html')
    expect(page.locator('#stamp-verdict')).to_contain_text("isn't a genuine BRC Works file", timeout=20000)
    genuine('00' * 40, 'holiday-photo.jpg')
    expect(page.locator('#stamp-verdict')).to_contain_text('Paste its postmark receipt', timeout=20000)
    ok('a file named like a BRC Works file but never released is called out; any other lone file asks for its receipt')
    rel_text = None
    for f in sorted((pathlib.Path(fx_path).parent / 'pulse-releases').glob('*.txt')):
        t = f.read_text()
        if bytes.fromhex(fx['relFileHex']) and __import__('hashlib').sha256(bytes.fromhex(fx['relFileHex'])).hexdigest() in t: rel_text = t
    assert rel_text, 'test release text not found'
    page.locator('#stamp-file').set_input_files({'name': 'brc-vault.html', 'mimeType': 'text/html', 'buffer': bytes.fromhex(fx['fakeFileHex'])})
    page.fill('#stamp-receipt', rel_text); page.click('#stamp-go')
    expect(page.locator('#stamp-verdict')).to_contain_text("This file isn't BRC Vault", timeout=30000)
    expect(page.locator('#stamp-verdict')).to_have_class(re.compile('bad'))
    ok('a genuine release message pasted with a different (tampered) file is refused, never "Genuine"')
    genuine(fx['fakeFileHex'], 'brc-vault.html')
    expect(page.locator('#stamp-verdict')).to_contain_text('Not a genuine BRC Works release', timeout=30000)
    ok('a release message signed by any other address is refused')
    assert 'look-alike' in page.evaluate(f"nameHtml({json.dumps(fx['lookalike'])})")
    assert 'look-alike' not in page.evaluate(f"nameHtml({json.dumps(fx['relAddress'])})")
    assert 'BRC Works release address' in page.evaluate(f"nameHtml({json.dumps(fx['relAddress'])})")
    assert page.evaluate("document.body.innerText").count('The BRC Works rule') == 1
    v = '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60'
    got = page.evaluate(f"(() => {{ const e = document.createElement('span'); identicon(e, '{v}'); return [...e.children].map((i) => i.style.backgroundColor || 'transparent'); }})()")
    assert got == ['transparent', 'rgb(194, 65, 122)', 'transparent', 'rgb(124, 92, 255)', 'transparent', 'rgb(124, 92, 255)', 'transparent', 'transparent', 'transparent'], got
    ok('an address imitating a named one is marked as a look-alike wherever it is named')

    # --- One box for anything (the "it just works" review, Oct 31) ---
    import subprocess
    core = (pathlib.Path(fx_path).parent / 'seal-core.mjs').resolve().as_uri()
    js = f'''import * as c from "{core}";
const w = c.walletFromPrivateKeyHex("11".repeat(32)), r = c.walletFromPrivateKeyHex("22".repeat(32));
console.log(JSON.stringify({{ signed: c.signMessage(w, "I'm the one you met at the meetup.").armored, addr: w.address,
  sealed: c.sealNote(r.address, "hello"), to: r.address }}));'''
    g = json.loads(subprocess.run(['node', '--input-type=module', '-e', js], check=True, capture_output=True, text=True).stdout)
    if not isinstance(g['sealed'], str): g['sealed'] = g['sealed'].get('armored') or g['sealed'].get('text')
    vd = page.locator('#stamp-verdict')
    page.goto(pathlib.Path(page_path).resolve().as_uri() + '#stamp')
    n0 = len(calls)
    page.fill('#stamp-receipt', g['signed']); page.click('#stamp-go')
    expect(vd).to_contain_text('Signed by ' + g['addr'][:6] + '\u2026')
    expect(vd).to_have_class(re.compile('good'))
    expect(page.locator('#check-kind')).to_have_text('\u2713 Signed message')
    page.fill('#stamp-receipt', g['signed'].replace('meetup', 'meetuP')); page.click('#stamp-go')
    expect(vd).to_contain_text("This signature doesn't match.")
    ok('a message signed with a BRC Post mailbox is checked here too, and an edited one is refused')
    page.fill('#stamp-receipt', g['sealed']); page.click('#stamp-go')
    expect(vd).to_contain_text('A sealed letter for ' + g['to'][:6])
    page.fill('#stamp-receipt', 'https://brc-post.github.io/#to=' + g['to']); page.click('#stamp-go')
    expect(vd).to_contain_text('A mailbox link: ' + g['to'][:6])
    assert [x.get_attribute('href') for x in page.locator('#v-acts a').all()] == ['https://brc-post.github.io/mail/#to=' + g['to'], 'https://brc-post.github.io/#to=' + g['to']]
    ok('a sealed letter says whose mailbox it is for; a mailbox link offers to write to it in BRC Post')
    spaced = ' '.join(fx['relAddress'][i:i + 8] for i in range(0, 64, 8)).upper()
    page.fill('#stamp-receipt', spaced); page.click('#stamp-go')
    expect(vd).to_contain_text('Official: BRC Works release address.')
    page.fill('#stamp-receipt', fx['lookalike']); page.click('#stamp-go')
    expect(vd).to_contain_text('Not BRC Works.')
    ok('an address, even in groups of 8 or capitals, is checked against the BRC Works addresses; look-alikes are refused')
    page.fill('#stamp-receipt', fx['relAddress'][:56]); page.click('#stamp-go')
    expect(page.locator('#stamp-msg')).to_contain_text('56 of the 64 characters')
    ok('an address cut short when copying is explained, not "couldn\'t be recognised"')
    assert not [c for c in calls[n0:] if c.startswith('/blocks')], 'signed messages, letters and addresses need no chain reads'
    page.fill('#stamp-receipt', '{"type":"browsercoin-wallet","privateKey":"' + '33' * 32 + '"}'); page.click('#stamp-go')
    expect(page.locator('#stamp-msg')).to_contain_text("holds a secret key")
    expect(page.locator('#stamp-receipt')).to_have_value('')
    ok('a wallet file pasted by mistake is cleared at once, with a warning')
    page.goto('about:blank')
    page.goto(pathlib.Path(page_path).resolve().as_uri() + '#check=' + __import__('urllib.parse').parse.quote(g['signed']))
    expect(vd).to_contain_text('Signed by ' + g['addr'][:6] + '\u2026')
    assert page.evaluate('location.hash') == '#stamp'
    ok('a #check= link (from BRC Post) opens Check it and checks at once, then drops the text from the address bar')
    page.goto(pathlib.Path(page_path).resolve().as_uri() + '#stamp')
    page.evaluate("navigator.clipboard && 0")
    page.locator('#stamp-receipt').focus()
    page.evaluate(f"(() => {{ const t = document.getElementById('stamp-receipt'); t.value = {json.dumps(g['signed'])}; t.dispatchEvent(new Event('paste')); }})()")
    expect(vd).to_contain_text('Signed by ' + g['addr'][:6] + '\u2026')
    ok('pasting checks at once, with no button press')
    page.fill('#stamp-receipt', fx['fakeReceiptNoBlock']); page.click('#stamp-go')
    expect(vd).to_contain_text('Not on the chain yet.', timeout=30000)
    page.locator('#stamp-receipt').press('End'); page.keyboard.type(' ')
    expect(page.locator('#stamp-result')).to_be_hidden()
    assert page.evaluate('pendingCheck') is None, 'a pending re-check survived an edit of the box'
    ok('editing the box drops the verdict and any pending re-check, so a result never sits under different text')

    page.goto(pathlib.Path(page_path).resolve().as_uri() + '#my')
    page.fill('#addr-in', spaced); page.click('#lookup button')
    page.wait_for_function(f"location.hash === '#my={fx['relAddress']}'")
    page.fill('#addr-in', 'abc123'); page.click('#lookup button')
    expect(page.locator('#lookup-msg')).to_contain_text('64 characters')
    expect(page.locator('#acct')).to_be_hidden()
    ok('MY BRC takes an address in groups of 8 or in capitals; a bad one clears the old result')

    ph2 = b.new_page(viewport={'width': 390, 'height': 844}, is_mobile=True); ph2.route('**/*', handle)
    ph2.goto(pathlib.Path(page_path).resolve().as_uri() + '#share')
    box = ph2.locator('.nav a[href="#stamp"]').bounding_box()
    assert box and box['x'] + box['width'] <= 390, f'Check it is off-screen in the phone nav: {box}'
    ph2.close()
    ok('Check it is visible in the tab bar on a phone')

    assert not errors, errors
    ok('no page errors')
    b.close()
print(f'\n{len(passed)} Pulse stamp checks passed')
