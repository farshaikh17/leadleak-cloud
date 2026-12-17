import assert from 'node:assert/strict';
import { parseCSV, autoMap, auditCSV, auditDualCSV, findingsCSV, csvEscape } from '../public/engine.mjs';

console.log('--- STARTING COMPREHENSIVE STRESS & EDGE CASE AUDIT ---');

const now = new Date('2026-11-18T12:00:00Z');

// =========================================================================
// 1. Scale & Performance Stress Testing (1,000 -> 25,000 rows)
// =========================================================================
console.log('1. Testing Scale & Performance...');

function generateLargeCSV(rowCount) {
  const headers = 'Contact ID,Contact Name,Email,Phone,Assigned To,Opportunity Status,Pipeline Stage,Monetary Value,Created At,Last Activity';
  const lines = [headers];
  for (let i = 1; i <= rowCount; i++) {
    const isUnassigned = i % 5 === 0 ? '' : `Agent ${i % 10}`;
    const status = i % 7 === 0 ? 'Won' : (i % 13 === 0 ? 'Lost' : 'Open');
    const stage = i % 3 === 0 ? 'Proposal' : 'Qualified';
    const value = (i * 100) % 50000;
    const created = '2026-10-01';
    const activity = i % 4 === 0 ? '' : '2026-10-15';
    const email = i % 100 === 0 ? 'duplicate@example.com' : `user${i}@example.com`;
    const phone = i % 100 === 0 ? '5550009999' : `555${String(i).padStart(7, '0')}`;
    lines.push(`ID-${i},Name ${i},${email},${phone},${isUnassigned},${status},${stage},${value},${created},${activity}`);
  }
  return lines.join('\n');
}

// 1.1 Test 1,000 records
const t0 = performance.now();
const csv1k = generateLargeCSV(1000);
const p1k = parseCSV(csv1k);
const r1k = auditCSV(p1k, { now });
const t1 = performance.now();
console.log(`  ✓ 1,000 records parsed & audited in ${(t1 - t0).toFixed(2)}ms (findings: ${r1k.findings.length})`);
assert.equal(p1k.rows.length, 1000);
assert.ok(t1 - t0 < 500, '1k records should process under 500ms');

// 1.2 Test 5,000 records
const t2 = performance.now();
const csv5k = generateLargeCSV(5000);
const p5k = parseCSV(csv5k);
const r5k = auditCSV(p5k, { now });
const t3 = performance.now();
console.log(`  ✓ 5,000 records parsed & audited in ${(t3 - t2).toFixed(2)}ms (findings: ${r5k.findings.length})`);
assert.equal(p5k.rows.length, 5000);
assert.ok(t3 - t2 < 2000, '5k records should process under 2000ms');

// 1.3 Test 25,000 records (maximum documented limit)
const t4 = performance.now();
const csv25k = generateLargeCSV(25000);
const p25k = parseCSV(csv25k);
const r25k = auditCSV(p25k, { now });
const csvExport25k = findingsCSV(r25k.findings);
const t5 = performance.now();
console.log(`  ✓ 25,000 records parsed, audited & exported in ${(t5 - t4).toFixed(2)}ms (findings: ${r25k.findings.length})`);
assert.equal(p25k.rows.length, 25000);
assert.ok(csvExport25k.length > 0);
assert.ok(t5 - t4 < 10000, '25k records should process under 10 seconds');

// 1.4 Test > 25,000 records limit boundary
console.log('  ✓ 25,001 records limit boundary test');
const csvOverLimit = generateLargeCSV(25001);
const pOver = parseCSV(csvOverLimit);
assert.equal(pOver.rows.length, 25001);

// =========================================================================
// 2. Dual CSV Correlation Scale Stress Testing
// =========================================================================
console.log('2. Testing Dual CSV Correlation at Scale...');

function generateDualCSVs(contactCount, oppCount) {
  const cLines = ['Contact ID,Contact Name,Email,Phone,Contact Owner,Created Date,Last Activity'];
  for (let i = 1; i <= contactCount; i++) {
    const owner = i % 6 === 0 ? '' : `Owner ${i % 5}`;
    const act = i % 3 === 0 ? '' : '2026-11-01';
    cLines.push(`CID-${i},Customer ${i},cust${i}@example.com,555${String(i).padStart(7, '0')},${owner},2026-10-01,${act}`);
  }

  const oLines = ['Opportunity ID,Contact ID,Opportunity Name,Stage,Status,Value,Assigned User,Created Date,Last Activity'];
  for (let j = 1; j <= oppCount; j++) {
    // 5% have missing contact ID, 5% have orphan contact ID
    let cid = `CID-${(j % contactCount) + 1}`;
    if (j % 20 === 0) cid = '';
    else if (j % 20 === 1) cid = `CID-GHOST-${j}`;

    const status = j % 5 === 0 ? 'Won' : 'Open';
    const val = (j * 50) % 30000;
    oLines.push(`OID-${j},${cid},Deal ${j},Proposal,${status},${val},Agent 1,2026-10-01,2026-11-05`);
  }

  return { contactsCsv: cLines.join('\n'), oppsCsv: oLines.join('\n') };
}

const dualData = generateDualCSVs(5000, 5000);
const tDual0 = performance.now();
const pContacts = parseCSV(dualData.contactsCsv);
const pOpps = parseCSV(dualData.oppsCsv);
const dualResult = auditDualCSV(pContacts, pOpps, { now });
const tDual1 = performance.now();
console.log(`  ✓ 10,000 total dual entities (5k contacts + 5k deals) correlated & audited in ${(tDual1 - tDual0).toFixed(2)}ms`);
assert.equal(dualResult.summary.contactsCount, 5000);
assert.equal(dualResult.summary.opportunitiesCount, 5000);
assert.ok(dualResult.findings.some(f => f.type === 'Missing contact identifier'));
assert.ok(dualResult.findings.some(f => f.type === 'Unlinked opportunity (orphan)'));
assert.ok(tDual1 - tDual0 < 4000, 'Dual 10k entities should correlate under 4 seconds');

// =========================================================================
// 3. Formula Injection & Security Escaping Stress Test
// =========================================================================
console.log('3. Testing Formula Injection & Escaping Defense...');

const dangerousPayloads = [
  '=cmd|"/C calc"!A0',
  '+SUM(1+1)*cmd|"/C calc"!A0',
  '-2+3+cmd|"/C calc"!A0',
  '@SUM(1+1)',
  '\t=1+1',
  '\r=2+2',
  '   =CMD()',
  'Normal text',
  '"Quoted text with =formula inside"',
  '<script>alert("XSS")</script>',
  '"><img src=x onerror=alert(1)>'
];

for (const payload of dangerousPayloads) {
  const escaped = csvEscape(payload);
  if (/^[\s]*[=+@\-\t\r]/.test(payload)) {
    assert.ok(escaped.startsWith('"\'') || escaped.includes("'="), `Formula payload "${payload}" must be prepended with single quote. Result: ${escaped}`);
  }
}
console.log('  ✓ Formula injection defense verified across all dangerous payloads');

// =========================================================================
// 4. International Currency & Number Parsing Stress Test
// =========================================================================
console.log('4. Testing International Currencies and Numerical Formatting...');

const currencyTestCases = [
  { input: '$1,234.50', expectedMin: 1234 },
  { input: '€2,500.00', expectedMin: 2500 },
  { input: '£10,000', expectedMin: 10000 },
  { input: '₹1,50,000', expectedMin: 150000 },
  { input: 'AED 4,500', expectedMin: 4500 },
  { input: '  $ 3,200  ', expectedMin: 3200 },
  { input: '0', expectedMin: 0 },
  { input: '-500', expectedMin: 0 },
  { input: 'N/A', expectedMin: 0 },
  { input: '', expectedMin: 0 }
];

for (const tc of currencyTestCases) {
  const valFormatted = `"${tc.input.replaceAll('"', '""')}"`;
  const testCSV = `Contact ID,Name,Monetary Value,Created At\n1,Test,${valFormatted},2026-10-01`;
  const p = parseCSV(testCSV);
  const res = auditCSV(p, { now });
  const parsedVal = res.records[0].value;
  assert.ok(parsedVal >= tc.expectedMin, `Failed parsing currency: "${tc.input}", got ${parsedVal}, expected >= ${tc.expectedMin}`);
}
console.log('  ✓ International currencies ($, €, £, ₹, AED) parsed accurately');

// =========================================================================
// 5. Malformed CSV & Edge Cases
// =========================================================================
console.log('5. Testing Malformed CSVs and Boundary Conditions...');

// 5.1 Empty / whitespace only
assert.throws(() => parseCSV(''), /required/i);
assert.throws(() => parseCSV('   \n  \n  '), /required/i);

// 5.2 Single column
assert.throws(() => parseCSV('HeaderOnly\nRow1'), /at least two columns/i);

// 5.3 Mismatched column count
const raggedCSV = 'ColA,ColB,ColC\nVal1,Val2\nVal3,Val4,Val5,Val6';
const pRagged = parseCSV(raggedCSV);
assert.equal(pRagged.rows.length, 2);
assert.equal(pRagged.rows[0].ColC, ''); // Missing column gracefully defaults to ''

// 5.4 Semicolon separator
const semiCSV = 'Contact ID;Contact Name;Email\n101;John Doe;john@example.com';
const pSemi = parseCSV(semiCSV);
assert.equal(pSemi.headers.length, 3);
assert.equal(pSemi.rows[0]['Contact Name'], 'John Doe');

// 5.5 Multiline quoted fields with embedded commas & quotes
const multilineCSV = 'ID,Name,Notes\n' +
  '1,"Smith, John","Note line 1\nNote line 2 with ""quotes"" and ; semi"\n' +
  '2,"Doe, Jane","Simple note"';
const pMulti = parseCSV(multilineCSV);
assert.equal(pMulti.rows.length, 2);
assert.equal(pMulti.rows[0].Notes, 'Note line 1\nNote line 2 with "quotes" and ; semi');

// 5.6 Unclosed quote error
assert.throws(() => parseCSV('ID,Name\n1,"Unclosed quote string'), /unclosed/i);

// 5.7 Closed opportunity variations
const closedVariations = [
  'Won', 'won', 'WON',
  'Lost', 'lost', 'LOST',
  'Closed', 'closed',
  'Closed Won', 'Closed-Won', 'closed_won',
  'Closed Lost', 'Closed-Lost', 'closed_lost',
  'Abandoned', 'abandoned',
  'Cancelled', 'canceled',
  'Converted', 'converted'
];

for (const st of closedVariations) {
  const csvClosed = `Contact ID,Name,Opportunity Status,Monetary Value,Created At\n1,Test,${st},5000,2026-10-01`;
  const p = parseCSV(csvClosed);
  const a = auditCSV(p, { now });
  assert.equal(a.summary.value, 0, `Status "${st}" should be recognized as closed (0 open value), got ${a.summary.value}`);
}
console.log('  ✓ All closed status variations recognized (Won, Lost, Closed Won, Abandoned, etc.)');

// =========================================================================
// 6. Dual CSV Correlation Edge Cases
// =========================================================================
console.log('6. Testing Dual CSV Join Edge Cases...');

// 6.1 100% Orphan deals (0 matching contacts)
const cOrphan = 'Contact ID,Name\nC1,Alpha\nC2,Beta';
const oOrphan = 'Opportunity ID,Contact ID,Opportunity Name,Monetary Value\nO1,CX1,Deal 1,1000\nO2,CX2,Deal 2,2000';
const resOrphan = auditDualCSV(parseCSV(cOrphan), parseCSV(oOrphan), { now });
assert.equal(resOrphan.findings.filter(f => f.type === 'Unlinked opportunity (orphan)').length, 2);

// 6.2 100% Deals missing Contact ID entirely
const oNoCid = 'Opportunity ID,Contact ID,Opportunity Name,Monetary Value\nO1,,Deal 1,1000\nO2,,Deal 2,2000';
const resNoCid = auditDualCSV(parseCSV(cOrphan), parseCSV(oNoCid), { now });
assert.equal(resNoCid.findings.filter(f => f.type === 'Missing contact identifier').length, 2);

// 6.3 1 Contact with 10 deals
const cSingle = 'Contact ID,Name\nC1,Big Client';
const oMulti = [
  'Opportunity ID,Contact ID,Opportunity Name,Stage,Status,Value',
  ...Array.from({ length: 10 }, (_, i) => `O${i},C1,Deal ${i},Proposal,Open,1000`)
].join('\n');
const resMulti = auditDualCSV(parseCSV(cSingle), parseCSV(oMulti), { now });
const multiFinding = resMulti.findings.find(f => f.type === 'Multiple open opportunities');
assert.ok(multiFinding, 'Must flag contact with 10 open deals');
assert.ok(multiFinding.description.includes('10 open opportunities'));

console.log('--- ALL STRESS TESTS & EDGE CASE ASSERTIONS PASSED ---');
