import os
import sys
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
from functools import partial
from playwright.sync_api import sync_playwright
import tempfile
import time

root = Path(__file__).resolve().parent.parent
public_dir = root / 'public'

# Optional: allow passing --url https://... to QA a live deployed Worker!
live_url = None
if '--url' in sys.argv:
    idx = sys.argv.index('--url')
    if idx + 1 < len(sys.argv):
        live_url = sys.argv[idx + 1]

server = None
if live_url:
    url = live_url.rstrip('/')
else:
    server = ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=str(public_dir)))
    Thread(target=server.serve_forever, daemon=True).start()
    url = f'http://127.0.0.1:{server.server_port}'

errors = []
candidate_paths = [
    r'C:\Program Files\Google\Chrome\Application\chrome.exe',
    r'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe',
    r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome'
]
exec_path = next((p for p in candidate_paths if Path(p).exists()), None)

print(f'=== STARTING DEEP-DIVE QA & BROWSER STRESS SUITE ({url}) ===')

with sync_playwright() as p:
    launch_kwargs = {'headless': True, 'args': ['--no-sandbox', '--disable-gpu']}
    if exec_path:
        launch_kwargs['executable_path'] = exec_path
    browser = p.chromium.launch(**launch_kwargs)

    # QA-1: XSS & HTML Injection Verification
    print('QA-1: Testing XSS & HTML Injection Defenses...')
    page = browser.new_page(viewport={'width': 1440, 'height': 900})
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(f'{url}/#overview', wait_until='networkidle')
    page.locator('#totalRecords').wait_for(state='visible')

    xss_csv = (
        'Contact ID,Contact Name,Email,Phone,Assigned To,Opportunity Status,Pipeline Stage,Monetary Value,Created At,Last Activity\n'
        'XSS01,"<script>window.__XSS__=1</script>",bad@xss.test,,,"Open","<img src=x onerror=window.__XSS__=1>",5000,2026-10-01,\n'
        'XSS02,"<b>Bold Name</b>",bold@test.org,5559998888,"<svg onload=window.__XSS__=1>","Open","Stage",2000,2026-10-01,\n'
    )
    with tempfile.NamedTemporaryFile(suffix='.csv', mode='w', delete=False) as f:
        f.write(xss_csv); f.flush(); xss_file = f.name

    try:
        page.locator('#fileInput').set_input_files(xss_file)
        page.locator('#mappingDialog').wait_for(state='visible')
        page.locator('#btnConfirmMapping').click()
        page.locator('#mappingDialog').wait_for(state='hidden')
        xss_triggered = page.evaluate('() => window.__XSS__')
        assert xss_triggered is None, f"SECURITY VULNERABILITY: XSS executed! window.__XSS__={xss_triggered}"
        print('  ✓ XSS protection verified: scripts and event handlers safely escaped.')
    finally:
        try: os.unlink(xss_file)
        except OSError: pass

    # QA-2: Scale & DOM Performance (5,000 records live import)
    print('QA-2: Testing 5,000 Records Live In-Browser Performance...')
    large_lines = ['Contact ID,Contact Name,Email,Phone,Assigned To,Opportunity Status,Pipeline Stage,Monetary Value,Created At,Last Activity']
    for i in range(1, 5001):
        owner = '' if i % 4 == 0 else f'Rep {i % 5}'
        val = (i * 20) % 15000
        large_lines.append(f'C{i},User {i},user{i}@perf.test,555{str(i).zfill(7)},{owner},Open,Proposal,{val},2026-10-01,')

    with tempfile.NamedTemporaryFile(suffix='.csv', mode='w', delete=False) as f:
        f.write('\n'.join(large_lines)); f.flush(); perf_file = f.name

    try:
        t_start = time.perf_counter()
        page.locator('#fileInput').set_input_files(perf_file)
        page.locator('#mappingDialog').wait_for(state='visible')
        page.locator('#btnConfirmMapping').click()
        page.locator('#mappingDialog').wait_for(state='hidden')
        t_render = time.perf_counter() - t_start
        assert page.locator('#totalRecords').inner_text() == '5,000'
        print(f'  ✓ 5,000 rows parsed & rendered in {t_render:.2f}s.')

        t_search_start = time.perf_counter()
        page.locator('#searchBox').fill('User 4999')
        page.wait_for_timeout(100)
        t_search = time.perf_counter() - t_search_start
        assert 'User 4999' in page.locator('#findingsBody').inner_text()
        print(f'  ✓ Live search filtered across thousands of records in {t_search:.3f}s.')
        page.locator('#searchBox').fill('')
    finally:
        try: os.unlink(perf_file)
        except OSError: pass

    # QA-3: Multi-Viewport Responsive Matrix Testing (320px -> 2560px)
    print('QA-3: Testing Multi-Viewport Responsive Matrix (Showcase + Workspace)...')
    viewports = [
        ('Ultra-compact Phone', 320, 600),
        ('iPhone SE', 375, 667),
        ('iPhone 12/13/14', 390, 844),
        ('iPhone Plus', 414, 896),
        ('iPad Portrait', 768, 1024),
        ('iPad Landscape', 1024, 768),
        ('Desktop Standard', 1440, 900),
        ('Desktop Full HD', 1920, 1080),
        ('Ultra-wide 2K', 2560, 1440)
    ]

    for name, w, h in viewports:
        v_page = browser.new_page(viewport={'width': w, 'height': h})
        v_page.goto(url, wait_until='networkidle')
        v_page.locator('#showcaseView').wait_for(state='visible')
        sw1 = v_page.evaluate('() => document.documentElement.scrollWidth')
        cw1 = v_page.evaluate('() => document.documentElement.clientWidth')
        assert sw1 <= cw1 + 1, f"Showcase horizontal overflow at {name} ({w}px): {sw1} > {cw1}"

        v_page.locator('#btnLaunchDemo').click()
        v_page.locator('#totalRecords').wait_for(state='visible')
        sw2 = v_page.evaluate('() => document.documentElement.scrollWidth')
        cw2 = v_page.evaluate('() => document.documentElement.clientWidth')
        assert sw2 <= cw2 + 1, f"Workspace horizontal overflow at {name} ({w}px): {sw2} > {cw2}"
        v_page.close()
        print(f'  ✓ {name} ({w}x{h}px): PASS (0 overflow on Showcase & Workspace)')

    # QA-4: Keyboard & Live MCP Test (if HTTP)
    print('QA-4: Testing Keyboard and Dialog Interaction...')
    page.locator('#btnConfigureMappingTop').click()
    assert page.locator('#mappingDialog').is_visible()
    page.keyboard.press('Escape')
    assert not page.locator('#mappingDialog').is_visible()
    print('  ✓ Escape key closes Column Mapping modal cleanly.')

    if live_url:
        print('QA-5: Testing Live Deployed MCP Endpoint from UI...')
        page.locator('#navMcp').click()
        page.locator('#btnTestMcp').click()
        page.wait_for_timeout(1200)
        assert 'leadleak_audit_csv' in page.locator('#mcpTestOutput').inner_text()
        print('  ✓ Live MCP endpoint responded inside browser UI.')

    browser.close()

if server:
    server.shutdown()
assert not errors, f"Errors encountered: {errors}"
print('=== ALL DEEP-DIVE QA AND STRESS ANGLE VERIFICATIONS PASSED ===')
