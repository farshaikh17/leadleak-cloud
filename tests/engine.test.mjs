import assert from 'node:assert/strict';
import {parseCSV,autoMap,auditCSV,auditDualCSV,findingsCSV} from '../public/engine.mjs';
const now=new Date('2026-11-18T12:00:00Z');
const csv='Contact ID,Contact Name,Email,Phone,Assigned To,Opportunity Status,Pipeline Stage,Monetary Value,Created At,Last Activity\n'+
'1,One,one@example.com,9991122334,,Open,Qualified,3000,2026-10-01,\n'+
'2,Two,two@example.com,9991122335,Alex,Open,Proposal,2000,2026-10-01,2026-10-20\n'+
'3,Three,three@example.com,9991122336,Alex,Won,Won,9000,2026-10-01,\n'+
'4,Duplicate,one@example.com,9991122334,Jesse,Open,New lead,1500,2026-11-17,2026-11-17';
const p=parseCSV(csv);assert.equal(p.rows.length,4);assert.equal(autoMap(p.headers).activity,'Last Activity');
const r=auditCSV(p,{now});
assert.equal(r.summary.records,4);assert.equal(r.summary.value,6500); // 3000 + 2000 + 1500, exclude won
assert.equal(r.summary.unassigned,1);
assert.ok(r.findings.some(f=>f.type==='No activity recorded'&&f.uid==='1'));
assert.ok(r.findings.some(f=>f.type==='Stale follow-up'&&f.uid==='2'));
assert.ok(!r.findings.some(f=>f.uid==='3'));
assert.equal(r.findings.filter(f=>f.type==='Duplicate email').length,2);
assert.equal(r.findings.filter(f=>f.type==='Duplicate phone').length,2);
assert.ok(findingsCSV([{severity:'high',type:'=CMD()',name:'Name',row:2,stage:'',owner:'',value:3,description:'',action:''}]).includes("'=CMD()"));
assert.equal(parseCSV('Name;Notes\n"Jane; Doe";"line 1\nline 2"').rows[0].Notes,'line 1\nline 2');
assert.throws(()=>parseCSV('Name,Notes\n"unclosed,test'),/unclosed/i);

// Provenance checks on single CSV audit
assert.ok(r.findings.every(f => typeof f.rule === 'string' && f.rule.length > 0), 'All findings must have a rule identifier');
assert.ok(r.findings.every(f => Array.isArray(f.sourceFields) && f.sourceFields.length > 0), 'All findings must have sourceFields');

// Dual CSV export correlation test
const contactsCsv = 'Contact ID,Contact Name,Email,Phone,Contact Owner,Created Date,Last Activity\n' +
'C01,Alice Smith,alice@example.test,5551110001,Sam,2026-10-01,2026-11-10\n' +
'C02,Bob Jones,bob@example.test,5551110002,,2026-10-01,\n' +
',No Id Contact,noid@example.test,5551110003,Alex,2026-10-05,2026-11-01';

const oppsCsv = 'Opportunity ID,Contact ID,Opportunity Name,Stage,Status,Value,Assigned User,Created Date,Last Activity\n' +
'OP01,C01,Enterprise Deal,Qualified,Open,10000,Sam,2026-10-01,2026-11-10\n' +
'OP02,C02,Growth Deal,Proposal,Open,5000,,2026-10-01,\n' +
'OP03,,Unlinked Deal No Contact ID,Discovery,Open,3000,Sam,2026-10-01,2026-11-01\n' +
'OP04,C999,Orphan Deal,Discovery,Open,2000,Sam,2026-10-01,2026-11-01\n' +
'OP05,C01,Add-on Deal,Proposal,Open,1500,Sam,2026-10-01,2026-11-10';

const contactsParsed = parseCSV(contactsCsv);
const oppsParsed = parseCSV(oppsCsv);

const dualResult = auditDualCSV(contactsParsed, oppsParsed, {now});
assert.ok(dualResult, 'Dual audit result must be returned');
assert.equal(dualResult.summary.contactsCount, 3);
assert.equal(dualResult.summary.opportunitiesCount, 5);

// Check identifier warnings
const missingIdFinding = dualResult.findings.find(f => f.type === 'Missing contact identifier');
assert.ok(missingIdFinding, 'Must identify opportunity with missing contact ID');
assert.equal(missingIdFinding.severity, 'high');
assert.ok(missingIdFinding.description.includes('OP03') || missingIdFinding.description.includes('Unlinked Deal No Contact ID'));

const orphanFinding = dualResult.findings.find(f => f.type === 'Unlinked opportunity (orphan)');
assert.ok(orphanFinding, 'Must identify opportunity referencing non-existent contact ID');
assert.ok(orphanFinding.description.includes('C999'));

const missingContactIdWarning = dualResult.findings.find(f => f.type === 'Missing contact record identifier');
assert.ok(missingContactIdWarning, 'Must identify contact record missing primary Contact ID');

// Check multiple open opportunities on single contact
const multiDealFinding = dualResult.findings.find(f => f.type === 'Multiple open opportunities');
assert.ok(multiDealFinding, 'Must flag contact with multiple open deals to prevent double-counting assumptions');
assert.ok(multiDealFinding.description.includes('2 open opportunities'));

// Check correlation: OP02 linked to C02 (which is unassigned and has blank activity)
const unassignedDeal = dualResult.findings.find(f => f.type === 'Unassigned lead' && f.uid === 'OP02');
assert.ok(unassignedDeal, 'Must identify unassigned deal OP02');

// Check missing activity column behaviour: absent activity column MUST NOT flag "No activity recorded"
const noActivityCSV = 'Contact ID,Contact Name,Email,Phone,Assigned To,Opportunity Status,Pipeline Stage,Monetary Value,Created At\n' +
'10,No Activity Col,user@test.org,5550001,Agent,Open,Qualified,2000,2026-10-01';
const parsedNoAct = parseCSV(noActivityCSV);
const auditNoAct = auditCSV(parsedNoAct, {now});
assert.equal(auditNoAct.summary.hasActivity, false);
assert.ok(!auditNoAct.findings.some(f => f.type === 'No activity recorded' || f.type === 'Stale follow-up'), 'Must not make assumptions about absent activity logs');

console.log('LeadLeak engine tests: PASS');
