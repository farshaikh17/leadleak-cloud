import os
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
from functools import partial
from playwright.sync_api import sync_playwright
import tempfile

root = Path(__file__).resolve().parent.parent
public_dir = root / 'public'
server = ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=str(public_dir)))
Thread(target=server.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{server.server_port}'
errors = []

candidate_paths = [
    r'C:\Program Files\Google\Chrome\Application\chrome.exe',
    r'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe',
    r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium-browser'
]
exec_path = next((p for p in candidate_paths if Path(p).exists()), None)

with sync_playwright() as p:
    launch_kwargs = {'headless': True, 'args': ['--no-sandbox', '--disable-gpu']}
    if exec_path:
        launch_kwargs['executable_path'] = exec_path

    browser = p.chromium.launch(**launch_kwargs)

    # Desktop 1440x900
    page = browser.new_page(viewport={'width': 1440, 'height': 900}, device_scale_factor=1)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(url, wait_until='networkidle')

    # Verify Showcase screen loads first
    page.locator('#showcaseView').wait_for(state='visible')
    assert page.locator('#showcaseRecords').inner_text() == '13'
    assert int(page.locator('#showcaseSignals').inner_text()) > 0

    # Test Guided Pitch Tour
    page.locator('#btnStartTour').click()
    page.locator('#pitchTourBanner').wait_for(state='visible')
    assert 'PITCH STEP 1 OF 3' in page.locator('#tourStepBadge').inner_text()
    page.locator('#btnTourNext').click()
    assert 'PITCH STEP 2 OF 3' in page.locator('#tourStepBadge').inner_text()
    page.locator('#btnTourClose').click()
    assert not page.locator('#pitchTourBanner').is_visible()

    # Verify Audit Workspace
    page.locator('#totalRecords').wait_for(state='visible')
    assert page.locator('#totalRecords').inner_text() == '13'
    assert int(page.locator('#findingsCount').inner_text()) > 0

    page.locator('#severityFilter').select_option('high')
    assert 'High' in page.locator('#findingsBody').inner_text()

    page.locator('#currencySelect').select_option('INR')
    assert '₹' in page.locator('#pipelineValue').inner_text()

    # Help Dialog
    page.locator('#howBtn').click()
    assert page.locator('#helpDialog').is_visible()
    page.locator('#dialogOk').click()
    assert not page.locator('#helpDialog').is_visible()

    # Single CSV import with mapping confirmation
    sample = 'Contact ID,Contact Name,Email,Phone,Assigned To,Opportunity Status,Pipeline Stage,Monetary Value,Created At,Last Activity\nA001,Test Applicant,hello@example.test,,,Open,Qualified,1000,2026-10-02,'
    with tempfile.NamedTemporaryFile(suffix='.csv', mode='w', delete=False) as f:
        f.write(sample); f.flush(); f_name = f.name

    try:
        page.locator('#fileInput').set_input_files(f_name)
        page.locator('#mappingDialog').wait_for(state='visible')
        page.locator('#btnConfirmMapping').click()
        page.locator('#mappingDialog').wait_for(state='hidden')
        assert page.locator('#totalRecords').inner_text() == '1'
        assert page.locator('#modeLabel').inner_text() == 'Your imported CSV'
    finally:
        try: os.unlink(f_name)
        except OSError: pass

    # Dual CSV import test
    contacts_sample = 'Contact ID,Contact Name,Email,Phone,Contact Owner,Created Date,Last Activity\nC01,Alice Smith,alice@example.test,5551110001,Sam,2026-10-01,2026-11-10\nC02,Bob Jones,bob@example.test,5551110002,,2026-10-01,\n'
    opps_sample = 'Opportunity ID,Contact ID,Opportunity Name,Stage,Status,Value,Assigned User,Created Date,Last Activity\nOP01,C01,Enterprise Deal,Qualified,Open,10000,Sam,2026-10-01,2026-11-10\nOP02,C02,Growth Deal,Proposal,Open,5000,,2026-10-01,\nOP03,,Unlinked Deal No Contact ID,Discovery,Open,3000,Sam,2026-10-01,2026-11-01\n'

    with tempfile.NamedTemporaryFile(suffix='.csv', mode='w', delete=False) as fc, \
         tempfile.NamedTemporaryFile(suffix='.csv', mode='w', delete=False) as fo:
        fc.write(contacts_sample); fc.flush(); fc_name = fc.name
        fo.write(opps_sample); fo.flush(); fo_name = fo.name

    try:
        page.locator('#tabDual').click()
        page.locator('#fileInputContacts').set_input_files(fc_name)
        page.locator('#fileInputOpps').set_input_files(fo_name)
        page.locator('#btnStartDualAudit').click()
        page.locator('#mappingDialog').wait_for(state='visible')
        page.locator('#btnConfirmMapping').click()
        page.locator('#mappingDialog').wait_for(state='hidden')
        assert 'Contacts + Deals CSV' in page.locator('#modeLabel').inner_text()
        assert 'Missing contact identifier' in page.locator('#findingsBody').inner_text()
    finally:
        try: os.unlink(fc_name)
        except OSError: pass
        try: os.unlink(fo_name)
        except OSError: pass

    # MCP view check
    page.locator('#navMcp').click()
    page.locator('#mcpView').wait_for(state='visible')
    assert 'leadleak_audit_csv' in page.locator('#mcpView').inner_text()
    assert 'mcpServers' in page.locator('#mcpConfigBlock').inner_text()

    # Mobile 390x844
    mobile = browser.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=1)
    mobile.on('pageerror', lambda e: errors.append(str(e)))
    mobile.goto(url, wait_until='networkidle')
    mobile.locator('#showcaseView').wait_for(state='visible')

    scroll_width = mobile.evaluate('() => document.documentElement.scrollWidth')
    client_width = mobile.evaluate('() => document.documentElement.clientWidth')
    assert scroll_width <= client_width + 1, f"Horizontal scroll detected on 390px showcase: {scroll_width} > {client_width}"

    mobile.locator('#btnLaunchDemo').click()
    mobile.locator('#totalRecords').wait_for(state='visible')
    assert mobile.locator('#totalRecords').inner_text() == '13'

    scroll_width_ws = mobile.evaluate('() => document.documentElement.scrollWidth')
    client_width_ws = mobile.evaluate('() => document.documentElement.clientWidth')
    assert scroll_width_ws <= client_width_ws + 1, f"Horizontal scroll detected on 390px workspace: {scroll_width_ws} > {client_width_ws}"

    browser.close()

server.shutdown()
assert not errors, f"Page errors encountered: {errors}"
print('Browser smoke: PASS (showcase, tour, workspace, single/dual CSV, MCP view, mobile 390px)')
