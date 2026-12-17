/** LeadLeak deterministic, read-only CSV audit engine. No network or AI services. */
const ALIASES = {
  id: ['id','contact id','contactid','opportunity id','opportunityid','record id'],
  contactId: ['contact id','contactid','contact_id','contact fk','contactfk','associated contact id','associated contact','contact'],
  name: ['contact name','contactname','opportunity name','opportunityname','deal name','dealname','full name','fullname','name','first name','firstname'],
  email: ['email','email address','emailaddress'],
  phone: ['phone','phone number','phonenumber','mobile','mobile number','mobilenumber'],
  owner: ['assigned to','assignedto','owner','assigned user','assigneduser','contact owner','contactowner','deal owner','dealowner','user'],
  status: ['status','opportunity status','opportunitystatus','deal status','dealstatus','lead status','leadstatus'],
  stage: ['stage','pipeline stage','pipelinestage','stage name','stagename','pipeline'],
  value: ['value','monetary value','monetaryvalue','opportunity value','opportunityvalue','deal value','dealvalue','amount','lead value','leadvalue'],
  created: ['created at','createdat','date created','datecreated','created date','createddate','created','date added','dateadded'],
  activity: ['last activity','lastactivity','last activity at','lastactivityat','last contacted','lastcontacted','last contact date','lastcontactdate','last touch','lasttouch','last communication','lastcommunication','last status update','last status update date'],
};

const key = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const ALIAS_KEYS = Object.fromEntries(Object.entries(ALIASES).map(([field, a]) => [field,new Set(a.map(key))]));

export function parseCSV(input) {
  if(typeof input !== 'string') throw new Error('CSV content must be text.');
  const text = input.replace(/^\uFEFF/,'');
  const firstLine = text.split(/\r?\n/,1)[0] || '';
  const sep = (firstLine.match(/;/g)||[]).length > (firstLine.match(/,/g)||[]).length ? ';' : ',';
  const rows=[]; let fields=[],value='',quoted=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==='"'){
      if(quoted && text[i+1]==='"'){value+='"';i++;}
      else if(quoted){quoted=false;}
      else if(!value){quoted=true;}
      else value+='"';
    } else if(c===sep && !quoted){fields.push(value);value='';}
    else if((c==='\n'||c==='\r')&&!quoted){
      if(c==='\r'&&text[i+1]==='\n')i++;
      fields.push(value); value='';
      if(fields.some(v=>v.trim()))rows.push(fields);
      fields=[];
    } else value+=c;
  }
  if(quoted)throw new Error('The CSV has an unclosed quoted field.');
  fields.push(value);if(fields.some(v=>v.trim()))rows.push(fields);
  if(rows.length<2)throw new Error('A CSV header and at least one data row are required.');
  const headers=rows.shift().map(s=>s.trim());
  if(headers.length<2)throw new Error('Expected a CSV with at least two columns.');
  return {headers, rows:rows.map((cells,i)=>Object.fromEntries(headers.map((h,j)=>[h, (cells[j]??'').trim()]).concat([['_row',i+2]])))};
}

export function autoMap(headers, type = 'combined'){
  const out={};const used=new Set();
  const fieldOrder = type === 'opportunity'
    ? ['contactId','id','name','stage','status','value','owner','created','activity']
    : (type === 'contact'
      ? ['id','name','email','phone','owner','created','activity']
      : ['id','name','email','phone','owner','status','stage','value','created','activity']);

  for(const field of fieldOrder){
    const aliases = ALIAS_KEYS[field];
    if(!aliases) continue;
    let h;
    if(type === 'opportunity' && field === 'id'){
      h = headers.find(hdr => !used.has(hdr) && ['opportunity id','opportunityid','deal id','id','record id'].some(a => key(a) === key(hdr)));
    }
    if(!h){
      h = headers.find(hdr => aliases.has(key(hdr)) && !used.has(hdr));
    }
    if(h){ out[field] = h; used.add(h); }
  }
  return out;
}

function validDate(value){
  if(!value)return null;
  const t=Date.parse(value);
  return Number.isFinite(t)?new Date(t):null;
}

function numeric(value){
  if(value === null || value === undefined || value === '') return 0;
  // Clean currency symbols, abbreviations, and thousands separators ($, €, £, ₹, AED, etc.)
  const cleaned = String(value).replace(/[^0-9.-]/g,'');
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

const daysBetween=(from,to)=>Math.floor((to.getTime()-from.getTime())/86400000);
const normPhone=p=>String(p||'').replace(/[^0-9]/g,'');
const isClosed=s=>/^(won|lost|closed|closed[\s_-]?(won|lost)|abandoned|deleted|cancelled|canceled|converted)$/i.test(String(s||'').trim());
const sev={high:0,medium:1,low:2};

export function auditCSV(parsed, opts={}){
  const now=opts.now instanceof Date?opts.now:new Date();
  const m=opts.mapping||autoMap(parsed.headers, 'combined');
  const records=parsed.rows.map((r,i)=>({
    uid:String(r[m.id]||`row-${i+2}`), row:Number(r._row)||i+2,
    name:String(r[m.name]||r[m.email]||`Record ${i+1}`),
    email:String(r[m.email]||'').trim(),phone:String(r[m.phone]||'').trim(),
    owner:String(r[m.owner]||'').trim(),status:String(r[m.status]||'').trim(),
    stage:String(r[m.stage]||'').trim(),value:numeric(r[m.value]),
    created:validDate(r[m.created]),activity:validDate(r[m.activity]),
    activityBlank:!!m.activity&&!String(r[m.activity]||'').trim(),
    closed:!!m.status&&isClosed(String(r[m.status]||'')),
    raw: r
  }));
  const findings=[];
  function add(type,severity,r,description,next,rule,sourceFields,days){
    findings.push({
      id:`${type}-${r.row}`,type,severity,row:r.row,uid:r.uid,
      name:r.name,stage:r.stage||'—',value:r.closed?0:r.value,
      description,action:next,days:days??null,owner:r.owner||'Unassigned',
      rule: rule || type.toLowerCase().replace(/[^a-z0-9]/g, '-'),
      sourceFields: sourceFields || [],
      file: 'single'
    });
  }
  for(const r of records){
    if(r.closed)continue;
    if(m.owner&&!r.owner)add('Unassigned lead','high',r,'The owner column is blank.','Confirm the responsible owner and assign if appropriate.','unassigned-lead',[m.owner]);
    if(m.created&&m.activity&&r.activityBlank&&r.created&&daysBetween(r.created,now)>=3){
      const d=daysBetween(r.created,now);
      add('No activity recorded','high',r,`Created ${d} days ago; the imported activity field is blank. This does not prove no contact happened.`, 'Check conversation and call history before following up.','no-activity-recorded',[m.created, m.activity],d);
    } else if(m.activity&&r.activity){
      const d=daysBetween(r.activity,now);
      if(d>=14)add('Stale follow-up','medium',r,`Latest activity in the import is ${d} days old.`, 'Review the record and decide whether another touch is appropriate.','stale-followup',[m.activity],d);
    }
    if(m.email&&m.phone&&!r.email&&!r.phone)
      add('Missing contact method','high',r,'Both email and phone columns are blank.','Check whether a valid contact method exists elsewhere.','missing-contact-method',[m.email, m.phone]);
    if(m.created&&m.stage&&r.created&&daysBetween(r.created,now)>=21&&!r.closed&&r.stage&&!/^(new|new lead|inquiry|enquiry)$/i.test(r.stage)){
      const d=daysBetween(r.created,now);
      add('Long-open opportunity','medium',r,`This ${r.stage} record was created ${d} days ago and is not marked closed.`, 'Verify stage progression and the expected sales cycle.','long-open-opportunity',[m.created, m.stage],d);
    }
  }
  for(const [f,col,normalize,ruleKey] of [
    ['Duplicate email','email',v=>v.trim().toLowerCase(),'duplicate-email'],
    ['Duplicate phone','phone',normPhone,'duplicate-phone']
  ]){
    if(!m[col])continue;
    const seen=new Map();
    for(const r of records){
      const v=normalize(r[col]);if(!v|| (col==='phone'&&v.length<7))continue;
      if(!seen.has(v))seen.set(v,[]);seen.get(v).push(r);
    }
    for(const group of seen.values())if(group.length>1){
      const ids=new Set(group.map(r=>r.uid));if(ids.size<2)continue;
      for(const r of group)add(f,'medium',r,`Matches ${group.length-1} other imported record(s).`, 'Review potential duplicates before merging any records.',ruleKey,[m[col]]);
    }
  }
  findings.sort((a,b)=>sev[a.severity]-sev[b.severity]||b.value-a.value||a.row-b.row);
  const flaggedIds=new Set(findings.map(f=>f.row));
  const flagged=records.filter(r=>flaggedIds.has(r.row));
  const atRiskValue=flagged.reduce((sum,r)=>sum+(r.closed?0:r.value),0);
  const count=type=>findings.filter(f=>f.type===type).length;
  return {
    mode: 'single',
    records,
    findings,
    mapping:m,
    summary:{
      records:records.length,
      flagged:flagged.length,
      signals:findings.length,
      value:atRiskValue,
      unassigned:count('Unassigned lead'),
      high:findings.filter(f=>f.severity==='high').length,
      unknownValue:!m.value,
      hasActivity:!!m.activity
    },
    types:[...new Set(findings.map(f=>f.type))]
  };
}

export function auditDualCSV(contactsParsed, oppsParsed, opts = {}) {
  const now = opts.now instanceof Date ? opts.now : new Date();
  const cMap = opts.contactsMapping || autoMap(contactsParsed.headers, 'contact');
  const oMap = opts.oppsMapping || autoMap(oppsParsed.headers, 'opportunity');
  
  const findings = [];
  function add(type, severity, p) {
    findings.push({
      id: `${type}-${p.file}-${p.row}`,
      type,
      severity,
      row: p.row,
      uid: String(p.uid || `row-${p.row}`),
      name: p.name || 'Unnamed Record',
      stage: p.stage || '—',
      value: p.closed ? 0 : (p.value || 0),
      description: p.description,
      action: p.action,
      days: p.days ?? null,
      owner: p.owner || 'Unassigned',
      rule: p.rule || type.toLowerCase().replace(/[^a-z0-9]/g, '-'),
      sourceFields: p.sourceFields || [],
      file: p.file,
      contactId: p.contactId || null
    });
  }

  // 1. Process contacts
  const contacts = contactsParsed.rows.map((r, i) => {
    const rawId = String(r[cMap.id] || '').trim();
    const rowNum = Number(r._row) || i + 2;
    const name = String(r[cMap.name] || r[cMap.email] || `Contact ${i + 1}`).trim();
    const contact = {
      uid: rawId || `contact-row-${rowNum}`,
      id: rawId,
      row: rowNum,
      name,
      email: String(r[cMap.email] || '').trim(),
      phone: String(r[cMap.phone] || '').trim(),
      owner: String(r[cMap.owner] || '').trim(),
      created: validDate(r[cMap.created]),
      activity: validDate(r[cMap.activity]),
      activityBlank: !!cMap.activity && !String(r[cMap.activity] || '').trim(),
      linkedOpportunities: [],
      raw: r
    };

    if (!rawId) {
      add('Missing contact record identifier', 'medium', {
        file: 'contacts',
        row: rowNum,
        uid: contact.uid,
        name: contact.name,
        stage: '—',
        owner: contact.owner,
        value: 0,
        description: `Contact row ${rowNum} ("${contact.name}") is missing a primary Contact ID; cannot correlate with opportunities.`,
        action: 'Ensure Contact ID is exported from HighLevel to enable opportunity correlation.',
        rule: 'missing-contact-record-id',
        sourceFields: [cMap.id || 'Contact ID']
      });
    }

    return contact;
  });

  const contactsById = new Map();
  for (const c of contacts) {
    if (c.id) {
      if (!contactsById.has(c.id)) contactsById.set(c.id, []);
      contactsById.get(c.id).push(c);
    }
  }

  // 2. Process opportunities
  const opportunities = oppsParsed.rows.map((r, i) => {
    const oppId = String(r[oMap.id] || `opp-row-${i + 2}`).trim();
    const contactFk = String(r[oMap.contactId] || '').trim();
    const rowNum = Number(r._row) || i + 2;
    const name = String(r[oMap.name] || `Opportunity ${i + 1}`).trim();
    const closed = !!oMap.status && isClosed(String(r[oMap.status] || ''));
    const val = numeric(r[oMap.value]);
    const created = validDate(r[oMap.created]);
    const activity = validDate(r[oMap.activity]);
    const owner = String(r[oMap.owner] || '').trim();
    const stage = String(r[oMap.stage] || '').trim();

    return {
      uid: oppId,
      id: oppId,
      contactId: contactFk,
      row: rowNum,
      name,
      stage,
      status: String(r[oMap.status] || '').trim(),
      closed,
      value: val,
      created,
      activity,
      activityBlank: !!oMap.activity && !String(r[oMap.activity] || '').trim(),
      owner,
      raw: r
    };
  });

  // 3. Correlate opportunities to contacts
  for (const opp of opportunities) {
    if (!opp.contactId) {
      add('Missing contact identifier', 'high', {
        file: 'opportunities',
        row: opp.row,
        uid: opp.uid,
        name: opp.name,
        stage: opp.stage,
        owner: opp.owner,
        value: opp.closed ? 0 : opp.value,
        closed: opp.closed,
        description: `Opportunity "${opp.name}" (row ${opp.row}, ID: ${opp.id}) is missing a Contact ID. It cannot be correlated with a contact.`,
        action: 'Add or export the associated Contact ID in HighLevel.',
        rule: 'missing-contact-identifier',
        sourceFields: [oMap.contactId || 'Contact ID']
      });
      continue;
    }

    const matchedContacts = contactsById.get(opp.contactId);
    if (!matchedContacts || matchedContacts.length === 0) {
      add('Unlinked opportunity (orphan)', 'medium', {
        file: 'opportunities',
        row: opp.row,
        uid: opp.uid,
        name: opp.name,
        stage: opp.stage,
        owner: opp.owner,
        value: opp.closed ? 0 : opp.value,
        closed: opp.closed,
        description: `Opportunity references Contact ID "${opp.contactId}", which is not present in the imported Contacts file.`,
        action: 'Check whether the contact smart list export excluded this contact.',
        rule: 'unlinked-opportunity',
        sourceFields: [oMap.contactId || 'Contact ID']
      });
    } else {
      for (const c of matchedContacts) {
        c.linkedOpportunities.push(opp);
        opp.linkedContact = c;
      }
    }
  }

  // 4. Check multiple open opportunities per contact
  for (const c of contacts) {
    const openOpps = c.linkedOpportunities.filter(o => !o.closed);
    if (openOpps.length > 1) {
      const totalVal = openOpps.reduce((sum, o) => sum + o.value, 0);
      add('Multiple open opportunities', 'medium', {
        file: 'contacts',
        row: c.row,
        uid: c.uid,
        name: c.name,
        stage: openOpps.map(o => o.stage).filter(Boolean).join(', ') || 'Multiple',
        owner: c.owner || openOpps[0]?.owner || 'Unassigned',
        value: totalVal,
        description: `Contact "${c.name}" (ID ${c.id}) is associated with ${openOpps.length} open opportunities totaling ${totalVal > 0 ? '$' + Math.round(totalVal).toLocaleString() : 'unspecified value'}. Reconcile identifiers before relying on totals to avoid double counting.`,
        action: 'Review deals in HighLevel to verify whether each represents an active unique opportunity.',
        rule: 'multiple-open-deals',
        sourceFields: [cMap.id || 'Contact ID', oMap.contactId || 'Contact ID', oMap.value || 'Monetary Value'].filter(Boolean)
      });
    }
  }

  // 5. Evaluate opportunity hygiene signals
  const hasActivityCol = !!(cMap.activity || oMap.activity);
  for (const opp of opportunities) {
    if (opp.closed) continue;
    const c = opp.linkedContact;
    const effectiveOwner = opp.owner || c?.owner || '';
    if ((oMap.owner || cMap.owner) && !effectiveOwner) {
      add('Unassigned lead', 'high', {
        file: 'opportunities',
        row: opp.row,
        uid: opp.uid,
        name: `${opp.name}${c ? ` (${c.name})` : ''}`,
        stage: opp.stage,
        owner: 'Unassigned',
        value: opp.value,
        description: 'No owner is assigned to this open opportunity or its linked contact record.',
        action: 'Assign a sales rep or CRM user in HighLevel.',
        rule: 'unassigned-lead',
        sourceFields: [oMap.owner || cMap.owner || 'Assigned To'].filter(Boolean)
      });
    }

    // Activity check: only run if an activity column was actually provided!
    if (hasActivityCol) {
      const oppAct = opp.activity;
      const cAct = c?.activity;
      const latestAct = (oppAct && cAct) ? (oppAct > cAct ? oppAct : cAct) : (oppAct || cAct);
      const isBlank = (opp.activityBlank && (!c || c.activityBlank || !cMap.activity));

      const effectiveCreated = opp.created || c?.created;
      if (isBlank && effectiveCreated && daysBetween(effectiveCreated, now) >= 3) {
        const d = daysBetween(effectiveCreated, now);
        add('No activity recorded', 'high', {
          file: 'opportunities',
          row: opp.row,
          uid: opp.uid,
          name: `${opp.name}${c ? ` (${c.name})` : ''}`,
          stage: opp.stage,
          owner: effectiveOwner || 'Unassigned',
          value: opp.value,
          description: `Created ${d} days ago; the imported activity field is blank. This does not prove no contact happened.`,
          action: 'Check conversation and call history before following up.',
          rule: 'no-activity-recorded',
          sourceFields: [oMap.created || cMap.created, oMap.activity || cMap.activity].filter(Boolean),
          days: d
        });
      } else if (latestAct) {
        const d = daysBetween(latestAct, now);
        if (d >= 14) {
          add('Stale follow-up', 'medium', {
            file: 'opportunities',
            row: opp.row,
            uid: opp.uid,
            name: `${opp.name}${c ? ` (${c.name})` : ''}`,
            stage: opp.stage,
            owner: effectiveOwner || 'Unassigned',
            value: opp.value,
            description: `Latest activity in the import is ${d} days old.`,
            action: 'Review the record and decide whether another touch is appropriate.',
            rule: 'stale-followup',
            sourceFields: [oMap.activity || cMap.activity].filter(Boolean),
            days: d
          });
        }
      }
    }

    // Missing contact method
    const email = c?.email || '';
    const phone = c?.phone || '';
    if ((cMap.email || cMap.phone) && !email && !phone) {
      add('Missing contact method', 'high', {
        file: 'opportunities',
        row: opp.row,
        uid: opp.uid,
        name: `${opp.name}${c ? ` (${c.name})` : ''}`,
        stage: opp.stage,
        owner: effectiveOwner || 'Unassigned',
        value: opp.value,
        description: 'Both email and phone columns are blank for this contact/opportunity.',
        action: 'Check whether a valid contact method exists elsewhere.',
        rule: 'missing-contact-method',
        sourceFields: [cMap.email, cMap.phone].filter(Boolean)
      });
    }

    // Long open opportunity
    if (opp.created && opp.stage && daysBetween(opp.created, now) >= 21 && !opp.closed && !/^(new|new lead|inquiry|enquiry)$/i.test(opp.stage)) {
      const d = daysBetween(opp.created, now);
      add('Long-open opportunity', 'medium', {
        file: 'opportunities',
        row: opp.row,
        uid: opp.uid,
        name: `${opp.name}${c ? ` (${c.name})` : ''}`,
        stage: opp.stage,
        owner: effectiveOwner || 'Unassigned',
        value: opp.value,
        description: `This ${opp.stage} record was created ${d} days ago and is not marked closed.`,
        action: 'Verify stage progression and the expected sales cycle.',
        rule: 'long-open-opportunity',
        sourceFields: [oMap.created, oMap.stage].filter(Boolean),
        days: d
      });
    }
  }

  // 6. Contact-level duplicate checks
  for (const [f, col, normalize, ruleKey] of [
    ['Duplicate email', 'email', v => v.trim().toLowerCase(), 'duplicate-email'],
    ['Duplicate phone', 'phone', normPhone, 'duplicate-phone']
  ]) {
    if (!cMap[col]) continue;
    const seen = new Map();
    for (const c of contacts) {
      const v = normalize(c[col]);
      if (!v || (col === 'phone' && v.length < 7)) continue;
      if (!seen.has(v)) seen.set(v, []);
      seen.get(v).push(c);
    }
    for (const group of seen.values()) {
      if (group.length > 1) {
        const ids = new Set(group.map(c => c.uid));
        if (ids.size < 2) continue;
        for (const c of group) {
          add(f, 'medium', {
            file: 'contacts',
            row: c.row,
            uid: c.uid,
            name: c.name,
            stage: '—',
            owner: c.owner || 'Unassigned',
            value: 0,
            description: `Matches ${group.length - 1} other imported contact record(s).`,
            action: 'Review potential duplicate contacts before merging records in HighLevel.',
            rule: ruleKey,
            sourceFields: [cMap[col]]
          });
        }
      }
    }
  }

  findings.sort((a,b) => sev[a.severity] - sev[b.severity] || b.value - a.value || a.row - b.row);

  const flaggedOppIds = new Set(findings.filter(f => f.file === 'opportunities').map(f => f.row));
  const flaggedOpps = opportunities.filter(o => flaggedOppIds.has(o.row));
  const atRiskValue = flaggedOpps.reduce((sum, o) => sum + (o.closed ? 0 : o.value), 0);
  const count = type => findings.filter(f => f.type === type).length;

  return {
    mode: 'dual',
    contacts,
    opportunities,
    findings,
    contactsMapping: cMap,
    oppsMapping: oMap,
    summary: {
      records: contacts.length + opportunities.length,
      contactsCount: contacts.length,
      opportunitiesCount: opportunities.length,
      flagged: new Set(findings.map(f => `${f.file}-${f.row}`)).size,
      signals: findings.length,
      value: atRiskValue,
      unassigned: count('Unassigned lead'),
      high: findings.filter(f => f.severity === 'high').length,
      unknownValue: !oMap.value,
      hasActivity: hasActivityCol
    },
    types: [...new Set(findings.map(f => f.type))]
  };
}

export function csvEscape(value){
  let v=String(value??'');
  // Protect Excel/Sheets from executing formulas imported from customer-provided cells.
  if(/^[\s]*[=+@\-\t\r]/.test(v))v="'"+v;
  return '"'+v.replace(/"/g,'""')+'"';
}

export function findingsCSV(findings){
  const cols=['severity','type','name','row','file','stage','owner','value','rule','source_fields','description','action'];
  return [cols.map(csvEscape).join(','),...findings.map(f=>cols.map(c=>{
    if(c==='source_fields') return csvEscape(Array.isArray(f.sourceFields) ? f.sourceFields.join('; ') : '');
    return csvEscape(f[c]??'');
  }).join(','))].join('\r\n');
}
