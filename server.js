const http = require('node:http');
const { spawn } = require('node:child_process');
const { mkdir, readFile, writeFile } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const path = require('node:path');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8787);
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const CONTACT_CACHE_MS = 5 * 60 * 1000;
const UPLOAD_DIR = path.join(ROOT, '.uploads');
const PHONE_DRAFT_DIR = '/sdcard/Download/adb-sms-browser-drafts';

let contactCache = { loadedAt: 0, byNumber: new Map(), list: [] };
const threadContactCache = new Map();

function runAdb(args, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const child = spawn('adb', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timeout = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`adb timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timeout);
      const adbReportedError = stdout.includes('\n[ERROR]') || stdout.includes('\nError:') || stdout.startsWith('Error:');
      if (code === 0 && !adbReportedError) {
        resolve(stdout.trim());
      } else {
        reject(new Error((stderr || stdout || `adb exited with code ${code}`).trim()));
      }
    });
  });
}

function streamAdb(args, timeoutMs = 30000) {
  const child = spawn('adb', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  const timeout = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  child.on('close', () => clearTimeout(timeout));
  child.stderrText = () => stderr;
  return child;
}

function shQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

function shellContentQuery({ uri, projection, where, sort }) {
  const args = ['content', 'query', '--uri', shQuote(uri)];
  if (projection) args.push('--projection', shQuote(projection));
  if (where) args.push('--where', shQuote(where));
  if (sort) args.push('--sort', shQuote(sort));
  return runAdb(['shell', args.join(' ')]);
}

function binding({ column, type, value }) {
  return `${column}:${type}:${value ?? ''}`;
}

function shellContentInsert({ uri, binds }) {
  const args = ['content', 'insert', '--uri', shQuote(uri)];
  for (const bind of binds) args.push('--bind', shQuote(binding(bind)));
  return runAdb(['shell', args.join(' ')]);
}

function shellContentUpdate({ uri, where, binds }) {
  const args = ['content', 'update', '--uri', shQuote(uri), '--where', shQuote(where)];
  for (const bind of binds) args.push('--bind', shQuote(binding(bind)));
  return runAdb(['shell', args.join(' ')]);
}

function shellContentDelete({ uri, where }) {
  return runAdb(['shell', [
    'content',
    'delete',
    '--uri',
    shQuote(uri),
    '--where',
    shQuote(where),
  ].join(' ')]);
}

function sqlString(value) {
  return String(value).replaceAll("'", "''");
}

function sqlLikeLiteral(value) {
  return sqlString(value)
    .replaceAll('\\', '\\\\')
    .replaceAll('%', '\\%')
    .replaceAll('_', '\\_');
}

function parseContentRows(output) {
  if (!output || output === 'No result found.') return [];

  return output
    .split(/\n(?=Row: \d+ )/)
    .filter(Boolean)
    .map((row) => row.replace(/^Row:\s+\d+\s+/, ''))
    .map((row) => {
      const markers = [];
      const pattern = /(?:^|, )([A-Za-z0-9_]+)=/g;
      let match;
      while ((match = pattern.exec(row)) !== null) {
        markers.push({ key: match[1], start: match.index, valueStart: pattern.lastIndex });
      }

      const item = {};
      for (let i = 0; i < markers.length; i += 1) {
        const current = markers[i];
        const next = markers[i + 1];
        const valueEnd = next ? next.start : row.length;
        item[current.key] = row.slice(current.valueStart, valueEnd);
      }
      return item;
    });
}

function toNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizePhoneNumber(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 11 && digits.startsWith('1')) return digits.slice(1);
  if (digits.length > 10) return digits.slice(-10);
  return digits;
}

function splitName(name) {
  const cleaned = String(name || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return { full: '', given: '', family: '' };
  const parts = cleaned.split(' ');
  return {
    full: cleaned,
    given: parts[0] || cleaned,
    family: parts.slice(1).join(' '),
  };
}

function invalidateContactCaches() {
  contactCache.loadedAt = 0;
  threadContactCache.clear();
}

async function getContacts() {
  if (Date.now() - contactCache.loadedAt < CONTACT_CACHE_MS) return contactCache;

  const output = await shellContentQuery({
    uri: 'content://com.android.contacts/data/phones',
    projection: 'contact_id:display_name:data1',
    sort: 'display_name ASC',
  });
  const byNumber = new Map();
  const byContact = new Map();
  for (const row of parseContentRows(output)) {
    const key = normalizePhoneNumber(row.data1);
    if (!key) continue;

    const contactId = row.contact_id || key;
    const contact = byContact.get(contactId) || {
      id: contactId,
      name: row.display_name || '',
      phones: [],
      primaryPhone: row.data1 || '',
    };

    if (!contact.phones.some((phone) => normalizePhoneNumber(phone) === key)) contact.phones.push(row.data1);
    byContact.set(contactId, contact);
    if (!byNumber.has(key) && row.display_name) byNumber.set(key, { name: row.display_name, contactId });
  }
  contactCache = {
    loadedAt: Date.now(),
    byNumber,
    list: [...byContact.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
  return contactCache;
}

async function getThreadContact(threadId, contacts) {
  const safeThreadId = Number(threadId);
  if (!Number.isInteger(safeThreadId) || safeThreadId < 0) return null;
  if (threadContactCache.has(safeThreadId)) return threadContactCache.get(safeThreadId);

  const output = await shellContentQuery({
    uri: 'content://sms',
    projection: 'address',
    where: `thread_id=${safeThreadId}`,
    sort: 'date DESC LIMIT 1',
  });
  const address = parseContentRows(output)[0]?.address || '';
  const match = contacts.byNumber.get(normalizePhoneNumber(address));
  const label = address ? { address, contactName: match?.name || '', contactId: match?.contactId || '' } : null;
  threadContactCache.set(safeThreadId, label);
  return label;
}

async function labelContacts(messages, { inferThread = false } = {}) {
  let contacts;
  try {
    contacts = await getContacts();
  } catch {
    return messages.map((message) => ({ ...message, contactName: '' }));
  }

  const labeled = messages.map((message) => {
    const match = contacts.byNumber.get(normalizePhoneNumber(message.address));
    return { ...message, contactName: match?.name || '', contactId: match?.contactId || '' };
  });

  const labelByThread = new Map();
  for (const message of labeled) {
    if (!message.threadId || labelByThread.has(message.threadId)) continue;
    if (message.address || message.contactName) {
      labelByThread.set(message.threadId, {
        address: message.address,
        contactName: message.contactName,
        contactId: message.contactId,
      });
    }
  }

  if (inferThread) {
    const missingThreadIds = [...new Set(labeled
      .filter((message) => message.threadId && !labelByThread.has(message.threadId))
      .map((message) => message.threadId))];
    for (const threadId of missingThreadIds) {
      try {
        const label = await getThreadContact(threadId, contacts);
        if (label) labelByThread.set(threadId, label);
      } catch {
        // Leave the message unlabeled if Android does not expose enough thread data.
      }
    }
  }

  return labeled.map((message) => {
    const label = labelByThread.get(message.threadId);
    if (!label || message.address || message.contactName) return message;
    return {
      ...message,
      address: label.address,
      contactName: label.contactName,
      contactId: label.contactId,
      inferredContact: true,
    };
  });
}

function contactForAddress(contacts, address) {
  const match = contacts.byNumber.get(normalizePhoneNumber(address));
  return { address, contactName: match?.name || '', contactId: match?.contactId || '' };
}

async function getCanonicalAddressMap(ids) {
  const safeIds = uniqueIntegerIds(ids);
  const addressById = new Map();
  for (const group of chunks(safeIds, 100)) {
    const output = await shellContentQuery({
      uri: 'content://mms-sms/canonical-addresses',
      projection: '_id:address',
      where: `_id IN (${group.join(',')})`,
      sort: '_id ASC',
    });
    for (const row of parseContentRows(output)) {
      if (row._id && row.address) addressById.set(row._id, row.address);
    }
  }
  return addressById;
}

function conversationTitle(participants) {
  if (!participants.length) return 'Unknown conversation';
  return participants.map((participant) => participant.contactName || participant.address).join(', ');
}

async function queryConversations(limit) {
  const output = await shellContentQuery({
    uri: 'content://mms-sms/conversations?simple=true',
    projection: '_id:date:message_count:recipient_ids:snippet:read:has_attachment',
    sort: `date DESC LIMIT ${limit}`,
  });
  const rows = parseContentRows(output);
  const recipientIds = rows.flatMap((row) => String(row.recipient_ids || '').split(/\s+/).filter(Boolean));
  const [contacts, addressById] = await Promise.all([
    getContacts(),
    getCanonicalAddressMap(recipientIds),
  ]);

  return rows
    .map((row) => {
      const dateMs = normalizeConversationDate(row.date);
      const participants = String(row.recipient_ids || '')
        .split(/\s+/)
        .filter(Boolean)
        .map((id) => contactForAddress(contacts, addressById.get(id) || id));
      const snippet = presentText(row.snippet) || (row.has_attachment === '1' ? '[MMS attachment]' : '');
      const single = participants.length === 1 ? participants[0] : null;

      return {
        source: 'conversation',
        id: row._id || '',
        threadId: row._id || '',
        dateMs,
        date: dateMs ? new Date(dateMs).toISOString() : '',
        body: snippet,
        snippet,
        messageCount: toNumber(row.message_count) || 0,
        isGroup: participants.length > 1,
        participants,
        contactName: single?.contactName || conversationTitle(participants),
        contactId: single?.contactId || '',
        address: single?.address || '',
        direction: `${toNumber(row.message_count) || 0} messages${row.has_attachment === '1' ? ' + attachment' : ''}`,
        mmsPreview: null,
      };
    })
    .sort((a, b) => (b.dateMs || 0) - (a.dateMs || 0))
    .slice(0, limit);
}

async function queryConversationPreviews(threadIds) {
  const previewsByThread = await getLatestMessagePreviewByThread(threadIds);
  return Object.fromEntries([...previewsByThread.entries()].map(([threadId, latestMessage]) => [threadId, {
    body: latestMessage.body,
    mmsPreview: latestMessage.source === 'mms' ? latestMessage : null,
  }]));
}

async function queryConversationLabels(recipientIds) {
  const safeIds = uniqueIntegerIds(recipientIds);
  const [contacts, addressById] = await Promise.all([
    getContacts(),
    getCanonicalAddressMap(safeIds),
  ]);
  const labels = {};
  for (const id of safeIds) {
    const address = addressById.get(String(id)) || String(id);
    labels[id] = contactForAddress(contacts, address);
  }
  return labels;
}

function formatConversationOutlineRow(row) {
  const dateMs = normalizeConversationDate(row.date);
  const participantIds = String(row.recipient_ids || '').split(/\s+/).filter(Boolean);
  const isGroup = participantIds.length > 1;
  const snippet = presentText(row.snippet) || (row.has_attachment === '1' ? '[MMS attachment]' : '');
  return {
    source: 'conversation',
    id: row._id || '',
    threadId: row._id || '',
    dateMs,
    date: dateMs ? new Date(dateMs).toISOString() : '',
    body: snippet,
    snippet,
    messageCount: toNumber(row.message_count) || 0,
    isGroup,
    participantIds,
    participants: [],
    contactName: isGroup ? `Group conversation (${participantIds.length})` : `Thread ${row._id || ''}`,
    contactId: '',
    address: '',
    direction: `${toNumber(row.message_count) || 0} messages${row.has_attachment === '1' ? ' + attachment' : ''}`,
    mmsPreview: null,
  };
}

async function streamConversations(res, limit) {
  res.writeHead(200, {
    'content-type': 'application/x-ndjson; charset=utf-8',
    'cache-control': 'no-store',
    'x-accel-buffering': 'no',
  });

  const queryArgs = [
    'content',
    'query',
    '--uri',
    shQuote('content://mms-sms/conversations?simple=true'),
    '--projection',
    shQuote('_id:date:message_count:recipient_ids:snippet:read:has_attachment'),
    '--sort',
    shQuote('date DESC'),
  ];
  const child = streamAdb(['shell', queryArgs.join(' ')], 60000);
  let buffer = '';
  let count = 0;
  const recipientIds = new Set();

  const writeEvent = (event) => {
    if (!res.writableEnded) res.write(`${JSON.stringify(event)}\n`);
  };

  const processRowText = (rowText) => {
    if (count >= limit) return;
    const row = parseContentRows(rowText)[0];
    if (!row?._id) return;
    const item = formatConversationOutlineRow(row);
    for (const id of item.participantIds) recipientIds.add(id);
    count += 1;
    writeEvent({ type: 'conversation', item });
    if (count >= limit) child.kill('SIGTERM');
  };

  const consumeBuffer = (final = false) => {
    while (count < limit) {
      const match = buffer.slice(1).match(/\nRow: \d+ /);
      if (!match) break;
      const splitAt = 1 + match.index;
      processRowText(buffer.slice(0, splitAt));
      buffer = buffer.slice(splitAt + 1);
    }
    if (final && count < limit && buffer.trim()) {
      processRowText(buffer);
      buffer = '';
    }
  };

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    consumeBuffer(false);
  });

  child.on('close', async () => {
    consumeBuffer(true);
    try {
      const [contacts, addressById] = await Promise.all([
        getContacts(),
        getCanonicalAddressMap([...recipientIds]),
      ]);
      const labels = {};
      for (const id of recipientIds) {
        const address = addressById.get(id) || id;
        labels[id] = contactForAddress(contacts, address);
      }
      writeEvent({ type: 'labels', labels });
      writeEvent({ type: 'done', count });
    } catch (error) {
      writeEvent({ type: 'warning', error: error.message });
      writeEvent({ type: 'done', count });
    }
    res.end();
  });

  child.on('error', (error) => {
    writeEvent({ type: 'error', error: error.message });
    res.end();
  });
}

async function getLatestMessagePreviewByThread(threadIds) {
  const latestByThread = new Map();
  const safeIds = uniqueIntegerIds(threadIds);
  for (const group of chunks(safeIds, 75)) {
    const [smsOutput, mmsOutput] = await Promise.all([
      shellContentQuery({
        uri: 'content://sms',
        projection: '_id:thread_id:date:type:body',
        where: `thread_id IN (${group.join(',')})`,
        sort: 'date DESC',
      }),
      shellContentQuery({
        uri: 'content://mms',
        projection: '_id:thread_id:date:msg_box:sub',
        where: `thread_id IN (${group.join(',')})`,
        sort: 'date DESC',
      }),
    ]);

    for (const row of parseContentRows(smsOutput)) {
      if (!row.thread_id || latestByThread.has(row.thread_id)) continue;
      const dateMs = toNumber(row.date);
      latestByThread.set(row.thread_id, {
        source: 'sms',
        id: row._id || '',
        dateMs,
        body: presentText(row.body) || '[SMS]',
        attachment: null,
      });
    }

    const mmsRows = [];
    const seenMmsThreads = new Set();
    for (const row of parseContentRows(mmsOutput)) {
      if (!row.thread_id || seenMmsThreads.has(row.thread_id)) continue;
      seenMmsThreads.add(row.thread_id);
      mmsRows.push(row);
    }
    const mmsIds = mmsRows.map((row) => row._id);
    const [textById, attachmentById] = await Promise.all([
      getMmsTextMap(mmsIds),
      getMmsAttachmentMap(mmsIds),
    ]);
    for (const row of mmsRows) {
      const text = (textById.get(row._id) || []).join('\n').trim();
      const attachments = attachmentById.get(row._id) || [];
      const dateMs = normalizeConversationDate(row.date);
      const existing = latestByThread.get(row.thread_id);
      if (existing && (existing.dateMs || 0) > (dateMs || 0)) continue;
      latestByThread.set(row.thread_id, {
        source: 'mms',
        id: row._id || '',
        dateMs,
        body: text || presentText(row.sub) || (attachments.length ? `[${attachments[0].type || 'MMS'} attachment]` : '[MMS attachment]'),
        attachment: attachments[0] || null,
      });
    }
  }
  return latestByThread;
}

async function listContacts(q, limit) {
  const contacts = await getContacts();
  const query = String(q || '').trim().toLowerCase();
  const rows = query
    ? contacts.list.filter((contact) => {
      const haystack = `${contact.name} ${contact.phones.join(' ')}`.toLowerCase();
      return haystack.includes(query);
    })
    : contacts.list;
  return rows.slice(0, limit);
}

function csvCell(value) {
  const text = String(value ?? '');
  return `"${text.replaceAll('"', '""')}"`;
}

function vcardText(value) {
  return String(value ?? '')
    .replaceAll('\\', '\\\\')
    .replaceAll('\n', '\\n')
    .replaceAll(';', '\\;')
    .replaceAll(',', '\\,');
}

function unescapeVCardText(value) {
  return String(value || '')
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function unfoldVCardLines(input) {
  const lines = String(input || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const unfolded = [];
  for (const line of lines) {
    if (/^[ \t]/.test(line) && unfolded.length) {
      unfolded[unfolded.length - 1] += line.slice(1);
    } else {
      unfolded.push(line);
    }
  }
  return unfolded;
}

function parseVCard(raw) {
  const card = {
    name: '',
    organization: '',
    phones: [],
    emails: [],
  };

  for (const line of unfoldVCardLines(raw)) {
    const separator = line.indexOf(':');
    if (separator < 0) continue;
    const key = line.slice(0, separator).split(';')[0].toUpperCase();
    const value = unescapeVCardText(line.slice(separator + 1));
    if (!value) continue;

    if (key === 'FN') card.name = value;
    if (key === 'ORG' && !card.organization) card.organization = value.replace(/;+$/g, '').trim();
    if (key === 'TEL' && !card.phones.includes(value)) card.phones.push(value);
    if (key === 'EMAIL' && !card.emails.includes(value)) card.emails.push(value);
    if (key === 'N' && !card.name) {
      const [family, given, additional, prefix, suffix] = value.split(';').map((part) => part.trim()).filter(Boolean);
      card.name = [prefix, given, additional, family, suffix].filter(Boolean).join(' ');
    }
  }

  return card;
}

function isVCardContentType(contentType) {
  return /^(text\/(x-)?vcard|text\/directory|application\/vcard)$/i.test(contentType || '');
}

function isVCardPart(row) {
  const name = [row.name, row.fn].find((value) => value && value !== 'NULL') || '';
  return isVCardContentType(row.ct) || /\.(vcf|x-vcard)$/i.test(name);
}

function isCalendarPart(row) {
  const name = [row.name, row.fn].find((value) => value && value !== 'NULL') || '';
  return /^text\/calendar$/i.test(row.ct || '') || /\.ics$/i.test(name);
}

function parseCalendarText(raw) {
  const event = { summary: '', starts: '', ends: '', location: '' };
  for (const line of unfoldVCardLines(raw)) {
    const separator = line.indexOf(':');
    if (separator < 0) continue;
    const key = line.slice(0, separator).split(';')[0].toUpperCase();
    const value = unescapeVCardText(line.slice(separator + 1));
    if (key === 'SUMMARY') event.summary = value;
    if (key === 'DTSTART') event.starts = value;
    if (key === 'DTEND') event.ends = value;
    if (key === 'LOCATION') event.location = value;
  }
  return event;
}

function mmsPartName(row, fallback = '') {
  return [row.name, row.fn].find((value) => value && value !== 'NULL') || fallback;
}

function mmsAttachmentKind(row) {
  if (isImageContentType(row.ct)) return 'image';
  if (isVCardPart(row)) return 'contact-card';
  if (isCalendarPart(row)) return 'calendar';
  if (/^application\/pdf$/i.test(row.ct || '')) return 'pdf';
  if (/^audio\//i.test(row.ct || '')) return 'audio';
  if (/^video\//i.test(row.ct || '')) return 'video';
  return 'file';
}

function isSkippedMmsPart(row) {
  return /^application\/smil$/i.test(row.ct || '') || /^text\/plain$/i.test(row.ct || '');
}

function isDownloadableMmsPart(row) {
  return row && !isSkippedMmsPart(row);
}

function normalizeConversationDate(value) {
  const raw = toNumber(value);
  if (!raw) return null;
  return raw < 20000000000 ? raw * 1000 : raw;
}

function presentText(value) {
  const text = String(value || '').trim();
  return text && text !== 'NULL' ? text : '';
}

function contactsToCsv(contacts) {
  const rows = [['contact_id', 'name', 'phone']];
  for (const contact of contacts) {
    const phones = contact.phones?.length ? contact.phones : [''];
    for (const phone of phones) rows.push([contact.id, contact.name || '', phone]);
  }
  return `${rows.map((row) => row.map(csvCell).join(',')).join('\n')}\n`;
}

function contactsToVcf(contacts) {
  return contacts.map((contact) => {
    const name = contact.name || contact.primaryPhone || 'Unnamed contact';
    const lines = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      `FN:${vcardText(name)}`,
    ];
    for (const phone of contact.phones || []) lines.push(`TEL;TYPE=CELL:${vcardText(phone)}`);
    lines.push('END:VCARD');
    return lines.join('\n');
  }).join('\n');
}

async function exportContacts(format) {
  const contacts = (await getContacts()).list;
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  if (format === 'csv') {
    return {
      body: contactsToCsv(contacts),
      contentType: 'text/csv; charset=utf-8',
      filename: `kompakt-contacts-${timestamp}.csv`,
    };
  }
  if (format === 'vcf') {
    return {
      body: contactsToVcf(contacts),
      contentType: 'text/vcard; charset=utf-8',
      filename: `kompakt-contacts-${timestamp}.vcf`,
    };
  }
  if (format === 'json') {
    return {
      body: JSON.stringify({ exportedAt: new Date().toISOString(), contacts }, null, 2),
      contentType: 'application/json; charset=utf-8',
      filename: `kompakt-contacts-backup-${timestamp}.json`,
    };
  }
  throw new Error('unsupported contact export format');
}

async function analyzeContacts() {
  const contacts = (await getContacts()).list;
  const byPhone = new Map();
  const unnamed = [];
  const badPhones = [];

  for (const contact of contacts) {
    if (!String(contact.name || '').trim()) unnamed.push(contact);
    for (const phone of contact.phones || []) {
      const normalized = normalizePhoneNumber(phone);
      if (!normalized || normalized.length < 7) {
        badPhones.push({ contact, phone });
        continue;
      }
      const group = byPhone.get(normalized) || [];
      group.push({ contact, phone });
      byPhone.set(normalized, group);
    }
  }

  const mergeInfoCache = new Map();
  const withMergeInfo = async (entries) => Promise.all(entries.map(async (entry) => {
    const contactId = String(entry.contact.id);
    if (!mergeInfoCache.has(contactId)) mergeInfoCache.set(contactId, await getContactMergeInfo(contactId));
    return { ...entry, mergeInfo: mergeInfoCache.get(contactId) };
  }));

  const duplicatePhones = [];
  for (const [normalized, entries] of [...byPhone.entries()]
    .filter(([, entries]) => new Set(entries.map((entry) => entry.contact.id)).size > 1)
    .sort((a, b) => b[1].length - a[1].length)) {
    duplicatePhones.push({ normalized, entries: await withMergeInfo(entries) });
  }

  return {
    totalContacts: contacts.length,
    duplicatePhones,
    unnamed,
    badPhones,
  };
}

async function queryRawContacts(contactId) {
  const id = safeContactId(contactId);
  const output = await shellContentQuery({
    uri: 'content://com.android.contacts/raw_contacts',
    projection: '_id:contact_id:account_name:account_type:deleted',
    where: `contact_id=${id} AND deleted=0`,
    sort: '_id ASC',
  });
  return parseContentRows(output);
}

async function getEditableRawContact(contactId) {
  const rows = await queryRawContacts(contactId);
  const local = rows.find((row) => row.account_type === 'Local Phone Account') || rows.find((row) => row.account_type !== 'com.whatsapp');
  if (!local) throw new Error('No editable local raw contact found for this contact');
  return local;
}

async function getContactDetails(contactId) {
  const raw = await getEditableRawContact(contactId);
  const output = await shellContentQuery({
    uri: 'content://com.android.contacts/data',
    projection: '_id:raw_contact_id:contact_id:mimetype:data1:data2:data3',
    where: `raw_contact_id=${Number(raw._id)}`,
    sort: '_id ASC',
  });
  const rows = parseContentRows(output);
  const nameRow = rows.find((row) => row.mimetype === 'vnd.android.cursor.item/name');
  const phoneRows = rows.filter((row) => row.mimetype === 'vnd.android.cursor.item/phone_v2');
  return {
    id: String(contactId),
    rawContactId: raw._id,
    nameDataId: nameRow?._id || '',
    phoneDataId: phoneRows[0]?._id || '',
    name: nameRow?.data1 || '',
    phone: phoneRows[0]?.data1 || '',
    phones: phoneRows.map((row) => row.data1).filter(Boolean),
    accountName: raw.account_name || '',
    accountType: raw.account_type || '',
  };
}

async function getLatestRawContactId() {
  const output = await shellContentQuery({
    uri: 'content://com.android.contacts/raw_contacts',
    projection: '_id',
    sort: '_id DESC LIMIT 1',
  });
  return Number(parseContentRows(output)[0]?._id || 0);
}

async function createDirectContact(name, phone) {
  const cleanPhone = String(phone || '').trim();
  if (!cleanPhone) throw new Error('phone is required');

  const beforeId = await getLatestRawContactId();
  await shellContentInsert({
    uri: 'content://com.android.contacts/raw_contacts',
    binds: [
      { column: 'account_name', type: 's', value: 'Phone' },
      { column: 'account_type', type: 's', value: 'Local Phone Account' },
    ],
  });

  const output = await shellContentQuery({
    uri: 'content://com.android.contacts/raw_contacts',
    projection: '_id:contact_id',
    where: `_id>${beforeId}`,
    sort: '_id ASC LIMIT 1',
  });
  const raw = parseContentRows(output)[0];
  if (!raw?._id) throw new Error('Could not find newly created raw contact');

  const parsedName = splitName(name || cleanPhone);
  await shellContentInsert({
    uri: 'content://com.android.contacts/data',
    binds: [
      { column: 'raw_contact_id', type: 'i', value: raw._id },
      { column: 'mimetype', type: 's', value: 'vnd.android.cursor.item/name' },
      { column: 'data1', type: 's', value: parsedName.full },
      { column: 'data2', type: 's', value: parsedName.given },
      { column: 'data3', type: 's', value: parsedName.family },
    ],
  });
  await shellContentInsert({
    uri: 'content://com.android.contacts/data',
    binds: [
      { column: 'raw_contact_id', type: 'i', value: raw._id },
      { column: 'mimetype', type: 's', value: 'vnd.android.cursor.item/phone_v2' },
      { column: 'data1', type: 's', value: cleanPhone },
      { column: 'data2', type: 'i', value: 2 },
    ],
  });

  invalidateContactCaches();
  return { contactId: raw.contact_id || raw._id, rawContactId: raw._id };
}

async function createDirectContactFromCard(card) {
  const name = String(card?.name || '').trim();
  const organization = String(card?.organization || '').trim();
  const phones = [...new Set((card?.phones || []).map((phone) => String(phone || '').trim()).filter(Boolean))];
  const emails = [...new Set((card?.emails || []).map((email) => String(email || '').trim()).filter(Boolean))];
  if (!name && !phones.length && !emails.length) throw new Error('contact card does not contain a usable name, phone, or email');

  const beforeId = await getLatestRawContactId();
  await shellContentInsert({
    uri: 'content://com.android.contacts/raw_contacts',
    binds: [
      { column: 'account_name', type: 's', value: 'Phone' },
      { column: 'account_type', type: 's', value: 'Local Phone Account' },
    ],
  });

  const output = await shellContentQuery({
    uri: 'content://com.android.contacts/raw_contacts',
    projection: '_id:contact_id',
    where: `_id>${beforeId}`,
    sort: '_id ASC LIMIT 1',
  });
  const raw = parseContentRows(output)[0];
  if (!raw?._id) throw new Error('Could not find newly created raw contact');
  const rawContactId = Number(raw._id);

  if (name) {
    const parsedName = splitName(name);
    await shellContentInsert({
      uri: 'content://com.android.contacts/data',
      binds: [
        { column: 'raw_contact_id', type: 'i', value: rawContactId },
        { column: 'mimetype', type: 's', value: 'vnd.android.cursor.item/name' },
        { column: 'data1', type: 's', value: parsedName.full },
        { column: 'data2', type: 's', value: parsedName.given },
        { column: 'data3', type: 's', value: parsedName.family },
      ],
    });
  }

  for (const phone of phones) {
    await shellContentInsert({
      uri: 'content://com.android.contacts/data',
      binds: [
        { column: 'raw_contact_id', type: 'i', value: rawContactId },
        { column: 'mimetype', type: 's', value: 'vnd.android.cursor.item/phone_v2' },
        { column: 'data1', type: 's', value: phone },
        { column: 'data2', type: 'i', value: 2 },
      ],
    });
  }

  for (const email of emails) {
    await shellContentInsert({
      uri: 'content://com.android.contacts/data',
      binds: [
        { column: 'raw_contact_id', type: 'i', value: rawContactId },
        { column: 'mimetype', type: 's', value: 'vnd.android.cursor.item/email_v2' },
        { column: 'data1', type: 's', value: email },
        { column: 'data2', type: 'i', value: 1 },
      ],
    });
  }

  if (organization) {
    await shellContentInsert({
      uri: 'content://com.android.contacts/data',
      binds: [
        { column: 'raw_contact_id', type: 'i', value: rawContactId },
        { column: 'mimetype', type: 's', value: 'vnd.android.cursor.item/organization' },
        { column: 'data1', type: 's', value: organization },
        { column: 'data2', type: 'i', value: 1 },
      ],
    });
  }

  invalidateContactCaches();
  return { contactId: raw.contact_id || raw._id, rawContactId: raw._id, saved: { name, organization, phones, emails } };
}

async function createContactFromMmsPart(partId) {
  const id = safeMmsPartId(partId);
  const metaOutput = await shellContentQuery({
    uri: 'content://mms/part',
    projection: '_id:ct:name:fn',
    where: `_id=${id}`,
  });
  const meta = parseContentRows(metaOutput)[0];
  if (!meta || !isVCardPart(meta)) throw new Error('MMS part is not a contact card');
  return createDirectContactFromCard(parseVCard(await readMmsPartText(id)));
}

async function saveDirectContact(contactId, name, phone) {
  const details = await getContactDetails(contactId);
  const rawContactId = Number(details.rawContactId);
  const parsedName = splitName(name);
  const cleanPhone = String(phone || '').trim();
  if (!parsedName.full) throw new Error('name is required');
  if (!cleanPhone) throw new Error('phone is required');

  if (details.nameDataId) {
    await shellContentUpdate({
      uri: 'content://com.android.contacts/data',
      where: `_id=${Number(details.nameDataId)}`,
      binds: [
        { column: 'data1', type: 's', value: parsedName.full },
        { column: 'data2', type: 's', value: parsedName.given },
        { column: 'data3', type: 's', value: parsedName.family },
      ],
    });
  } else {
    await shellContentInsert({
      uri: 'content://com.android.contacts/data',
      binds: [
        { column: 'raw_contact_id', type: 'i', value: rawContactId },
        { column: 'mimetype', type: 's', value: 'vnd.android.cursor.item/name' },
        { column: 'data1', type: 's', value: parsedName.full },
        { column: 'data2', type: 's', value: parsedName.given },
        { column: 'data3', type: 's', value: parsedName.family },
      ],
    });
  }

  if (details.phoneDataId) {
    await shellContentUpdate({
      uri: 'content://com.android.contacts/data',
      where: `_id=${Number(details.phoneDataId)}`,
      binds: [
        { column: 'data1', type: 's', value: cleanPhone },
        { column: 'data2', type: 'i', value: 2 },
      ],
    });
  } else {
    await shellContentInsert({
      uri: 'content://com.android.contacts/data',
      binds: [
        { column: 'raw_contact_id', type: 'i', value: rawContactId },
        { column: 'mimetype', type: 's', value: 'vnd.android.cursor.item/phone_v2' },
        { column: 'data1', type: 's', value: cleanPhone },
        { column: 'data2', type: 'i', value: 2 },
      ],
    });
  }

  invalidateContactCaches();
  return getContactDetails(contactId);
}

async function getContactPhoneRows(contactId) {
  const id = safeContactId(contactId);
  const output = await shellContentQuery({
    uri: 'content://com.android.contacts/data',
    projection: '_id:raw_contact_id:contact_id:mimetype:data1:data2:data3',
    where: `contact_id=${id} AND mimetype='vnd.android.cursor.item/phone_v2'`,
    sort: '_id ASC',
  });
  return parseContentRows(output).filter((row) => row.data1);
}

async function getMergeableRawContacts(contactId) {
  const rows = await queryRawContacts(contactId);
  return rows.filter((row) => row.account_type !== 'com.whatsapp');
}

async function getContactMergeInfo(contactId) {
  const rows = await queryRawContacts(contactId);
  const deletable = rows.filter((row) => row.account_type !== 'com.whatsapp');
  return {
    accounts: rows.map((row) => ({
      rawContactId: row._id,
      accountName: row.account_name || '',
      accountType: row.account_type || '',
    })),
    canDelete: deletable.length > 0,
    deletableRawContactIds: deletable.map((row) => row._id),
  };
}

async function mergeContacts(keepContactId, mergeContactIds) {
  const keepId = safeContactId(keepContactId);
  const sourceIds = uniqueIntegerIds(Array.isArray(mergeContactIds) ? mergeContactIds : [])
    .filter((id) => id !== keepId);
  if (!sourceIds.length) throw new Error('select at least one contact to merge');

  const keepDetails = await getContactDetails(keepId);
  const keepRawContactId = Number(keepDetails.rawContactId);
  const keepPhoneKeys = new Set((await getContactPhoneRows(keepId)).map((row) => normalizePhoneNumber(row.data1)).filter(Boolean));
  const copiedPhones = [];
  const deletedRawContactIds = [];

  for (const sourceId of sourceIds) {
    const sourcePhones = await getContactPhoneRows(sourceId);
    for (const row of sourcePhones) {
      const key = normalizePhoneNumber(row.data1);
      if (!key || keepPhoneKeys.has(key)) continue;
      await shellContentInsert({
        uri: 'content://com.android.contacts/data',
        binds: [
          { column: 'raw_contact_id', type: 'i', value: keepRawContactId },
          { column: 'mimetype', type: 's', value: 'vnd.android.cursor.item/phone_v2' },
          { column: 'data1', type: 's', value: row.data1 },
          { column: 'data2', type: 'i', value: Number(row.data2) || 2 },
        ],
      });
      keepPhoneKeys.add(key);
      copiedPhones.push({ fromContactId: sourceId, phone: row.data1 });
    }

    const rawContacts = await getMergeableRawContacts(sourceId);
    if (!rawContacts.length) throw new Error(`contact ${sourceId} has no mergeable local raw contact`);
    deletedRawContactIds.push(...rawContacts.map((row) => Number(row._id)).filter(Number.isInteger));
  }

  if (!deletedRawContactIds.length) throw new Error('no mergeable raw contacts found');
  await shellContentDelete({
    uri: 'content://com.android.contacts/raw_contacts',
    where: `_id IN (${deletedRawContactIds.join(',')})`,
  });

  invalidateContactCaches();
  return {
    keepContactId: keepId,
    mergedContactIds: sourceIds,
    copiedPhones,
    deletedRawContactIds,
  };
}

function smsTypeLabel(type) {
  if (type === '1') return 'received';
  if (type === '2') return 'sent';
  if (type === '3') return 'draft';
  if (type === '4') return 'outbox';
  if (type === '5') return 'failed';
  if (type === '6') return 'queued';
  return `type ${type || 'unknown'}`;
}

function mmsBoxLabel(box) {
  if (box === '1') return 'received';
  if (box === '2') return 'sent';
  if (box === '3') return 'draft';
  if (box === '4') return 'outbox';
  return `box ${box || 'unknown'}`;
}

function formatSmsRow(row) {
  const dateMs = toNumber(row.date);
  return {
    source: 'sms',
    id: row._id || '',
    threadId: row.thread_id || '',
    address: row.address || '',
    dateMs,
    date: dateMs ? new Date(dateMs).toISOString() : '',
    direction: smsTypeLabel(row.type),
    body: row.body || '',
  };
}

function formatMmsRow(row, text, address) {
  const seconds = toNumber(row.date);
  const dateMs = seconds ? seconds * 1000 : null;
  return {
    source: 'mms',
    id: row._id || '',
    threadId: row.thread_id || '',
    address: address || '',
    dateMs,
    date: dateMs ? new Date(dateMs).toISOString() : '',
    direction: mmsBoxLabel(row.msg_box),
    body: text || presentText(row.sub) || '[MMS attachment]',
  };
}

function callTypeLabel(type) {
  if (type === '1') return 'incoming';
  if (type === '2') return 'outgoing';
  if (type === '3') return 'missed';
  if (type === '4') return 'voicemail';
  if (type === '5') return 'rejected';
  if (type === '6') return 'blocked';
  if (type === '7') return 'answered elsewhere';
  return `type ${type || 'unknown'}`;
}

async function queryRecentCalls(limit) {
  const output = await shellContentQuery({
    uri: 'content://call_log/calls',
    projection: '_id:number:date:duration:type:name',
    sort: `date DESC LIMIT ${limit}`,
  });
  const contacts = await getContacts();
  return parseContentRows(output).map((row) => {
    const dateMs = toNumber(row.date);
    const number = row.number || '';
    const contact = contacts.byNumber.get(normalizePhoneNumber(number));
    const cachedName = row.name && row.name !== 'NULL' ? row.name.trim().replace(/\s+/g, ' ') : '';
    return {
      id: row._id || '',
      number,
      dateMs,
      date: dateMs ? new Date(dateMs).toISOString() : '',
      durationSeconds: toNumber(row.duration) || 0,
      type: callTypeLabel(row.type),
      contactName: contact?.name || cachedName,
      contactId: contact?.contactId || '',
    };
  });
}

async function openDialer(number) {
  const clean = String(number || '').trim();
  if (!clean) throw new Error('number is required');
  await runAdb(['shell', [
    'am',
    'start',
    '-a',
    shQuote('android.intent.action.DIAL'),
    '-d',
    shQuote(`tel:${clean}`),
  ].join(' ')]);
}

function uniqueIntegerIds(values) {
  return [...new Set(values
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && value >= 0))];
}

function chunks(values, size) {
  const result = [];
  for (let i = 0; i < values.length; i += size) result.push(values.slice(i, i + size));
  return result;
}

function isUsefulMmsText(row) {
  return row.text && row.text !== 'NULL' && row.ct === 'text/plain';
}

function isImageContentType(contentType) {
  return /^image\/(jpeg|jpg|png|gif|webp)$/i.test(contentType || '');
}

function safeMmsPartId(partId) {
  const id = Number(partId);
  if (!Number.isInteger(id) || id < 0) throw new Error('MMS part id must be a positive integer');
  return id;
}

async function readMmsPartText(partId) {
  const id = safeMmsPartId(partId);
  return runAdb(['shell', 'content', 'read', '--uri', `content://mms/part/${id}`], 60000);
}

async function querySmsSearch(q, limit) {
  const like = sqlLikeLiteral(q);
  const output = await shellContentQuery({
    uri: 'content://sms',
    projection: '_id:thread_id:address:date:type:body',
    where: `body LIKE '%${like}%' ESCAPE '\\'`,
    sort: `date DESC LIMIT ${limit}`,
  });
  return labelContacts(parseContentRows(output).map(formatSmsRow));
}

async function queryMmsSearch(q, limit) {
  const like = sqlLikeLiteral(q);
  const output = await shellContentQuery({
    uri: 'content://mms/part',
    projection: '_id:mid:ct:text',
    where: `text LIKE '%${like}%' ESCAPE '\\'`,
    sort: `_id DESC LIMIT ${limit}`,
  });
  const parts = parseContentRows(output).filter((part) => part.mid);
  const messages = [];

  for (const part of parts) {
    const meta = await getMmsMeta(part.mid);
    if (meta) messages.push(formatMmsRow(meta, part.text || '', await getMmsAddress(part.mid)));
  }

  return labelContacts(messages, { inferThread: true });
}

async function getMmsMeta(id) {
  const output = await shellContentQuery({
    uri: 'content://mms',
    projection: '_id:thread_id:date:msg_box:sub',
    where: `_id=${Number(id)}`,
  });
  return parseContentRows(output)[0] || null;
}

async function getMmsMetaMap(ids) {
  const metaById = new Map();
  const safeIds = uniqueIntegerIds(ids);
  for (const group of chunks(safeIds, 75)) {
    const output = await shellContentQuery({
      uri: 'content://mms',
      projection: '_id:thread_id:date:msg_box:sub',
      where: `_id IN (${group.join(',')})`,
      sort: '_id ASC',
    });
    for (const row of parseContentRows(output)) {
      if (row._id) metaById.set(row._id, row);
    }
  }
  return metaById;
}

async function getMmsAddress(id) {
  const firstOutput = await shellContentQuery({
    uri: 'content://mms/addr',
    projection: 'address:type',
    where: `msg_id=${Number(id)}`,
  });
  const firstRows = parseContentRows(firstOutput)
    .map((row) => row.address)
    .filter((address) => address && address !== 'insert-address-token');
  if (firstRows[0]) return firstRows[0];

  const messageOutput = await shellContentQuery({
    uri: `content://mms/${Number(id)}/addr`,
    projection: 'address:type',
    sort: 'type ASC',
  });
  const messageRows = parseContentRows(messageOutput)
    .filter((row) => row.type === '137' || row.type === '151')
    .map((row) => row.address)
    .filter((address) => address && address !== 'insert-address-token');
  return messageRows[0] || '';
}

async function getMmsTextMap(ids) {
  const textById = new Map();
  const safeIds = uniqueIntegerIds(ids);
  for (const group of chunks(safeIds, 75)) {
    const output = await shellContentQuery({
      uri: 'content://mms/part',
      projection: '_id:mid:ct:text',
      where: `mid IN (${group.join(',')})`,
      sort: 'mid ASC, _id ASC',
    });
    for (const row of parseContentRows(output)) {
      if (!isUsefulMmsText(row)) continue;
      const existing = textById.get(row.mid) || [];
      existing.push(row.text);
      textById.set(row.mid, existing);
    }
  }
  return textById;
}

async function getMmsAttachmentMap(ids) {
  const attachmentsById = new Map();
  const safeIds = uniqueIntegerIds(ids);
  for (const group of chunks(safeIds, 75)) {
    const output = await shellContentQuery({
      uri: 'content://mms/part',
      projection: '_id:mid:ct:name:fn',
      where: `mid IN (${group.join(',')})`,
      sort: 'mid ASC, _id ASC',
    });
    for (const row of parseContentRows(output)) {
      if (!row.mid || (!isImageContentType(row.ct) && !isVCardPart(row))) continue;
      const existing = attachmentsById.get(row.mid) || [];
      const name = row.name && row.name !== 'NULL' ? row.name : (row.fn && row.fn !== 'NULL' ? row.fn : '');
      if (isVCardPart(row)) {
        let contact = null;
        try {
          contact = parseVCard(await readMmsPartText(row._id));
        } catch {
          contact = null;
        }
        existing.push({
          id: row._id,
          type: 'contact-card',
          contentType: row.ct,
          name,
          contact,
        });
        attachmentsById.set(row.mid, existing);
        continue;
      }
      existing.push({
        id: row._id,
        type: 'image',
        contentType: row.ct,
        name,
      });
      attachmentsById.set(row.mid, existing);
    }
  }
  return attachmentsById;
}

async function getMmsAddressMap(ids) {
  const addressById = new Map();
  const safeIds = uniqueIntegerIds(ids);
  for (const group of chunks(safeIds, 75)) {
    const output = await shellContentQuery({
      uri: 'content://mms/addr',
      projection: 'msg_id:address:type',
      where: `msg_id IN (${group.join(',')})`,
      sort: 'msg_id ASC',
    });
    for (const row of parseContentRows(output)) {
      if (!row.msg_id || addressById.has(row.msg_id)) continue;
      if (!row.address || row.address === 'insert-address-token') continue;
      addressById.set(row.msg_id, row.address);
    }
  }
  return addressById;
}

async function getMmsText(id) {
  const output = await shellContentQuery({
    uri: 'content://mms/part',
    projection: '_id:mid:ct:text',
    where: `mid=${Number(id)}`,
    sort: '_id ASC',
  });
  const text = parseContentRows(output)
    .filter(isUsefulMmsText)
    .map((row) => row.text)
    .filter(Boolean)
    .join('\n')
    .trim();
  return text || '[MMS attachment]';
}

async function queryRecoverableMms(limit) {
  const scanLimit = Math.min(Math.max(limit * 8, 80), 500);
  const output = await shellContentQuery({
    uri: 'content://mms/part',
    projection: '_id:mid:ct:name:fn',
    sort: `_id DESC LIMIT ${scanLimit}`,
  });
  const parts = parseContentRows(output)
    .filter((row) => row._id && row.mid && isDownloadableMmsPart(row) && !isImageContentType(row.ct))
    .slice(0, limit);
  const mids = parts.map((row) => row.mid);
  const [metaById, addressById, contacts] = await Promise.all([
    getMmsMetaMap(mids),
    getMmsAddressMap(mids),
    getContacts(),
  ]);

  const results = [];
  for (const part of parts) {
    const meta = metaById.get(part.mid) || {};
    const address = addressById.get(part.mid) || await getMmsAddress(part.mid);
    const contact = contactForAddress(contacts, address);
    const kind = mmsAttachmentKind(part);
    const name = mmsPartName(part, `mms-part-${part._id}`);
    let parsed = null;
    if (kind === 'contact-card') {
      try {
        parsed = { contact: parseVCard(await readMmsPartText(part._id)) };
      } catch {
        parsed = { error: 'Could not parse contact card.' };
      }
    } else if (kind === 'calendar') {
      try {
        parsed = { event: parseCalendarText(await readMmsPartText(part._id)) };
      } catch {
        parsed = { error: 'Could not parse calendar event.' };
      }
    }

    const dateMs = normalizeConversationDate(meta.date);
    results.push({
      source: 'recoverable-mms',
      id: `part-${part._id}`,
      partId: part._id,
      mmsId: part.mid,
      threadId: meta.thread_id || '',
      address,
      contactName: contact.contactName,
      contactId: contact.contactId,
      dateMs,
      date: dateMs ? new Date(dateMs).toISOString() : '',
      direction: `${kind} attachment`,
      body: `${kind}: ${name}`,
      part: {
        id: part._id,
        type: kind,
        contentType: part.ct || '',
        name,
        ...(parsed || {}),
      },
    });
  }

  return results.sort((a, b) => (b.dateMs || 0) - (a.dateMs || 0));
}

async function queryThread(threadId, limit) {
  const safeThreadId = Number(threadId);
  if (!Number.isInteger(safeThreadId) || safeThreadId < 0) {
    throw new Error('thread id must be a positive integer');
  }

  const [smsResult, mmsResult] = await Promise.allSettled([
    shellContentQuery({
      uri: 'content://sms',
      projection: '_id:thread_id:address:date:type:body',
      where: `thread_id=${safeThreadId}`,
      sort: `date DESC LIMIT ${limit}`,
    }),
    shellContentQuery({
      uri: 'content://mms',
      projection: '_id:thread_id:date:msg_box:sub',
      where: `thread_id=${safeThreadId}`,
      sort: `date DESC LIMIT ${limit}`,
    }),
  ]);

  const warnings = [];
  if (smsResult.status === 'rejected') warnings.push(`SMS thread query failed: ${smsResult.reason.message}`);
  if (mmsResult.status === 'rejected') warnings.push(`MMS thread query failed: ${mmsResult.reason.message}`);

  const sms = smsResult.status === 'fulfilled' ? parseContentRows(smsResult.value).map(formatSmsRow) : [];
  const mmsRows = mmsResult.status === 'fulfilled' ? parseContentRows(mmsResult.value) : [];
  const mmsIds = mmsRows.map((row) => row._id);
  const [textMapResult, addressMapResult, attachmentMapResult] = await Promise.allSettled([
    getMmsTextMap(mmsIds),
    getMmsAddressMap(mmsIds),
    getMmsAttachmentMap(mmsIds),
  ]);

  if (textMapResult.status === 'rejected') warnings.push(`MMS text query failed: ${textMapResult.reason.message}`);
  if (addressMapResult.status === 'rejected') warnings.push(`MMS address query failed: ${addressMapResult.reason.message}`);
  if (attachmentMapResult.status === 'rejected') warnings.push(`MMS attachment query failed: ${attachmentMapResult.reason.message}`);

  const textById = textMapResult.status === 'fulfilled' ? textMapResult.value : new Map();
  const addressById = addressMapResult.status === 'fulfilled' ? addressMapResult.value : new Map();
  const attachmentsById = attachmentMapResult.status === 'fulfilled' ? attachmentMapResult.value : new Map();
  const mms = [];
  for (const row of mmsRows) {
    const text = (textById.get(row._id) || []).join('\n').trim() || '[MMS attachment]';
    const message = formatMmsRow(row, text, addressById.get(row._id) || '');
    message.attachments = attachmentsById.get(row._id) || [];
    mms.push(message);
  }

  const messages = await labelContacts([...sms, ...mms]
    .sort((a, b) => (a.dateMs || 0) - (b.dateMs || 0))
    .slice(-limit), { inferThread: true });
  return { messages, warnings };
}

async function queryRecent(limit) {
  const output = await shellContentQuery({
    uri: 'content://sms',
    projection: '_id:thread_id:address:date:type:body',
    sort: `date DESC LIMIT ${limit}`,
  });
  return labelContacts(parseContentRows(output).map(formatSmsRow));
}

async function composeSms(to, body) {
  const recipients = normalizeRecipients(to);
  if (!recipients.length) throw new Error('recipient is required');
  const args = [
    'am',
    'start',
    '-a',
    shQuote('android.intent.action.SENDTO'),
    '-d',
    shQuote(`smsto:${recipients.join(';')}`),
  ];
  if (body) args.push('--es', shQuote('sms_body'), shQuote(body));
  await runAdb(['shell', args.join(' ')]);
}

function normalizeRecipients(to) {
  const values = Array.isArray(to) ? to : String(to || '').split(/[;,]/);
  return [...new Set(values.map((value) => String(value).trim()).filter(Boolean))];
}

function safeUploadName(name, contentType) {
  const fallbackExt = contentType === 'image/png' ? '.png'
    : contentType === 'image/gif' ? '.gif'
      : contentType === 'image/webp' ? '.webp'
        : '.jpg';
  const base = String(name || `image${fallbackExt}`).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
  return base.includes('.') ? base : `${base}${fallbackExt}`;
}

async function saveDraftImage(image) {
  if (!image) return null;
  if (!isImageContentType(image.type)) throw new Error('only image attachments are supported');
  if (!image.dataBase64 || typeof image.dataBase64 !== 'string') throw new Error('image data is required');

  const bytes = Buffer.from(image.dataBase64, 'base64');
  if (!bytes.length) throw new Error('image data is empty');
  if (bytes.length > 15 * 1024 * 1024) throw new Error('image must be 15MB or smaller');

  await mkdir(UPLOAD_DIR, { recursive: true });
  await runAdb(['shell', 'mkdir', '-p', PHONE_DRAFT_DIR]);

  const fileName = `${randomUUID()}-${safeUploadName(image.name, image.type)}`;
  const localPath = path.join(UPLOAD_DIR, fileName);
  const phonePath = `${PHONE_DRAFT_DIR}/${fileName}`;
  await writeFile(localPath, bytes);
  await runAdb(['push', localPath, phonePath], 60000);
  await runAdb(['shell', 'am', 'broadcast', '-a', 'android.intent.action.MEDIA_SCANNER_SCAN_FILE', '-d', `file://${phonePath}`], 30000);
  const mediaUri = await getImageMediaUri(fileName);
  return { phonePath, mediaUri, contentType: image.type };
}

async function getImageMediaUri(fileName) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const output = await shellContentQuery({
      uri: 'content://media/external/images/media',
      projection: '_id:_display_name:mime_type',
      where: `_display_name='${sqlString(fileName)}'`,
      sort: 'date_added DESC',
    });
    const row = parseContentRows(output)[0];
    if (row?._id) return `content://media/external/images/media/${row._id}`;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error('image was pushed but Android media scanner did not expose it');
}

async function composeDraft({ to, body, image }) {
  const recipients = normalizeRecipients(to);
  if (!recipients.length) throw new Error('recipient is required');
  if (image) throw new Error('Image drafts are disabled because Mudita Messages crashes when opened through ADB image-share intents. MMS image viewing still works.');
  const attachment = await saveDraftImage(image);
  if (!attachment) {
    await composeSms(recipients, body);
    return { attachment: false };
  }

  const args = [
    'am',
    'start',
    '--grant-read-uri-permission',
    '-a',
    shQuote('android.intent.action.SEND'),
    '-t',
    shQuote(attachment.contentType),
    '-n',
    shQuote('com.mudita.messages/com.android.messaging.ui.conversationlist.ShareIntentActivity'),
    '--eu',
    shQuote('android.intent.extra.STREAM'),
    shQuote(attachment.mediaUri),
    '--es',
    shQuote('address'),
    shQuote(recipients.join(',')),
  ];
  await runAdb(['shell', args.join(' ')], 60000);
  return { attachment: true, phonePath: attachment.phonePath, mediaUri: attachment.mediaUri, ignoredText: Boolean(body) };
}

function safeContactId(contactId) {
  const id = Number(contactId);
  if (!Number.isInteger(id) || id < 0) throw new Error('contactId must be a positive integer');
  return id;
}

async function openContact(contactId, action = 'android.intent.action.VIEW') {
  const id = safeContactId(contactId);
  await runAdb(['shell', [
    'am',
    'start',
    '-a',
    shQuote(action),
    '-t',
    shQuote('vnd.android.cursor.item/contact'),
    '-d',
    shQuote(`content://com.android.contacts/contacts/${id}`),
  ].join(' ')]);
}

function parseSettingsBoolean(value) {
  const clean = String(value || '').trim();
  if (clean === '1') return true;
  if (clean === '0') return false;
  return null;
}

function parseBattery(output) {
  const result = {};
  for (const line of String(output || '').split('\n')) {
    const match = line.match(/^\s*([^:]+):\s*(.*)$/);
    if (!match) continue;
    result[match[1].trim().toLowerCase().replaceAll(' ', '_')] = match[2].trim();
  }
  return {
    level: toNumber(result.level),
    scale: toNumber(result.scale),
    status: result.status || '',
    health: result.health || '',
    plugged: result.plugged || '',
    temperatureC: result.temperature ? Number(result.temperature) / 10 : null,
    raw: result,
  };
}

function parseUptime(output) {
  const seconds = Number(String(output || '').trim().split(/\s+/)[0]);
  if (!Number.isFinite(seconds)) return null;
  return Math.round(seconds);
}

function parseUserMobileDataState(output) {
  const match = String(output || '').match(/mUserMobileDataState=\s*(true|false)/);
  if (!match) return null;
  return match[1] === 'true';
}

function parseDf(output) {
  return String(output || '')
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts.length >= 6 && parts[0] !== 'Filesystem')
    .map((parts) => ({
      filesystem: parts[0],
      size: parts[1],
      used: parts[2],
      available: parts[3],
      usedPercent: parts[4],
      mountedOn: parts.slice(5).join(' '),
    }));
}

function parsePackages(output) {
  return String(output || '')
    .split('\n')
    .map((line) => line.replace(/^package:/, '').trim())
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
}

function parseRunningPackages(output, installedPackages) {
  const runningNames = new Set(String(output || '').split('\n').flatMap((line) => line.trim().split(/\s+/)));
  return installedPackages.filter((packageName) => runningNames.has(packageName));
}

function requireSafePackageName(packageName) {
  const clean = String(packageName || '').trim();
  if (!/^[A-Za-z0-9._]+$/.test(clean)) throw new Error('invalid package name');
  return clean;
}

async function getDeviceDashboard() {
  const commands = {
    model: runAdb(['shell', 'getprop', 'ro.product.model'], 10000),
    manufacturer: runAdb(['shell', 'getprop', 'ro.product.manufacturer'], 10000),
    androidVersion: runAdb(['shell', 'getprop', 'ro.build.version.release'], 10000),
    securityPatch: runAdb(['shell', 'getprop', 'ro.build.version.security_patch'], 10000),
    buildDisplay: runAdb(['shell', 'getprop', 'ro.build.display.id'], 10000),
    battery: runAdb(['shell', 'dumpsys', 'battery'], 10000),
    uptime: runAdb(['shell', 'cat', '/proc/uptime'], 10000),
    storage: runAdb(['shell', 'df', '-h', '/data', '/sdcard'], 10000),
    wifi: runAdb(['shell', 'settings', 'get', 'global', 'wifi_on'], 10000),
    mobileData: runAdb(['shell', 'settings', 'get', 'global', 'mobile_data'], 10000),
    telephonyRegistry: runAdb(['shell', 'dumpsys', 'telephony.registry'], 15000),
    airplaneMode: runAdb(['shell', 'settings', 'get', 'global', 'airplane_mode_on'], 10000),
    bluetooth: runAdb(['shell', 'settings', 'get', 'global', 'bluetooth_on'], 10000),
    brightness: runAdb(['shell', 'settings', 'get', 'system', 'screen_brightness'], 10000),
    brightnessMode: runAdb(['shell', 'settings', 'get', 'system', 'screen_brightness_mode'], 10000),
    packages: runAdb(['shell', 'pm', 'list', 'packages', '-3'], 15000),
    processes: runAdb(['shell', 'ps', '-A'], 15000),
  };

  const entries = await Promise.all(Object.entries(commands).map(async ([key, promise]) => {
    try {
      return [key, { ok: true, value: await promise }];
    } catch (error) {
      return [key, { ok: false, error: error.message }];
    }
  }));
  const results = Object.fromEntries(entries);
  const value = (key) => results[key]?.ok ? results[key].value : '';
  const packages = parsePackages(value('packages'));

  return {
    device: {
      manufacturer: value('manufacturer'),
      model: value('model'),
      androidVersion: value('androidVersion'),
      securityPatch: value('securityPatch'),
      buildDisplay: value('buildDisplay'),
      uptimeSeconds: parseUptime(value('uptime')),
    },
    battery: parseBattery(value('battery')),
    connectivity: {
      wifi: parseSettingsBoolean(value('wifi')),
      mobileData: parseUserMobileDataState(value('telephonyRegistry')) ?? parseSettingsBoolean(value('mobileData')),
      airplaneMode: parseSettingsBoolean(value('airplaneMode')),
      bluetooth: parseSettingsBoolean(value('bluetooth')),
    },
    display: {
      brightness: toNumber(value('brightness')),
      adaptiveBrightness: parseSettingsBoolean(value('brightnessMode')),
    },
    storage: parseDf(value('storage')),
    apps: {
      installed: packages,
      running: parseRunningPackages(value('processes'), packages),
    },
    warnings: Object.entries(results)
      .filter(([, result]) => !result.ok)
      .map(([key, result]) => `${key}: ${result.error}`),
  };
}

async function runDeviceAction(payload) {
  const action = String(payload?.action || '').trim();
  if (action === 'wifi') {
    await runAdb(['shell', 'svc', 'wifi', payload.enabled ? 'enable' : 'disable']);
    return { action, enabled: Boolean(payload.enabled) };
  }
  if (action === 'mobileData') {
    await runAdb(['shell', 'cmd', 'phone', 'data', payload.enabled ? 'enable' : 'disable']);
    return { action, enabled: Boolean(payload.enabled) };
  }
  if (action === 'brightness') {
    const brightness = Number(payload.brightness);
    if (!Number.isInteger(brightness) || brightness < 0 || brightness > 255) {
      throw new Error('brightness must be an integer from 0 to 255');
    }
    await runAdb(['shell', 'settings', 'put', 'system', 'screen_brightness_mode', '0']);
    await runAdb(['shell', 'settings', 'put', 'system', 'screen_brightness', String(brightness)]);
    return { action, brightness };
  }
  if (action === 'forceStop') {
    const packageName = requireSafePackageName(payload.packageName);
    await runAdb(['shell', 'am', 'force-stop', packageName]);
    return { action, packageName };
  }
  if (action === 'forceStopRunning') {
    const packages = parsePackages(await runAdb(['shell', 'pm', 'list', 'packages', '-3'], 15000));
    const running = parseRunningPackages(await runAdb(['shell', 'ps', '-A'], 15000), packages);
    for (const packageName of running) {
      await runAdb(['shell', 'am', 'force-stop', packageName]);
    }
    return { action, packages: running };
  }
  throw new Error('unsupported device action');
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sendDownload(res, status, { body, contentType, filename }) {
  res.writeHead(status, {
    'content-type': contentType,
    'content-length': Buffer.byteLength(body),
    'content-disposition': `attachment; filename="${filename.replaceAll('"', '')}"`,
  });
  res.end(body);
}

async function readJson(req, maxBytes = 25 * 1024 * 1024) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (Buffer.byteLength(body) > maxBytes) throw new Error('request body is too large');
  }
  return body ? JSON.parse(body) : {};
}

async function handleApi(req, res, url) {
  try {
    if (req.method === 'GET' && url.pathname === '/api/status') {
      const devices = await runAdb(['devices']);
      sendJson(res, 200, { ok: true, devices });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/device') {
      sendJson(res, 200, { ok: true, result: await getDeviceDashboard() });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/device/action') {
      const payload = await readJson(req);
      sendJson(res, 200, { ok: true, result: await runDeviceAction(payload) });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/search') {
      const q = (url.searchParams.get('q') || '').trim();
      const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 50), 1), 200);
      if (!q) {
        sendJson(res, 400, { ok: false, error: 'q is required' });
        return;
      }
      const [sms, mms] = await Promise.allSettled([querySmsSearch(q, limit), queryMmsSearch(q, limit)]);
      const results = [
        ...(sms.status === 'fulfilled' ? sms.value : []),
        ...(mms.status === 'fulfilled' ? mms.value : []),
      ].sort((a, b) => (b.dateMs || 0) - (a.dateMs || 0));
      sendJson(res, 200, {
        ok: true,
        q,
        results: results.slice(0, limit),
        warnings: [sms, mms]
          .filter((result) => result.status === 'rejected')
          .map((result) => result.reason.message),
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/contacts/export') {
      const format = String(url.searchParams.get('format') || 'json').trim().toLowerCase();
      sendDownload(res, 200, await exportContacts(format));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/contacts/analyze') {
      sendJson(res, 200, { ok: true, result: await analyzeContacts() });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/contacts') {
      if (url.searchParams.get('refresh') === '1') {
        contactCache.loadedAt = 0;
        threadContactCache.clear();
      }
      const q = url.searchParams.get('q') || '';
      const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 250), 1), 1000);
      sendJson(res, 200, { ok: true, q, results: await listContacts(q, limit) });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/conversations') {
      const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 80), 1), 300);
      sendJson(res, 200, { ok: true, results: await queryConversations(limit) });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/conversations/stream') {
      const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 80), 1), 300);
      await streamConversations(res, limit);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/conversations/previews') {
      const ids = (url.searchParams.get('ids') || '').split(',').map((id) => id.trim()).filter(Boolean).slice(0, 300);
      sendJson(res, 200, { ok: true, results: await queryConversationPreviews(ids) });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/conversations/labels') {
      const ids = (url.searchParams.get('ids') || '').split(',').map((id) => id.trim()).filter(Boolean).slice(0, 500);
      sendJson(res, 200, { ok: true, results: await queryConversationLabels(ids) });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/mms/recoverable') {
      const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 50), 1), 150);
      sendJson(res, 200, { ok: true, results: await queryRecoverableMms(limit) });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/contact') {
      const id = url.searchParams.get('id');
      sendJson(res, 200, { ok: true, result: await getContactDetails(id) });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/thread') {
      const id = url.searchParams.get('id');
      const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 200), 1), 500);
      const thread = await queryThread(id, limit);
      sendJson(res, 200, { ok: true, id, results: thread.messages, warnings: thread.warnings });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/recent') {
      const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 50), 1), 200);
      sendJson(res, 200, { ok: true, results: await queryRecent(limit) });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/calls') {
      const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 80), 1), 300);
      sendJson(res, 200, { ok: true, results: await queryRecentCalls(limit) });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/call/dial') {
      const payload = await readJson(req);
      await openDialer(payload.number);
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'GET' && url.pathname.startsWith('/api/mms/part/')) {
      let partId;
      try {
        partId = safeMmsPartId(url.pathname.split('/').pop());
      } catch {
        sendJson(res, 400, { ok: false, error: 'invalid MMS part id' });
        return;
      }

      const metaOutput = await shellContentQuery({
        uri: 'content://mms/part',
        projection: '_id:ct:name:fn',
        where: `_id=${partId}`,
      });
      const meta = parseContentRows(metaOutput)[0];
      if (!isDownloadableMmsPart(meta)) {
        sendJson(res, 404, { ok: false, error: 'supported MMS part not found' });
        return;
      }
      const filename = [meta.name, meta.fn].find((value) => value && value !== 'NULL') || `mms-part-${partId}`;

      const child = streamAdb(['shell', 'content', 'read', '--uri', `content://mms/part/${partId}`], 60000);
      res.writeHead(200, {
        'content-type': meta.ct,
        'cache-control': 'private, max-age=300',
        'content-disposition': isVCardPart(meta) ? `attachment; filename="${filename.replaceAll('"', '')}"` : 'inline',
      });
      child.stdout.pipe(res);
      child.on('close', (code) => {
        if (code !== 0 && !res.writableEnded) res.end();
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/compose') {
      const payload = await readJson(req);
      sendJson(res, 200, { ok: true, result: await composeDraft(payload) });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/contact/open') {
      const payload = await readJson(req);
      await openContact(payload.contactId, 'android.intent.action.VIEW');
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/contact/edit') {
      const payload = await readJson(req);
      await openContact(payload.contactId, 'android.intent.action.EDIT');
      invalidateContactCaches();
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/contact/create') {
      const payload = await readJson(req);
      sendJson(res, 200, { ok: true, result: await createDirectContact(payload.name, payload.phone) });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/contact/create-from-mms-part') {
      const payload = await readJson(req);
      sendJson(res, 200, { ok: true, result: await createContactFromMmsPart(payload.partId) });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/contact/save') {
      const payload = await readJson(req);
      sendJson(res, 200, { ok: true, result: await saveDirectContact(payload.contactId, payload.name, payload.phone) });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/contacts/merge') {
      const payload = await readJson(req);
      sendJson(res, 200, { ok: true, result: await mergeContacts(payload.keepContactId, payload.mergeContactIds) });
      return;
    }

    sendJson(res, 404, { ok: false, error: 'not found' });
  } catch (error) {
    sendJson(res, 500, { ok: false, error: error.message });
  }
}

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
};

async function serveStatic(res, urlPath) {
  const requested = urlPath === '/' ? '/index.html' : urlPath;
  const filePath = path.normalize(path.join(PUBLIC_DIR, requested));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    sendJson(res, 403, { ok: false, error: 'forbidden' });
    return;
  }

  try {
    const body = await readFile(filePath);
    res.writeHead(200, { 'content-type': mimeTypes[path.extname(filePath)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    sendJson(res, 404, { ok: false, error: 'not found' });
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname.startsWith('/api/')) {
    await handleApi(req, res, url);
  } else {
    await serveStatic(res, url.pathname);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`ADB SMS Browser running at http://${HOST}:${PORT}`);
});
