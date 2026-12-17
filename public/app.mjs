import { parseCSV, autoMap, auditCSV, auditDualCSV, findingsCSV } from './engine.mjs';

const $ = id => document.getElementById(id);
const money = n => new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: $('currencySelect').value,
  maximumFractionDigits: 0
}).format(n);
const num = n => new Intl.NumberFormat('en-US').format(n);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

// Global state
let report = null;
let currentSource = 'sample'; // 'sample' | 'single' | 'dual'
let stagedData = null;
let displayLimit = 100;
let tourStep = 0;

const daysAgo = d => new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);

function showToast(msg) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2400);
}

// ==========================================
// View Switching & Hash Navigation
// ==========================================
function switchView(viewName, scrollTargetId = null) {
  const views = {
    showcase: $('showcaseView'),
    workspace: $('workspaceView'),
    mcp: $('mcpView')
  };
  for (const [key, el] of Object.entries(views)) {
    if (el) el.style.display = key === viewName ? 'block' : 'none';
  }

  document.querySelectorAll('.sidebar .nav').forEach(a => a.classList.remove('active'));
  if (viewName === 'showcase') {
    $('navShowcase')?.classList.add('active');
    $('breadcrumbCurrent').textContent = 'Product showcase';
  } else if (viewName === 'mcp') {
    $('navMcp')?.classList.add('active');
    $('breadcrumbCurrent').textContent = 'MCP & Edge API';
    refreshMcpInfo();
  } else {
    if (scrollTargetId === 'findings') $('navFindings')?.classList.add('active');
    else if (scrollTargetId === 'import') $('navImport')?.classList.add('active');
    else $('navOverview')?.classList.add('active');
    $('breadcrumbCurrent').textContent = 'Audit workspace';
  }

  if (scrollTargetId) {
    setTimeout(() => {
      const target = $(scrollTargetId);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 40);
  }
}

document.querySelectorAll('.sidebar .nav').forEach(link => {
  link.addEventListener('click', e => {
    e.preventDefault();
    const view = link.getAttribute('data-view');
    const href = link.getAttribute('href').replace('#', '');
    history.replaceState(null, '', `#${href}`);
    switchView(view, view === 'workspace' && href !== 'overview' ? href : null);
  });
});

// ==========================================
// Guided 60-Second Pitch Tour
// ==========================================
const TOUR_STEPS = [
  {
    badge: 'PITCH STEP 1 OF 3',
    title: 'Show the Associated Pipeline Value',
    desc: 'Point to the $41,400 card: this is open, flagged pipeline value needing review — never claimed as verified lost revenue.',
    scroll: 'overview',
    action: () => { $('severityFilter').value = 'all'; $('searchBox').value = ''; renderRows(); }
  },
  {
    badge: 'PITCH STEP 2 OF 3',
    title: 'Highlight a Concrete Leak (Row 2 · Jordan Lee)',
    desc: 'Filter to High priority: Jordan Lee ($5,400) has been in Qualified for 32 days with no assigned owner and blank activity.',
    scroll: 'findings',
    action: () => { $('severityFilter').value = 'high'; $('searchBox').value = 'Jordan'; renderRows(); }
  },
  {
    badge: 'PITCH STEP 3 OF 3',
    title: 'Hand Over the Actionable CSV Queue',
    desc: 'Click "Export findings" at the top right to download a formula-safe CSV action list for their sales reps.',
    scroll: 'overview',
    action: () => { $('severityFilter').value = 'all'; $('searchBox').value = ''; renderRows(); }
  }
];

function startPitchTour() {
  tourStep = 0;
  switchView('workspace');
  updateTourUI();
}

function updateTourUI() {
  const banner = $('pitchTourBanner');
  if (!banner) return;
  const step = TOUR_STEPS[tourStep];
  banner.style.display = 'flex';
  $('tourStepBadge').textContent = step.badge;
  $('tourTitle').textContent = step.title;
  $('tourDesc').textContent = step.desc;
  $('btnTourNext').textContent = tourStep === TOUR_STEPS.length - 1 ? 'Finish Tour ✓' : 'Next Step →';
  step.action();
  $(step.scroll)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

$('btnTourNext')?.addEventListener('click', () => {
  if (tourStep < TOUR_STEPS.length - 1) {
    tourStep++;
    updateTourUI();
  } else {
    $('pitchTourBanner').style.display = 'none';
    showToast('Pitch tour complete!');
  }
});

$('btnTourClose')?.addEventListener('click', () => {
  $('pitchTourBanner').style.display = 'none';
  $('severityFilter').value = 'all';
  $('searchBox').value = '';
  renderRows();
});

// Showcase CTA buttons
$('btnLaunchDemo')?.addEventListener('click', () => {
  history.replaceState(null, '', '#overview');
  switchView('workspace');
});
$('btnStartTour')?.addEventListener('click', startPitchTour);
$('btnShowcaseImport')?.addEventListener('click', () => {
  history.replaceState(null, '', '#import');
  switchView('workspace', 'import');
});
$('btnShowcaseMcp')?.addEventListener('click', () => {
  history.replaceState(null, '', '#mcp');
  switchView('mcp');
});
$('btnRulesToWorkspace')?.addEventListener('click', () => {
  history.replaceState(null, '', '#findings');
  switchView('workspace', 'findings');
});

$('copyShareBtn')?.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(window.location.href);
    showToast('Shareable link copied to clipboard!');
  } catch {
    showToast('Copy this URL from your browser bar to share.');
  }
});

// ==========================================
// MCP & Edge API Screen
// ==========================================
function getMcpEndpoint() {
  if (window.location.protocol.startsWith('http') && !window.location.hostname.includes('127.0.0.1') && window.location.hostname !== 'localhost') {
    return `${window.location.origin}/mcp`;
  }
  return 'https://leadleak.farshaikh17.workers.dev/mcp';
}

function refreshMcpInfo() {
  const endpoint = getMcpEndpoint();
  $('mcpUrlText').textContent = endpoint;
  const configObj = {
    mcpServers: {
      leadleak: {
        serverUrl: endpoint
      }
    }
  };
  $('mcpConfigBlock').textContent = JSON.stringify(configObj, null, 2);

  const localEndpoint = window.location.protocol.startsWith('http') ? '/api/health' : null;
  if (localEndpoint) {
    fetch(localEndpoint)
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        $('mcpStatusBadge').textContent = data?.ok ? `Online · v${data.version}` : 'Static mode';
      })
      .catch(() => {
        $('mcpStatusBadge').textContent = 'Static mode';
      });
  } else {
    $('mcpStatusBadge').textContent = 'Local file mode';
  }
}

$('btnCopyMcpUrl')?.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('mcpUrlText').textContent);
    showToast('MCP endpoint URL copied!');
  } catch { showToast('Copied URL.'); }
});

$('btnCopyMcpConfig')?.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('mcpConfigBlock').textContent);
    showToast('Antigravity / Cloud MCP config copied!');
  } catch { showToast('Copied config.'); }
});

$('btnTestMcp')?.addEventListener('click', async () => {
  const out = $('mcpTestOutput');
  out.textContent = 'Sending JSON-RPC 2.0 tools/list request...';
  const targetUrl = window.location.protocol.startsWith('http') ? '/mcp' : 'https://leadleak.farshaikh17.workers.dev/mcp';
  try {
    const res = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    });
    const json = await res.json();
    out.textContent = JSON.stringify(json, null, 2);
    showToast('Live MCP endpoint responded!');
  } catch (err) {
    out.textContent = `Could not reach ${targetUrl} (${err.message}). If running python -m http.server, use "npx wrangler dev" or the deployed Cloudflare Worker URL.`;
  }
});

// ==========================================
// Demo Data & Audit Rendering
// ==========================================
function makeDemo() {
  const rows = [
    ['L001','Jordan Lee','jordan@example.test','5551002001','','Open','Qualified',5400,32,''],
    ['L002','Morgan Diaz','morgan@example.test','5551002002','Alex','Open','Proposal',8500,50,daysAgo(20)],
    ['L003','Taylor Reed','taylor@example.test','5551002003','','Open','New lead',1200,5,daysAgo(1)],
    ['L004','Casey Shah','casey@example.test','5551002004','Jesse','Won','Won',4500,17,daysAgo(1)],
    ['L005','Alex Rivera','','','Sam','Open','Consultation',3200,28,''],
    ['L006','Riley Park','riley@example.test','5551002006','Alex','Open','Demo booked',6800,35,daysAgo(2)],
    ['L007','Avery Martin','avery@example.test','5551002007','','Open','Follow up',3700,12,daysAgo(18)],
    ['L008','Sydney Chen','sydney@example.test','5551002008','Sam','Lost','Lost',2800,90,daysAgo(70)],
    ['L009','Robin Blake','robin@example.test','5551002009','Jesse','Open','New lead',1500,1,daysAgo(0)],
    ['L010','Drew Ellis','drew@example.test','5551002010','Alex','Open','Proposal',9200,45,daysAgo(28)],
    ['L011','Quinn Walker','quinn@example.test','5551002011','Jesse','Open','Qualified',2500,23,daysAgo(23)],
    ['L012','Mika Cooper','mika@example.test','5551002012','Sam','Open','New lead',1700,0,daysAgo(0)],
    ['L013','Jordan Lee Duplicate','jordan@example.test','5551002001','Jesse','Open','New lead',900,8,daysAgo(2)],
  ];
  return ['Contact ID,Contact Name,Email,Phone,Assigned To,Opportunity Status,Pipeline Stage,Monetary Value,Created At,Last Activity',
    ...rows.map(r => r.map((v, i) => i === 8 ? daysAgo(v) : String(v)).map(v => '"' + v.replaceAll('"', '""') + '"').join(','))
  ].join('\n');
}

function render() {
  if (!report) return;
  const s = report.summary;

  if (report.mode === 'dual') {
    $('totalRecords').textContent = num(s.records);
    $('totalRecordsNote').textContent = `${num(s.contactsCount)} contacts + ${num(s.opportunitiesCount)} deals`;
  } else {
    $('totalRecords').textContent = num(s.records);
    $('totalRecordsNote').textContent = 'Imported CRM rows';
  }

  $('flaggedRecords').textContent = num(s.flagged);
  $('flaggedPct').textContent = `${s.records ? Math.round(s.flagged / s.records * 100) : 0}% of reviewed records`;
  $('highCount').textContent = num(s.high);
  $('pipelineValue').textContent = s.unknownValue ? 'Not available' : money(s.value);
  $('navBadge').textContent = s.signals;
  $('signalTotal').textContent = `${num(s.signals)} signals`;
  $('findingsCount').textContent = s.signals;

  if (currentSource === 'sample') {
    $('showcaseRecords').textContent = num(s.records);
    $('showcaseSignals').textContent = num(s.signals);
    $('showcaseValue').textContent = s.unknownValue ? 'N/A' : money(s.value);
  }

  const modeLabel = $('modeLabel');
  if (currentSource === 'sample') {
    modeLabel.textContent = 'Sample data';
    modeLabel.parentNode.classList.remove('live');
  } else if (currentSource === 'dual') {
    modeLabel.textContent = 'Contacts + Deals CSV';
    modeLabel.parentNode.classList.add('live');
  } else {
    modeLabel.textContent = 'Your imported CSV';
    modeLabel.parentNode.classList.add('live');
  }

  const counts = new Map();
  for (const f of report.findings) counts.set(f.type, (counts.get(f.type) || 0) + 1);
  const max = Math.max(...counts.values(), 1);
  $('riskBars').innerHTML = counts.size
    ? [...counts].sort((a, b) => b[1] - a[1]).map(([type, count], i) => `
      <div class="risk-row">
        <span class="risk-name" title="${esc(type)}">${esc(type)}</span>
        <div class="bar-track">
          <div class="bar-fill ${i === 0 ? 'critical' : ''}" style="width:${(count / max * 100)}%"></div>
        </div>
        <span class="risk-number">${count}</span>
      </div>`).join('')
    : '<div class="empty">No flagged signals under the available fields.</div>';

  renderRows();
}

function renderRows() {
  if (!report) return;
  const q = $('searchBox').value.trim().toLowerCase();
  const f = $('severityFilter').value;

  const visible = report.findings.filter(r =>
    (f === 'all' || r.severity === f) &&
    (!q || [r.name, r.type, r.description, r.stage, r.owner, r.rule, r.file, ...(r.sourceFields || [])].some(v => String(v || '').toLowerCase().includes(q)))
  );

  const body = $('findingsBody');
  if (!visible.length) {
    body.innerHTML = '<tr><td class="empty" colspan="6">No findings match these filters.</td></tr>';
    $('rowCount').textContent = 'Showing 0 findings';
    return;
  }

  const slice = visible.slice(0, displayLimit);
  let rowsHtml = slice.map(r => {
    const fileLabel = r.file === 'single' ? `CSV row ${r.row}` : `${r.file === 'contacts' ? 'Contacts' : 'Deals'} row ${r.row}`;
    const provenance = (r.sourceFields && r.sourceFields.length)
      ? `<div class="provenance-tag">Rule: <code>${esc(r.rule)}</code> · Field(s): ${esc(r.sourceFields.join(', '))}</div>`
      : `<div class="provenance-tag">Rule: <code>${esc(r.rule)}</code></div>`;

    return `<tr>
      <td>
        <div class="record-name">${esc(r.name)}</div>
        <div class="record-sub">${fileLabel}</div>
      </td>
      <td>
        <div class="issue">${esc(r.type)}</div>
        <div class="issue-desc">${esc(r.description)}</div>
      </td>
      <td>
        <span class="pill ${r.severity}">${r.severity === 'high' ? 'High' : 'Medium'}</span>
      </td>
      <td>
        ${esc(r.stage || '—')}
        <div class="record-sub">${esc(r.owner || 'Unassigned')}</div>
      </td>
      <td class="money">
        ${report.summary.unknownValue ? '—' : money(r.value)}
      </td>
      <td>
        <div class="issue-desc">${esc(r.action)}</div>
        ${provenance}
      </td>
    </tr>`;
  }).join('');

  if (visible.length > displayLimit) {
    rowsHtml += `<tr><td colspan="6" style="text-align:center;padding:16px;background:#fbfdfb;">
      <button id="btnLoadMore" class="secondary-btn" style="cursor:pointer;">Show more signals (${displayLimit} of ${num(visible.length)} displayed) ↓</button>
    </td></tr>`;
  }

  body.innerHTML = rowsHtml;

  if (visible.length > displayLimit) {
    const btn = $('btnLoadMore');
    if (btn) {
      btn.onclick = () => {
        displayLimit += 150;
        renderRows();
      };
    }
  }

  $('rowCount').textContent = visible.length > displayLimit
    ? `Showing first ${num(displayLimit)} of ${num(visible.length)} matching signals (${num(report.findings.length)} total)`
    : `Showing ${num(visible.length)} of ${num(report.findings.length)} signals`;
}

// ==========================================
// Column Mapping Dialog Engine
// ==========================================
const SCHEMAS = {
  single: [
    { key: 'id', label: 'Contact / Deal ID', badge: 'Identifier' },
    { key: 'name', label: 'Contact / Deal Name', badge: 'Name' },
    { key: 'email', label: 'Email Address', badge: 'Contact' },
    { key: 'phone', label: 'Phone Number', badge: 'Contact' },
    { key: 'owner', label: 'Assigned Owner', badge: 'Owner' },
    { key: 'status', label: 'Opportunity Status', badge: 'Status' },
    { key: 'stage', label: 'Pipeline Stage', badge: 'Stage' },
    { key: 'value', label: 'Monetary Value', badge: 'Value' },
    { key: 'created', label: 'Date Added / Created', badge: 'Date' },
    { key: 'activity', label: 'Last Activity Date', badge: 'Activity' }
  ],
  contacts: [
    { key: 'id', label: 'Contact ID', badge: 'Join Key (Required)', required: true },
    { key: 'name', label: 'Contact Name', badge: 'Name' },
    { key: 'email', label: 'Email Address', badge: 'Contact' },
    { key: 'phone', label: 'Phone Number', badge: 'Contact' },
    { key: 'owner', label: 'Contact Owner', badge: 'Owner' },
    { key: 'created', label: 'Date Added / Created', badge: 'Date' },
    { key: 'activity', label: 'Last Activity Date', badge: 'Activity' }
  ],
  opportunities: [
    { key: 'id', label: 'Opportunity ID', badge: 'Deal ID' },
    { key: 'contactId', label: 'Contact ID (FK)', badge: 'Join Key (Required)', required: true },
    { key: 'name', label: 'Opportunity Name', badge: 'Name' },
    { key: 'stage', label: 'Pipeline Stage', badge: 'Stage' },
    { key: 'status', label: 'Opportunity Status', badge: 'Status' },
    { key: 'value', label: 'Monetary Value', badge: 'Value' },
    { key: 'owner', label: 'Assigned User', badge: 'Owner' },
    { key: 'created', label: 'Created Date', badge: 'Date' },
    { key: 'activity', label: 'Last Activity Date', badge: 'Activity' }
  ]
};

function getSampleValues(parsed, headerName) {
  if (!parsed || !headerName) return '—';
  const samples = [];
  for (const row of parsed.rows) {
    const val = String(row[headerName] ?? '').trim();
    if (val && !samples.includes(val)) {
      samples.push(val);
      if (samples.length >= 2) break;
    }
  }
  return samples.length ? `e.g. ${samples.join(', ')}` : 'Empty in first records';
}

function buildMappingSection(title, schemaKey, parsed, activeMapping, prefix) {
  const schema = SCHEMAS[schemaKey];
  const headers = parsed.headers;

  const rowsHtml = schema.map(field => {
    const selectedHeader = activeMapping[field.key] || '';
    const sampleText = getSampleValues(parsed, selectedHeader);

    const optionsHtml = [
      `<option value="">(Unmapped / Absent)</option>`,
      ...headers.map(h => `<option value="${esc(h)}" ${h === selectedHeader ? 'selected' : ''}>${esc(h)}</option>`)
    ].join('');

    return `
      <div class="mapping-row" data-prefix="${prefix}" data-field="${field.key}">
        <div class="mapping-field-label">
          <span>${esc(field.label)}</span>
          <span class="field-badge ${field.required ? 'required' : ''}">${field.badge}</span>
        </div>
        <div>
          <select aria-label="Map ${esc(field.label)}">${optionsHtml}</select>
        </div>
        <div class="mapping-preview">${esc(sampleText)}</div>
      </div>
    `;
  }).join('');

  return `
    <div class="mapping-section">
      <div class="mapping-section-title">
        <span>${esc(title)} (${num(parsed.rows.length)} rows)</span>
        <span class="panel-meta">${headers.length} detected columns</span>
      </div>
      <div class="mapping-rows">
        ${rowsHtml}
      </div>
    </div>
  `;
}

function updateMappingWarnings() {
  const warnings = [];
  const container = $('mappingForms');
  if (!stagedData) return;

  if (stagedData.mode === 'single') {
    const selectActivity = container.querySelector('[data-prefix="single"][data-field="activity"] select');
    const selectValue = container.querySelector('[data-prefix="single"][data-field="value"] select');
    const selectId = container.querySelector('[data-prefix="single"][data-field="id"] select');

    if (!selectActivity?.value) {
      warnings.push('⚠️ <strong>Last Activity column is unmapped:</strong> Activity recency checks (No activity recorded, Stale follow-up) will be safely skipped. Absent activity columns are never assumed to be outreach failures.');
    }
    if (!selectValue?.value) {
      warnings.push('ℹ️ <strong>Monetary Value is unmapped:</strong> Pipeline value calculation will be disabled and reported as "Not available".');
    }
    if (!selectId?.value) {
      warnings.push('⚠️ <strong>Contact / Deal ID is unmapped:</strong> Rows will use row numbers as fallback identifiers.');
    }
  } else {
    const selectContactId = container.querySelector('[data-prefix="contacts"][data-field="id"] select');
    const selectOppContactFk = container.querySelector('[data-prefix="opps"][data-field="contactId"] select');
    const selectOppValue = container.querySelector('[data-prefix="opps"][data-field="value"] select');
    const oppActivity = container.querySelector('[data-prefix="opps"][data-field="activity"] select');
    const contactActivity = container.querySelector('[data-prefix="contacts"][data-field="activity"] select');

    if (!selectContactId?.value) {
      warnings.push('🚨 <strong>Contact ID in Contacts file is unmapped:</strong> Opportunities cannot be correlated to contacts without contact identifiers.');
    }
    if (!selectOppContactFk?.value) {
      warnings.push('🚨 <strong>Contact ID (FK) in Opportunities is unmapped:</strong> All opportunities will be flagged as unlinked deals.');
    }
    if (!oppActivity?.value && !contactActivity?.value) {
      warnings.push('⚠️ <strong>Neither file has Last Activity mapped:</strong> Stale follow-up and inactive lead checks will be skipped without false assumptions.');
    }
    if (!selectOppValue?.value) {
      warnings.push('ℹ️ <strong>Opportunity Value is unmapped:</strong> Pipeline value will be marked as Not Available.');
    }
  }

  $('mappingWarnings').innerHTML = warnings.join('<br>');
}

function openMappingModal() {
  if (!stagedData) return;
  const formsContainer = $('mappingForms');

  if (stagedData.mode === 'single') {
    formsContainer.innerHTML = buildMappingSection(
      'Combined CSV Headers',
      'single',
      stagedData.singleParsed,
      stagedData.singleMapping,
      'single'
    );
  } else {
    formsContainer.innerHTML = `
      ${buildMappingSection('1. Contacts Smart List', 'contacts', stagedData.contactsParsed, stagedData.contactsMapping, 'contacts')}
      ${buildMappingSection('2. Opportunities Smart List', 'opportunities', stagedData.oppsParsed, stagedData.oppsMapping, 'opps')}
    `;
  }

  formsContainer.querySelectorAll('select').forEach(sel => {
    sel.addEventListener('change', e => {
      const row = e.target.closest('.mapping-row');
      const prefix = row.getAttribute('data-prefix');
      const preview = row.querySelector('.mapping-preview');
      const parsed = prefix === 'single'
        ? stagedData.singleParsed
        : (prefix === 'contacts' ? stagedData.contactsParsed : stagedData.oppsParsed);

      preview.textContent = getSampleValues(parsed, e.target.value);
      updateMappingWarnings();
    });
  });

  updateMappingWarnings();
  $('mappingDialog').showModal();
}

function readMappingsFromDialog() {
  const container = $('mappingForms');
  if (!container || !container.children.length) return;
  if (stagedData.mode === 'single') {
    const mapping = {};
    for (const item of SCHEMAS.single) {
      const sel = container.querySelector(`[data-prefix="single"][data-field="${item.key}"] select`);
      if (sel && sel.value) mapping[item.key] = sel.value;
    }
    stagedData.singleMapping = mapping;
  } else {
    const cMap = {};
    for (const item of SCHEMAS.contacts) {
      const sel = container.querySelector(`[data-prefix="contacts"][data-field="${item.key}"] select`);
      if (sel && sel.value) cMap[item.key] = sel.value;
    }
    const oMap = {};
    for (const item of SCHEMAS.opportunities) {
      const sel = container.querySelector(`[data-prefix="opps"][data-field="${item.key}"] select`);
      if (sel && sel.value) oMap[item.key] = sel.value;
    }
    stagedData.contactsMapping = cMap;
    stagedData.oppsMapping = oMap;
  }
}

function confirmAndRunAudit() {
  if ($('mappingDialog').open) {
    readMappingsFromDialog();
  }
  $('mappingDialog').close();

  if (stagedData.mode === 'single') {
    const audit = auditCSV(stagedData.singleParsed, { mapping: stagedData.singleMapping });
    report = audit;
    currentSource = stagedData.isSample ? 'sample' : 'single';
    $('uploadStatus').classList.remove('error');
    $('uploadStatus').textContent = stagedData.isSample
      ? 'Demo data is loaded to demonstrate the audit.'
      : `Imported ${num(report.summary.records)} rows. Mapped: ${Object.keys(report.mapping).join(', ')}.`;
  } else {
    const audit = auditDualCSV(stagedData.contactsParsed, stagedData.oppsParsed, {
      contactsMapping: stagedData.contactsMapping,
      oppsMapping: stagedData.oppsMapping
    });
    report = audit;
    currentSource = 'dual';
    $('uploadStatus').classList.remove('error');
    $('uploadStatus').textContent = `Audited separate files: ${num(report.summary.contactsCount)} contacts and ${num(report.summary.opportunitiesCount)} opportunities.`;
  }

  $('severityFilter').value = 'all';
  $('searchBox').value = '';
  displayLimit = 100;
  render();
}

// ==========================================
// Import Handlers
// ==========================================
function handleSingleCSVText(text, isSample = false) {
  const data = parseCSV(text);
  if (data.rows.length > 25000) throw new Error('Maximum 25,000 records per audit. Split larger CSV files.');
  const mapping = autoMap(data.headers, 'combined');
  if (!mapping.name && !mapping.email && !mapping.id) {
    throw new Error('Could not identify a name, email, or ID column. Please check the CSV headers.');
  }

  stagedData = {
    mode: 'single',
    isSample,
    singleParsed: data,
    singleMapping: mapping
  };

  if (isSample) {
    confirmAndRunAudit();
  } else {
    openMappingModal();
  }
}

let pendingContactsParsed = null;
let pendingOppsParsed = null;

function checkDualReady() {
  const btn = $('btnStartDualAudit');
  if (pendingContactsParsed && pendingOppsParsed) {
    btn.disabled = false;
    btn.textContent = `Review mappings & audit (${num(pendingContactsParsed.rows.length)} contacts, ${num(pendingOppsParsed.rows.length)} deals)`;
  } else {
    btn.disabled = true;
    btn.textContent = 'Review Mappings & Audit';
  }
}

async function handleContactsFile(file) {
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) throw new Error('Contacts CSV must be 5 MB or smaller.');
  const text = await file.text();
  pendingContactsParsed = parseCSV(text);
  $('contactsFileLabel').textContent = `✓ ${file.name} (${num(pendingContactsParsed.rows.length)} rows)`;
  checkDualReady();
}

async function handleOppsFile(file) {
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) throw new Error('Opportunities CSV must be 5 MB or smaller.');
  const text = await file.text();
  pendingOppsParsed = parseCSV(text);
  $('oppsFileLabel').textContent = `✓ ${file.name} (${num(pendingOppsParsed.rows.length)} rows)`;
  checkDualReady();
}

function startDualMapping() {
  if (!pendingContactsParsed || !pendingOppsParsed) return;
  stagedData = {
    mode: 'dual',
    isSample: false,
    contactsParsed: pendingContactsParsed,
    oppsParsed: pendingOppsParsed,
    contactsMapping: autoMap(pendingContactsParsed.headers, 'contact'),
    oppsMapping: autoMap(pendingOppsParsed.headers, 'opportunity')
  };
  openMappingModal();
}

function setError(err) {
  $('uploadStatus').classList.add('error');
  $('uploadStatus').textContent = err.message || 'Could not process this file.';
}

// ==========================================
// Event Listeners
// ==========================================
$('tabSingle').addEventListener('click', () => {
  $('tabSingle').classList.add('active');
  $('tabSingle').setAttribute('aria-selected', 'true');
  $('tabDual').classList.remove('active');
  $('tabDual').setAttribute('aria-selected', 'false');
  $('containerSingle').style.display = 'block';
  $('containerDual').style.display = 'none';
});

$('tabDual').addEventListener('click', () => {
  $('tabDual').classList.add('active');
  $('tabDual').setAttribute('aria-selected', 'true');
  $('tabSingle').classList.remove('active');
  $('tabSingle').setAttribute('aria-selected', 'false');
  $('containerSingle').style.display = 'none';
  $('containerDual').style.display = 'block';
});

$('fileInput').addEventListener('change', async e => {
  try {
    const file = e.target.files[0];
    if (file) {
      if (file.size > 5 * 1024 * 1024) throw new Error('CSV must be 5 MB or smaller.');
      handleSingleCSVText(await file.text(), false);
    }
  } catch (err) { setError(err); }
});

const dropSingle = $('dropzone');
['dragenter', 'dragover'].forEach(name => dropSingle.addEventListener(name, e => {
  e.preventDefault(); dropSingle.classList.add('drag');
}));
['dragleave', 'drop'].forEach(name => dropSingle.addEventListener(name, e => {
  e.preventDefault(); dropSingle.classList.remove('drag');
}));
dropSingle.addEventListener('drop', async e => {
  try {
    const file = e.dataTransfer.files[0];
    if (file) {
      if (file.size > 5 * 1024 * 1024) throw new Error('CSV must be 5 MB or smaller.');
      handleSingleCSVText(await file.text(), false);
    }
  } catch (err) { setError(err); }
});

$('fileInputContacts').addEventListener('change', async e => {
  try { await handleContactsFile(e.target.files[0]); } catch (err) { setError(err); }
});
$('fileInputOpps').addEventListener('change', async e => {
  try { await handleOppsFile(e.target.files[0]); } catch (err) { setError(err); }
});

const dropContacts = $('dropzoneContacts');
['dragenter', 'dragover'].forEach(name => dropContacts.addEventListener(name, e => {
  e.preventDefault(); dropContacts.classList.add('drag');
}));
['dragleave', 'drop'].forEach(name => dropContacts.addEventListener(name, e => {
  e.preventDefault(); dropContacts.classList.remove('drag');
}));
dropContacts.addEventListener('drop', async e => {
  try { await handleContactsFile(e.dataTransfer.files[0]); } catch (err) { setError(err); }
});

const dropOpps = $('dropzoneOpps');
['dragenter', 'dragover'].forEach(name => dropOpps.addEventListener(name, e => {
  e.preventDefault(); dropOpps.classList.add('drag');
}));
['dragleave', 'drop'].forEach(name => dropOpps.addEventListener(name, e => {
  e.preventDefault(); dropOpps.classList.remove('drag');
}));
dropOpps.addEventListener('drop', async e => {
  try { await handleOppsFile(e.dataTransfer.files[0]); } catch (err) { setError(err); }
});

$('btnStartDualAudit').addEventListener('click', startDualMapping);

$('btnConfirmMapping').addEventListener('click', confirmAndRunAudit);
$('btnCancelMapping').addEventListener('click', () => $('mappingDialog').close());
$('closeMappingDialog').addEventListener('click', () => $('mappingDialog').close());

const openConfig = () => {
  if (stagedData) {
    openMappingModal();
  } else {
    handleSingleCSVText(makeDemo(), true);
    openMappingModal();
  }
};
$('btnConfigureMapping').addEventListener('click', openConfig);
$('btnConfigureMappingTop').addEventListener('click', openConfig);

$('resetDemo').addEventListener('click', () => {
  $('fileInput').value = '';
  $('fileInputContacts').value = '';
  $('fileInputOpps').value = '';
  pendingContactsParsed = null;
  pendingOppsParsed = null;
  $('contactsFileLabel').textContent = 'Choose or drop Contacts smart list';
  $('oppsFileLabel').textContent = 'Choose or drop Opportunities smart list';
  checkDualReady();
  handleSingleCSVText(makeDemo(), true);
});

$('searchBox').addEventListener('input', () => { displayLimit = 100; renderRows(); });
$('severityFilter').addEventListener('change', () => { displayLimit = 100; renderRows(); });
$('currencySelect').addEventListener('change', render);

function exportReport() {
  if (!report) return;
  const blob = new Blob([findingsCSV(report.findings)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `leadleak-${currentSource}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$('exportTop').addEventListener('click', exportReport);
$('dismissNotice').addEventListener('click', e => e.target.parentNode.remove());

const dialog = $('helpDialog');
$('howBtn').addEventListener('click', () => dialog.showModal());
$('closeDialog').addEventListener('click', () => dialog.close());
$('dialogOk').addEventListener('click', () => dialog.close());

// Initial boot
handleSingleCSVText(makeDemo(), true);

// Respect initial URL hash (#overview, #findings, #import, #mcp, #showcase)
const initialHash = window.location.hash.replace('#', '');
if (initialHash === 'mcp') {
  switchView('mcp');
} else if (['overview', 'findings', 'import'].includes(initialHash)) {
  switchView('workspace', initialHash === 'overview' ? null : initialHash);
} else {
  switchView('showcase');
}
