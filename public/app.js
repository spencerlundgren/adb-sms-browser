const statusEl = document.querySelector('#status');
const resultsEl = document.querySelector('#results');
const threadEl = document.querySelector('#thread');
const threadTitleEl = document.querySelector('#threadTitle');
const searchForm = document.querySelector('#searchForm');
const searchInput = document.querySelector('#searchInput');
const recentButton = document.querySelector('#recentButton');
const recoverableMmsButton = document.querySelector('#recoverableMmsButton');
const statusButton = document.querySelector('#statusButton');
const replyButton = document.querySelector('#replyButton');
const composeDialog = document.querySelector('#composeDialog');
const composeForm = document.querySelector('#composeForm');
const composeTo = document.querySelector('#composeTo');
const composeBody = document.querySelector('#composeBody');
const cancelCompose = document.querySelector('#cancelCompose');
const messagesTab = document.querySelector('#messagesTab');
const callsTab = document.querySelector('#callsTab');
const contactsTab = document.querySelector('#contactsTab');
const deviceTab = document.querySelector('#deviceTab');
const messagesView = document.querySelector('#messagesView');
const callsView = document.querySelector('#callsView');
const contactsView = document.querySelector('#contactsView');
const deviceView = document.querySelector('#deviceView');
const refreshCallsButton = document.querySelector('#refreshCallsButton');
const callsStatusEl = document.querySelector('#callsStatus');
const callsListEl = document.querySelector('#callsList');
const openContactButton = document.querySelector('#openContactButton');
const createContactButton = document.querySelector('#createContactButton');
const contactSearchForm = document.querySelector('#contactSearchForm');
const contactSearchInput = document.querySelector('#contactSearchInput');
const refreshContactsButton = document.querySelector('#refreshContactsButton');
const contactStatusEl = document.querySelector('#contactStatus');
const contactsListEl = document.querySelector('#contactsList');
const createContactForm = document.querySelector('#createContactForm');
const newContactName = document.querySelector('#newContactName');
const newContactPhone = document.querySelector('#newContactPhone');
const exportContactsJsonButton = document.querySelector('#exportContactsJsonButton');
const exportContactsVcfButton = document.querySelector('#exportContactsVcfButton');
const exportContactsCsvButton = document.querySelector('#exportContactsCsvButton');
const analyzeContactsButton = document.querySelector('#analyzeContactsButton');
const contactAnalysisEl = document.querySelector('#contactAnalysis');
const editContactDialog = document.querySelector('#editContactDialog');
const editContactForm = document.querySelector('#editContactForm');
const editContactId = document.querySelector('#editContactId');
const editContactName = document.querySelector('#editContactName');
const editContactPhone = document.querySelector('#editContactPhone');
const cancelEditContact = document.querySelector('#cancelEditContact');
const inlineComposeForm = document.querySelector('#inlineComposeForm');
const inlineComposeRecipient = document.querySelector('#inlineComposeRecipient');
const inlineComposeBody = document.querySelector('#inlineComposeBody');
const inlineComposeButton = document.querySelector('#inlineComposeButton');
const refreshDeviceButton = document.querySelector('#refreshDeviceButton');
const deviceStatusEl = document.querySelector('#deviceStatus');
const deviceSummaryEl = document.querySelector('#deviceSummary');
const brightnessForm = document.querySelector('#brightnessForm');
const brightnessInput = document.querySelector('#brightnessInput');
const brightnessValue = document.querySelector('#brightnessValue');
const appsCount = document.querySelector('#appsCount');
const forceStopRunningButton = document.querySelector('#forceStopRunningButton');
const appsListEl = document.querySelector('#appsList');

let selectedAddress = '';
let selectedMessage = null;
let selectedRecipients = [];
let resultsRequestId = 0;
let threadRequestId = 0;

function setStatus(message, isError = false) {
  statusEl.textContent = message;
  statusEl.style.color = isError ? '#9b2c2c' : '#6b5944';
}

function setContactStatus(message, isError = false) {
  contactStatusEl.textContent = message;
  contactStatusEl.style.color = isError ? '#9b2c2c' : '#6b5944';
}

function setCallsStatus(message, isError = false) {
  callsStatusEl.textContent = message;
  callsStatusEl.style.color = isError ? '#9b2c2c' : '#6b5944';
}

function setDeviceStatus(message, isError = false) {
  deviceStatusEl.textContent = message;
  deviceStatusEl.style.color = isError ? '#9b2c2c' : '#6b5944';
}

function switchView(view) {
  const showCalls = view === 'calls';
  const showContacts = view === 'contacts';
  const showDevice = view === 'device';
  messagesTab.classList.toggle('active', !showCalls && !showContacts && !showDevice);
  callsTab.classList.toggle('active', showCalls);
  contactsTab.classList.toggle('active', showContacts);
  deviceTab.classList.toggle('active', showDevice);
  messagesView.classList.toggle('active', !showCalls && !showContacts && !showDevice);
  callsView.classList.toggle('active', showCalls);
  contactsView.classList.toggle('active', showContacts);
  deviceView.classList.toggle('active', showDevice);
}

function formatDate(iso) {
  if (!iso) return 'unknown date';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

function text(value) {
  return value || '';
}

function yesNo(value) {
  if (value === true) return 'On';
  if (value === false) return 'Off';
  return 'Unknown';
}

function formatUptime(seconds) {
  if (!Number.isFinite(seconds)) return 'Unknown';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days) return `${days}d ${hours}h ${minutes}m`;
  if (hours) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function batteryLabel(battery) {
  if (!battery || battery.level == null) return 'Unknown';
  const scale = battery.scale || 100;
  const percent = Math.round((battery.level / scale) * 100);
  return `${percent}%${battery.temperatureC == null ? '' : `, ${battery.temperatureC.toFixed(1)} C`}`;
}

function labelFor(item) {
  if (item.isGroup) return item.contactName || 'Group conversation';
  if (item.contactName && item.address) return `${item.contactName} (${item.address})`;
  return item.contactName || item.address || 'Unknown sender';
}

function recipientsFor(item) {
  if (!item) return [];
  const values = item.participants?.length
    ? item.participants.map((participant) => participant.address)
    : [item.address];
  return [...new Set(values.map((value) => text(value).trim()).filter(Boolean))];
}

function updateContactActions(item) {
  selectedMessage = item;
  selectedRecipients = recipientsFor(item);
  selectedAddress = selectedRecipients[0] || '';
  const isSingleAddress = !item?.isGroup && Boolean(selectedAddress);
  const hasRecipients = selectedRecipients.length > 0;
  replyButton.disabled = !hasRecipients;
  openContactButton.disabled = !isSingleAddress || !item?.contactId;
  createContactButton.disabled = !isSingleAddress || Boolean(item?.contactId);
  inlineComposeForm.classList.toggle('disabled', !hasRecipients);
  inlineComposeBody.disabled = !hasRecipients;
  inlineComposeButton.disabled = !hasRecipients;
  inlineComposeRecipient.textContent = hasRecipients
    ? `Draft to ${labelFor(item)}${selectedRecipients.length > 1 ? ` (${selectedRecipients.length} recipients)` : ''}`
    : 'Open a thread to draft a message.';
  syncInlineComposerMode();
}

function readImageAsBase64(file) {
  return new Promise((resolve, reject) => {
    if (!file) {
      resolve(null);
      return;
    }
    if (!file.type.startsWith('image/')) {
      reject(new Error('Only image attachments are supported.'));
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      reject(new Error('Image must be 15MB or smaller.'));
      return;
    }

    const reader = new FileReader();
    reader.addEventListener('load', () => {
      const result = String(reader.result || '');
      resolve({
        name: file.name,
        type: file.type,
        dataBase64: result.includes(',') ? result.split(',')[1] : result,
      });
    });
    reader.addEventListener('error', () => reject(new Error('Could not read image file.')));
    reader.readAsDataURL(file);
  });
}

function syncInlineComposerMode() {
  const hasRecipients = selectedRecipients.length > 0;
  inlineComposeBody.disabled = !hasRecipients;
  inlineComposeBody.placeholder = 'Type a draft message...';
}

async function api(path, options) {
  const response = await fetch(path, options);
  const payload = await response.json();
  if (!response.ok || !payload.ok) throw new Error(payload.error || 'request failed');
  return payload;
}

function renderResults(items) {
  resultsEl.innerHTML = '';
  if (!items.length) {
    resultsEl.className = 'results empty';
    resultsEl.textContent = 'No messages found.';
    return;
  }

  resultsEl.className = 'results';
  for (const item of items) {
    appendResult(item);
  }
}

function appendResult(item) {
  if (item.source === 'recoverable-mms') {
    resultsEl.append(renderRecoverableMmsResult(item));
    return;
  }

  const button = document.createElement('button');
  button.className = 'result-card';
  button.type = 'button';
  button.dataset.threadId = item.threadId;
  if (item.participantIds?.length) button.dataset.participantIds = item.participantIds.join(' ');
  button.innerHTML = `
    <div class="meta">
      <span class="source"></span>
      <span class="contact"></span>
      <span class="date"></span>
      <span class="direction"></span>
    </div>
    <div class="snippet"></div>
  `;
  button.querySelector('.source').textContent = item.source.toUpperCase();
  if (item.source === 'conversation') button.querySelector('.source').remove();
  button.querySelector('.contact').textContent = labelFor(item);
  button.querySelector('.date').textContent = formatDate(item.date);
  button.querySelector('.direction').textContent = item.direction;
  button.querySelector('.snippet').textContent = item.body;
  renderResultPreview(button, item);
  if (needsConversationPreview(item)) renderPreviewPending(button);
  button.addEventListener('click', () => loadThread(item));
  resultsEl.append(button);
}

function needsConversationPreview(item) {
  return item.source === 'conversation' && item.body === '[MMS attachment]';
}

function setResultsLoading(message) {
  resultsEl.className = 'results empty loading';
  resultsEl.innerHTML = '<span class="spinner" aria-hidden="true"></span><span></span>';
  resultsEl.querySelector('span:last-child').textContent = message;
}

async function loadConversationPreviews(items, requestId, statusPrefix = `Loaded ${items.length} recent conversations`) {
  const threadIds = items
    .filter((item) => item.threadId && needsConversationPreview(item))
    .map((item) => item.threadId);
  if (!threadIds.length) return;

  try {
    let nextIndex = 0;
    let loaded = 0;

    const loadNext = async () => {
      while (nextIndex < threadIds.length && requestId === resultsRequestId) {
        const threadId = threadIds[nextIndex];
        nextIndex += 1;
        const payload = await api(`/api/conversations/previews?ids=${encodeURIComponent(threadId)}`);
        if (requestId !== resultsRequestId) return;
        const preview = payload.results?.[threadId];
        if (preview) patchConversationPreview(threadId, preview);
        loaded += 1;
        setStatus(`${statusPrefix}. MMS previews ${loaded}/${threadIds.length}...`);
      }
    };

    await loadNext();
    for (const item of items) {
      resultsEl.querySelector(`.result-card[data-thread-id="${CSS.escape(item.threadId)}"] .preview-pending`)?.remove();
    }
    setStatus(`${statusPrefix}. MMS previews loaded.`);
  } catch (error) {
    if (requestId === resultsRequestId) setStatus(`Loaded conversations. Preview update failed: ${error.message}`, true);
  }
}

async function loadConversationsStream(requestId) {
  const response = await fetch('/api/conversations/stream?limit=120');
  if (!response.ok || !response.body) throw new Error('streaming conversations failed');

  resultsEl.className = 'results';
  resultsEl.innerHTML = '';
  const items = [];
  let batch = [];
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const flushBatch = async () => {
    if (!batch.length || requestId !== resultsRequestId) return;
    const currentBatch = batch;
    batch = [];
    const start = items.length - currentBatch.length + 1;
    const end = items.length;
    setStatus(`Loaded conversations ${start}-${end}. Loading names...`);
    await loadConversationLabels(currentBatch, requestId);
    if (requestId !== resultsRequestId) return;
    setStatus(`Loaded conversations ${start}-${end}. Loading MMS previews for this batch...`);
    await loadConversationPreviews(currentBatch, requestId, `Loaded conversations ${start}-${end}`);
  };

  const processLine = async (line) => {
    if (!line.trim() || requestId !== resultsRequestId) return;
    const event = JSON.parse(line);
    if (event.type === 'conversation') {
      items.push(event.item);
      batch.push(event.item);
      appendResult(event.item);
      setStatus(`Loaded ${items.length} recent conversation${items.length === 1 ? '' : 's'}...`);
      if (batch.length >= 5) await flushBatch();
    } else if (event.type === 'labels') {
      patchConversationLabels(event.labels || {});
    } else if (event.type === 'warning') {
      setStatus(`Loaded ${items.length} conversations. Warning: ${event.error}`, true);
    } else if (event.type === 'error') {
      throw new Error(event.error || 'conversation stream failed');
    }
  };

  while (requestId === resultsRequestId) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) await processLine(line);
    if (done) break;
  }
  if (buffer.trim()) await processLine(buffer);
  await flushBatch();

  if (requestId !== resultsRequestId) return;
  setStatus(`Loaded ${items.length} recent conversations.`);
}

async function loadConversationLabels(items, requestId) {
  const recipientIds = [...new Set(items.flatMap((item) => item.participantIds || []))];
  if (!recipientIds.length) return;
  const payload = await api(`/api/conversations/labels?ids=${encodeURIComponent(recipientIds.join(','))}`);
  if (requestId !== resultsRequestId) return;
  patchConversationLabels(payload.results || {});
}

function patchConversationLabels(labels) {
  for (const card of resultsEl.querySelectorAll('.result-card[data-participant-ids]')) {
    const ids = card.dataset.participantIds.split(/\s+/).filter(Boolean);
    const participants = ids.map((id) => labels[id]).filter(Boolean);
    if (!participants.length) continue;
    const contact = card.querySelector('.contact');
    if (!contact) continue;
    contact.textContent = participants.length === 1
      ? (participants[0].contactName || participants[0].address || contact.textContent)
      : participants.map((participant) => participant.contactName || participant.address).join(', ');
  }
}

function patchConversationPreview(threadId, preview) {
  const card = resultsEl.querySelector(`.result-card[data-thread-id="${CSS.escape(threadId)}"]`);
  if (!card) return;
  const snippet = card.querySelector('.snippet');
  if (snippet && preview.body) snippet.textContent = preview.body;
  card.querySelector('.result-preview')?.remove();
  card.querySelector('.preview-pending')?.remove();
  renderResultPreview(card, { mmsPreview: preview.mmsPreview });
}

function renderPreviewPending(container) {
  const pending = document.createElement('div');
  pending.className = 'preview-pending';
  pending.innerHTML = '<span class="mini-spinner" aria-hidden="true"></span><span>Loading latest MMS...</span>';
  container.append(pending);
}

function renderResultPreview(container, item) {
  const preview = item.mmsPreview;
  if (preview?.attachment?.type !== 'image') return;

  const wrap = document.createElement('div');
  wrap.className = 'result-preview';
  const image = document.createElement('img');
  image.src = `/api/mms/part/${encodeURIComponent(preview.attachment.id)}`;
  image.alt = preview.attachment.name || 'MMS image thumbnail';
  image.loading = 'lazy';
  wrap.append(image);

  const textWrap = document.createElement('div');
  textWrap.className = 'result-preview-text';
  const label = document.createElement('strong');
  label.textContent = 'Latest MMS image';
  const body = document.createElement('span');
  body.textContent = preview.body || preview.attachment?.name || '';
  textWrap.append(label, body);
  wrap.append(textWrap);
  container.append(wrap);
}

function renderRecoverableMmsResult(item) {
  const card = document.createElement('article');
  card.className = 'result-card recoverable-result';
  card.dataset.threadId = item.threadId;

  const meta = document.createElement('div');
  meta.className = 'meta';
  for (const value of ['MMS', labelFor(item), formatDate(item.date), item.direction]) {
    const span = document.createElement('span');
    span.textContent = value;
    meta.append(span);
  }

  const snippet = document.createElement('div');
  snippet.className = 'snippet';
  snippet.textContent = item.body;

  const actions = document.createElement('div');
  actions.className = 'recoverable-actions';
  const openThread = document.createElement('button');
  openThread.type = 'button';
  openThread.className = 'secondary';
  openThread.textContent = 'Open Thread';
  openThread.disabled = !item.threadId;
  openThread.addEventListener('click', () => loadThread(item));
  actions.append(openThread);

  card.append(meta, snippet, actions);
  if (item.part?.type === 'contact-card') {
    card.append(renderContactCardAttachment(item.part));
  } else if (item.part) {
    card.append(renderFileAttachment(item.part));
  }
  return card;
}

function renderThread(items) {
  threadEl.innerHTML = '';
  if (!items.length) {
    threadEl.className = 'thread empty';
    threadEl.textContent = 'No thread messages found.';
    return;
  }

  threadEl.className = 'thread';
  for (const item of items) {
    const message = document.createElement('article');
    message.className = `message ${item.direction === 'sent' ? 'sent' : 'received'}`;
    message.innerHTML = `
      <div class="meta">
        <span class="source"></span>
        <span class="contact"></span>
        <span class="date"></span>
        <span class="direction"></span>
      </div>
      <div class="body"></div>
    `;
    message.querySelector('.source').textContent = item.source.toUpperCase();
    message.querySelector('.contact').textContent = labelFor(item);
    message.querySelector('.date').textContent = formatDate(item.date);
    message.querySelector('.direction').textContent = item.direction;
    message.querySelector('.body').textContent = item.body;
    if (item.attachments?.length) {
      const attachments = document.createElement('div');
      attachments.className = 'attachments';
      for (const attachment of item.attachments) {
        if (attachment.type === 'contact-card') {
          attachments.append(renderContactCardAttachment(attachment));
        } else {
          const link = document.createElement('a');
          link.href = `/api/mms/part/${encodeURIComponent(attachment.id)}`;
          link.target = '_blank';
          link.rel = 'noreferrer';

          const image = document.createElement('img');
          image.src = link.href;
          image.alt = attachment.name || 'MMS image attachment';
          image.loading = 'lazy';

          link.append(image);
          attachments.append(link);
        }
      }
      message.append(attachments);
    }
    threadEl.append(message);
  }
  threadEl.scrollTop = threadEl.scrollHeight;
}

function renderContactCardAttachment(attachment) {
  const card = document.createElement('article');
  card.className = 'vcard-attachment';

  const contact = attachment.contact || {};
  const title = document.createElement('strong');
  title.textContent = contact.name || attachment.name || 'Contact card';

  const details = document.createElement('div');
  details.className = 'vcard-details';
  const rows = [
    contact.organization ? `Org: ${contact.organization}` : '',
    ...(contact.phones || []).map((phone) => `Phone: ${phone}`),
    ...(contact.emails || []).map((email) => `Email: ${email}`),
  ].filter(Boolean);
  details.textContent = rows.length ? rows.join('\n') : 'No contact details parsed.';

  const actions = document.createElement('div');
  actions.className = 'vcard-actions';

  const saveButton = document.createElement('button');
  saveButton.type = 'button';
  saveButton.textContent = 'Save Contact';
  saveButton.disabled = !rows.length;
  saveButton.addEventListener('click', () => saveMmsContactCard(attachment));

  const downloadLink = document.createElement('a');
  downloadLink.className = 'button-link secondary';
  downloadLink.href = `/api/mms/part/${encodeURIComponent(attachment.id)}`;
  downloadLink.textContent = 'Download vCard';

  actions.append(saveButton, downloadLink);
  card.append(title, details, actions);
  return card;
}

function renderFileAttachment(attachment) {
  const card = document.createElement('article');
  card.className = 'vcard-attachment';

  const title = document.createElement('strong');
  title.textContent = attachment.name || `${attachment.type || 'file'} attachment`;

  const details = document.createElement('div');
  details.className = 'vcard-details';
  const lines = [
    `Type: ${attachment.contentType || attachment.type || 'unknown'}`,
    attachment.event?.summary ? `Event: ${attachment.event.summary}` : '',
    attachment.event?.starts ? `Starts: ${attachment.event.starts}` : '',
    attachment.event?.location ? `Location: ${attachment.event.location}` : '',
  ].filter(Boolean);
  details.textContent = lines.join('\n');

  const actions = document.createElement('div');
  actions.className = 'vcard-actions';
  const downloadLink = document.createElement('a');
  downloadLink.className = 'button-link secondary';
  downloadLink.href = `/api/mms/part/${encodeURIComponent(attachment.id)}`;
  downloadLink.textContent = 'Download File';
  actions.append(downloadLink);

  card.append(title, details, actions);
  return card;
}

function renderContacts(items) {
  contactsListEl.innerHTML = '';
  if (!items.length) {
    contactsListEl.className = 'contacts-list empty';
    contactsListEl.textContent = 'No contacts found.';
    return;
  }

  contactsListEl.className = 'contacts-list';
  for (const contact of items) {
    const card = document.createElement('article');
    card.className = 'contact-card';

    const title = document.createElement('h3');
    title.textContent = contact.name || 'Unnamed contact';

    const phones = document.createElement('div');
    phones.className = 'contact-phones';
    phones.textContent = contact.phones?.join('\n') || 'No phone numbers';

    const actions = document.createElement('div');
    actions.className = 'contact-actions';

    const openButton = document.createElement('button');
    openButton.type = 'button';
    openButton.className = 'secondary';
    openButton.textContent = 'Open';
    openButton.addEventListener('click', () => openContact(contact.id));

    const editButton = document.createElement('button');
    editButton.type = 'button';
    editButton.className = 'secondary';
    editButton.textContent = 'Edit';
    editButton.addEventListener('click', () => loadContactEditor(contact.id));

    const messageButton = document.createElement('button');
    messageButton.type = 'button';
    messageButton.className = 'secondary';
    messageButton.textContent = 'Message';
    messageButton.disabled = !contact.primaryPhone;
    messageButton.addEventListener('click', () => {
      switchView('messages');
      composeTo.value = contact.primaryPhone;
      composeBody.value = '';
      composeDialog.showModal();
    });

    actions.append(openButton, editButton, messageButton);
    card.append(title, phones, actions);
    contactsListEl.append(card);
  }
}

function callLabel(call) {
  return call.contactName ? `${call.contactName} (${call.number})` : call.number || 'Unknown number';
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0s';
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return minutes ? `${minutes}m ${rest}s` : `${rest}s`;
}

function renderCalls(items) {
  callsListEl.innerHTML = '';
  if (!items.length) {
    callsListEl.className = 'calls-list empty';
    callsListEl.textContent = 'No recent calls found.';
    return;
  }

  callsListEl.className = 'calls-list';
  for (const call of items) {
    const card = document.createElement('article');
    card.className = `call-card ${call.type}`;

    const title = document.createElement('h3');
    title.textContent = callLabel(call);

    const meta = document.createElement('div');
    meta.className = 'call-meta';
    meta.textContent = `${call.type} • ${formatDate(call.date)} • ${formatDuration(call.durationSeconds)}`;

    const actions = document.createElement('div');
    actions.className = 'contact-actions';

    const dialButton = document.createElement('button');
    dialButton.type = 'button';
    dialButton.textContent = 'Open Call Draft';
    dialButton.addEventListener('click', () => openCallDraft(call.number));

    const smsButton = document.createElement('button');
    smsButton.type = 'button';
    smsButton.className = 'secondary';
    smsButton.textContent = 'Open SMS Draft';
    smsButton.addEventListener('click', () => {
      switchView('messages');
      composeTo.value = call.number;
      composeBody.value = '';
      composeDialog.showModal();
    });

    actions.append(dialButton, smsButton);

    if (call.contactId) {
      const openButton = document.createElement('button');
      openButton.type = 'button';
      openButton.className = 'secondary';
      openButton.textContent = 'Open Contact';
      openButton.addEventListener('click', () => openContact(call.contactId));
      actions.append(openButton);
    } else {
      const createButton = document.createElement('button');
      createButton.type = 'button';
      createButton.className = 'secondary';
      createButton.textContent = 'Create Contact';
      createButton.addEventListener('click', () => {
        switchView('contacts');
        newContactName.value = '';
        newContactPhone.value = call.number;
        newContactName.focus();
      });
      actions.append(createButton);
    }

    card.append(title, meta, actions);
    callsListEl.append(card);
  }
}

function contactLabel(contact) {
  const name = contact.name || 'Unnamed contact';
  const phone = contact.primaryPhone || contact.phones?.[0] || '';
  return phone ? `${name} (${phone})` : name;
}

function accountLabel(mergeInfo) {
  const accounts = mergeInfo?.accounts || [];
  if (!accounts.length) return 'unknown account';
  return accounts.map((account) => account.accountType || account.accountName || 'local').join(', ');
}

function renderContactAnalysis(result) {
  contactAnalysisEl.innerHTML = '';
  contactAnalysisEl.className = 'contact-analysis';

  const summary = document.createElement('div');
  summary.className = 'analysis-summary';
  summary.append(
    dashboardItem('Contacts', String(result.totalContacts || 0)),
    dashboardItem('Duplicate Numbers', String(result.duplicatePhones?.length || 0)),
    dashboardItem('Unnamed Contacts', String(result.unnamed?.length || 0)),
    dashboardItem('Suspicious Numbers', String(result.badPhones?.length || 0)),
  );
  contactAnalysisEl.append(summary);

  const addSection = (title, emptyText, items, renderItem) => {
    const section = document.createElement('section');
    section.className = 'analysis-section';
    const heading = document.createElement('h3');
    heading.textContent = title;
    section.append(heading);
    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'note';
      empty.textContent = emptyText;
      section.append(empty);
    } else {
      for (const item of items) section.append(renderItem(item));
    }
    contactAnalysisEl.append(section);
  };

  addSection('Duplicate Phone Numbers', 'No duplicate phone numbers found.', result.duplicatePhones || [], (group) => {
    const card = document.createElement('article');
    card.className = 'analysis-card';
    const title = document.createElement('strong');
    title.textContent = group.normalized;
    const list = document.createElement('ul');
    const entriesByContactId = new Map();
    for (const entry of group.entries || []) {
      if (entry.contact?.id && !entriesByContactId.has(String(entry.contact.id))) entriesByContactId.set(String(entry.contact.id), entry);
      const item = document.createElement('li');
      item.textContent = `${contactLabel(entry.contact)} as ${entry.phone} [${accountLabel(entry.mergeInfo)}]`;
      list.append(item);
    }
    const actions = document.createElement('div');
    actions.className = 'merge-actions';
    const duplicateEntries = [...entriesByContactId.values()];
    if (duplicateEntries.length > 1) {
      for (const entry of duplicateEntries) {
        const contact = entry.contact;
        const sources = duplicateEntries.filter((sourceEntry) => String(sourceEntry.contact.id) !== String(contact.id));
        const canDeleteSources = sources.every((sourceEntry) => sourceEntry.mergeInfo?.canDelete);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'secondary';
        button.textContent = `Keep ${contact.name || contact.primaryPhone || contact.id}`;
        button.disabled = !canDeleteSources;
        button.title = canDeleteSources
          ? 'Merge into this contact and delete the other local raw contact records.'
          : 'Cannot delete one or more source contacts because they are external account records, such as WhatsApp.';
        button.addEventListener('click', () => mergeDuplicateContacts(duplicateEntries.map((sourceEntry) => sourceEntry.contact), contact.id));
        actions.append(button);
      }
    }
    card.append(title, list, actions);
    return card;
  });

  addSection('Unnamed Contacts', 'No unnamed contacts found.', result.unnamed || [], (contact) => {
    const card = document.createElement('article');
    card.className = 'analysis-card';
    card.textContent = contactLabel(contact);
    return card;
  });

  addSection('Suspicious Phone Numbers', 'No suspicious phone numbers found.', result.badPhones || [], (entry) => {
    const card = document.createElement('article');
    card.className = 'analysis-card';
    card.textContent = `${contactLabel(entry.contact)} has ${entry.phone || 'blank phone'}`;
    return card;
  });
}

function downloadContacts(format) {
  window.location.href = `/api/contacts/export?format=${encodeURIComponent(format)}`;
}

async function analyzeContacts() {
  setContactStatus('Analyzing contacts...');
  contactAnalysisEl.className = 'contact-analysis empty';
  contactAnalysisEl.textContent = 'Analyzing contacts...';
  try {
    const payload = await api('/api/contacts/analyze');
    renderContactAnalysis(payload.result);
    setContactStatus('Contact analysis complete. Review results before making manual edits.');
  } catch (error) {
    contactAnalysisEl.className = 'contact-analysis empty';
    contactAnalysisEl.textContent = 'Could not analyze contacts.';
    setContactStatus(error.message, true);
  }
}

async function mergeDuplicateContacts(contacts, keepContactId) {
  const keep = contacts.find((contact) => String(contact.id) === String(keepContactId));
  const mergeContacts = contacts.filter((contact) => String(contact.id) !== String(keepContactId));
  if (!keep || !mergeContacts.length) return;

  const confirmed = window.confirm([
    'Merge duplicate contacts?',
    '',
    `Keep: ${contactLabel(keep)}`,
    `Delete after merge: ${mergeContacts.map(contactLabel).join(', ')}`,
    '',
    'This is destructive. The kept contact will remain, missing phone numbers will be copied, and the other local contact records will be deleted.',
  ].join('\n'));
  if (!confirmed) return;

  setContactStatus('Merging duplicate contacts...');
  try {
    const payload = await api('/api/contacts/merge', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        keepContactId,
        mergeContactIds: mergeContacts.map((contact) => contact.id),
      }),
    });
    setContactStatus(`Merged ${payload.result.mergedContactIds.length} contact(s).`);
    await Promise.all([
      analyzeContacts(),
      runContactSearch(contactSearchInput.value.trim(), true),
    ]);
  } catch (error) {
    setContactStatus(error.message, true);
  }
}

function dashboardItem(label, value) {
  const article = document.createElement('article');
  article.className = 'metric-card';

  const title = document.createElement('span');
  title.textContent = label;

  const body = document.createElement('strong');
  body.textContent = value || 'Unknown';

  article.append(title, body);
  return article;
}

function dashboardToggleItem(label, enabled, action) {
  const article = document.createElement('article');
  article.className = `metric-card toggle-metric ${enabled ? 'is-on' : 'is-off'}`;

  const textWrap = document.createElement('div');
  const title = document.createElement('span');
  title.textContent = label;
  const body = document.createElement('strong');
  body.textContent = yesNo(enabled);
  textWrap.append(title, body);

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'secondary';
  button.textContent = enabled ? 'Turn Off' : 'Turn On';
  button.addEventListener('click', () => runDeviceAction(
    { action, enabled: !enabled },
    `${enabled ? 'Turning off' : 'Turning on'} ${label.toLowerCase()}...`,
  ));

  article.append(textWrap, button);
  return article;
}

function renderDeviceDashboard(result) {
  const device = result.device || {};
  const battery = result.battery || {};
  const connectivity = result.connectivity || {};
  const display = result.display || {};
  const storage = result.storage || [];
  const apps = result.apps || { installed: [], running: [] };

  deviceSummaryEl.className = 'device-grid';
  deviceSummaryEl.innerHTML = '';
  deviceSummaryEl.append(
    dashboardItem('Model', [device.manufacturer, device.model].filter(Boolean).join(' ')),
    dashboardItem('Android', device.androidVersion ? `${device.androidVersion}${device.securityPatch ? `, patch ${device.securityPatch}` : ''}` : ''),
    dashboardItem('Build', device.buildDisplay),
    dashboardItem('Uptime', formatUptime(device.uptimeSeconds)),
    dashboardItem('Battery', batteryLabel(battery)),
    dashboardToggleItem('Wi-Fi', connectivity.wifi, 'wifi'),
    dashboardToggleItem('Mobile Data', connectivity.mobileData, 'mobileData'),
    dashboardItem('Airplane Mode', yesNo(connectivity.airplaneMode)),
    dashboardItem('Bluetooth', yesNo(connectivity.bluetooth)),
    dashboardItem('Brightness', display.brightness == null ? 'Unknown' : `${display.brightness}/255${display.adaptiveBrightness ? ' adaptive' : ' manual'}`),
    dashboardItem('Storage', storage.map((item) => `${item.mountedOn}: ${item.used}/${item.size}`).join(' | ')),
    dashboardItem('Running User Apps', `${apps.running?.length || 0} of ${apps.installed?.length || 0}`),
  );

  if (display.brightness != null) {
    brightnessInput.value = display.brightness;
    brightnessValue.textContent = display.brightness;
  }

  renderApps(apps.installed || [], new Set(apps.running || []));
}

function renderApps(installed, running) {
  appsListEl.innerHTML = '';
  appsCount.textContent = `${installed.length} app${installed.length === 1 ? '' : 's'}`;
  if (!installed.length) {
    appsListEl.className = 'apps-list empty';
    appsListEl.textContent = 'No user-installed apps found.';
    return;
  }

  appsListEl.className = 'apps-list';
  const runningApps = installed.filter((packageName) => running.has(packageName));
  const stoppedApps = installed.filter((packageName) => !running.has(packageName));

  const renderSection = (title, items, isRunning) => {
    const section = document.createElement('section');
    section.className = 'app-section';

    const heading = document.createElement('h3');
    heading.textContent = `${title} (${items.length})`;
    section.append(heading);

    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'note';
      empty.textContent = isRunning ? 'No user-installed apps are currently running.' : 'No stopped user-installed apps.';
      section.append(empty);
      appsListEl.append(section);
      return;
    }

    for (const packageName of items) {
      const card = document.createElement('article');
      card.className = `app-card ${isRunning ? 'running' : 'stopped'}`;

      const info = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = packageName;
      const state = document.createElement('p');
      state.className = 'app-state';
      state.textContent = isRunning ? 'Running' : 'Stopped';
      info.append(name, state);

      if (isRunning) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'secondary';
        button.textContent = 'Force Stop';
        button.addEventListener('click', () => forceStopApp(packageName));
        card.append(info, button);
      } else {
        card.append(info);
      }

      section.append(card);
    }

    appsListEl.append(section);
  };

  renderSection('Running', runningApps, true);
  renderSection('Not Running', stoppedApps, false);
}

async function loadDeviceDashboard() {
  setDeviceStatus('Loading device dashboard...');
  deviceSummaryEl.className = 'device-grid empty';
  deviceSummaryEl.textContent = 'Loading device status...';
  try {
    const payload = await api('/api/device');
    renderDeviceDashboard(payload.result);
    const warning = payload.result.warnings?.length ? ` Warnings: ${payload.result.warnings.join('; ')}` : '';
    setDeviceStatus(`Device status loaded.${warning}`, Boolean(payload.result.warnings?.length));
  } catch (error) {
    setDeviceStatus(error.message, true);
    deviceSummaryEl.className = 'device-grid empty';
    deviceSummaryEl.textContent = 'Could not load device status.';
  }
}

async function runDeviceAction(body, message) {
  setDeviceStatus(message);
  try {
    await api('/api/device/action', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    await loadDeviceDashboard();
  } catch (error) {
    setDeviceStatus(error.message, true);
  }
}

async function forceStopApp(packageName) {
  const confirmed = window.confirm(`Force stop ${packageName}?\n\nThis is reversible: opening the app again starts it normally.`);
  if (!confirmed) return;
  await runDeviceAction({ action: 'forceStop', packageName }, `Force stopping ${packageName}...`);
}

async function forceStopRunningApps() {
  const confirmed = window.confirm('Force stop all currently running user-installed apps?\n\nThis is reversible: opening an app again starts it normally.');
  if (!confirmed) return;
  await runDeviceAction({ action: 'forceStopRunning' }, 'Force stopping running user apps...');
}

async function runContactSearch(q = '', refresh = false) {
  setContactStatus(refresh ? 'Refreshing contacts...' : 'Loading contacts...');
  try {
    const payload = await api(`/api/contacts?q=${encodeURIComponent(q)}&limit=500${refresh ? '&refresh=1' : ''}`);
    renderContacts(payload.results);
    setContactStatus(`Loaded ${payload.results.length} contacts.`);
  } catch (error) {
    setContactStatus(error.message, true);
  }
}

async function loadCalls() {
  setCallsStatus('Loading recent calls...');
  callsListEl.className = 'calls-list empty loading';
  callsListEl.innerHTML = '<span class="spinner" aria-hidden="true"></span><span>Loading recent calls...</span>';
  try {
    const payload = await api('/api/calls?limit=80');
    renderCalls(payload.results);
    setCallsStatus(`Loaded ${payload.results.length} recent calls.`);
  } catch (error) {
    callsListEl.className = 'calls-list empty';
    callsListEl.textContent = 'Could not load recent calls.';
    setCallsStatus(error.message, true);
  }
}

async function openCallDraft(number) {
  setCallsStatus(`Opening dialer for ${number}...`);
  try {
    await api('/api/call/dial', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ number }),
    });
    setCallsStatus('Dialer opened on the phone. Review and tap call there.');
  } catch (error) {
    setCallsStatus(error.message, true);
  }
}

async function openContact(contactId) {
  setStatus('Opening contact on phone...');
  setContactStatus('Opening contact on phone...');
  try {
    await api('/api/contact/open', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ contactId }),
    });
    setStatus('Contact opened on the phone.');
    setContactStatus('Contact opened on the phone.');
  } catch (error) {
    setStatus(error.message, true);
    setContactStatus(error.message, true);
  }
}

async function loadContactEditor(contactId) {
  setContactStatus('Loading contact details...');
  try {
    const payload = await api(`/api/contact?id=${encodeURIComponent(contactId)}`);
    editContactId.value = payload.result.id;
    editContactName.value = payload.result.name;
    editContactPhone.value = payload.result.phone;
    editContactDialog.showModal();
    setContactStatus('Edit the fields, then confirm before saving.');
  } catch (error) {
    setContactStatus(error.message, true);
  }
}

async function createContact(name, phone) {
  const confirmed = window.confirm(`Create contact${name ? ` "${name}"` : ''} with phone ${phone}?`);
  if (!confirmed) return;

  setStatus(`Creating contact for ${phone}...`);
  setContactStatus(`Creating contact for ${phone}...`);
  try {
    const payload = await api('/api/contact/create', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, phone }),
    });
    setStatus(`Created contact ${payload.result.contactId}.`);
    setContactStatus(`Created contact ${payload.result.contactId}.`);
    newContactName.value = '';
    newContactPhone.value = '';
    await runContactSearch(contactSearchInput.value.trim(), true);
  } catch (error) {
    setStatus(error.message, true);
    setContactStatus(error.message, true);
  }
}

async function saveMmsContactCard(attachment) {
  const contact = attachment.contact || {};
  const lines = [
    'Save this contact card to the phone?',
    '',
    contact.name ? `Name: ${contact.name}` : '',
    contact.organization ? `Org: ${contact.organization}` : '',
    ...(contact.phones || []).map((phone) => `Phone: ${phone}`),
    ...(contact.emails || []).map((email) => `Email: ${email}`),
  ].filter((line) => line !== '');
  if (!window.confirm(lines.join('\n'))) return;

  setStatus(`Saving contact card ${contact.name || attachment.name || attachment.id}...`);
  try {
    const payload = await api('/api/contact/create-from-mms-part', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ partId: attachment.id }),
    });
    setStatus(`Saved contact ${payload.result.saved?.name || payload.result.contactId}.`);
    setContactStatus(`Saved contact ${payload.result.saved?.name || payload.result.contactId}.`);
    if (!contactsListEl.classList.contains('empty')) await runContactSearch(contactSearchInput.value.trim(), true);
  } catch (error) {
    setStatus(error.message, true);
  }
}

async function saveContact(contactId, name, phone) {
  const confirmed = window.confirm(`Save contact changes?\n\nName: ${name}\nPhone: ${phone}`);
  if (!confirmed) return;

  setStatus('Saving contact...');
  setContactStatus('Saving contact...');
  try {
    await api('/api/contact/save', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ contactId, name, phone }),
    });
    editContactDialog.close();
    setStatus('Contact saved.');
    setContactStatus('Contact saved.');
    await runContactSearch(contactSearchInput.value.trim(), true);
  } catch (error) {
    setStatus(error.message, true);
    setContactStatus(error.message, true);
  }
}

async function loadThread(item) {
  const requestId = ++threadRequestId;
  for (const card of resultsEl.querySelectorAll('.result-card')) card.classList.remove('selected');
  const selectedCard = resultsEl.querySelector(`[data-thread-id="${CSS.escape(item.threadId)}"]`);
  if (selectedCard) selectedCard.classList.add('selected');

  updateContactActions(item);
  threadTitleEl.textContent = `Thread: ${labelFor(item)}`;
  threadEl.className = 'thread empty';
  threadEl.textContent = 'Loading thread...';
  setStatus(`Loading thread ${item.threadId}...`);
  try {
    const payload = await api(`/api/thread?id=${encodeURIComponent(item.threadId)}&limit=250`);
    if (requestId !== threadRequestId) return;
    const enriched = payload.results.find((message) => message.contactId || message.address) || item;
    updateContactActions({ ...item, ...enriched });
    renderThread(payload.results);
    const warning = payload.warnings?.length ? ` Warnings: ${payload.warnings.join('; ')}` : '';
    setStatus(`Loaded ${payload.results.length} messages from thread ${item.threadId}.${warning}`, Boolean(payload.warnings?.length));
  } catch (error) {
    if (requestId !== threadRequestId) return;
    setStatus(error.message, true);
  }
}

async function runSearch(q) {
  resultsRequestId += 1;
  setStatus(`Searching for "${q}"...`);
  setResultsLoading('Searching messages...');
  try {
    const payload = await api(`/api/search?q=${encodeURIComponent(q)}&limit=80`);
    renderResults(payload.results);
    const warning = payload.warnings.length ? ` Warnings: ${payload.warnings.join('; ')}` : '';
    setStatus(`Found ${payload.results.length} matching messages.${warning}`, Boolean(payload.warnings.length));
  } catch (error) {
    setStatus(error.message, true);
  }
}

searchForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const q = searchInput.value.trim();
  if (q) runSearch(q);
});

messagesTab.addEventListener('click', () => switchView('messages'));

callsTab.addEventListener('click', () => {
  switchView('calls');
  if (callsListEl.classList.contains('empty')) loadCalls();
});

contactsTab.addEventListener('click', () => {
  switchView('contacts');
  if (contactsListEl.classList.contains('empty')) runContactSearch(contactSearchInput.value.trim());
});

deviceTab.addEventListener('click', () => {
  switchView('device');
  if (deviceSummaryEl.classList.contains('empty')) loadDeviceDashboard();
});

refreshCallsButton.addEventListener('click', loadCalls);

recentButton.addEventListener('click', async () => {
  const requestId = ++resultsRequestId;
  setStatus('Loading recent conversations...');
  setResultsLoading('Loading conversations...');
  try {
    try {
      await loadConversationsStream(requestId);
    } catch (streamError) {
      if (requestId !== resultsRequestId) return;
      setStatus(`Streaming failed, loading conversations normally: ${streamError.message}`, true);
      setResultsLoading('Loading conversations normally...');
      const payload = await api('/api/conversations?limit=120');
      if (requestId !== resultsRequestId) return;
      renderResults(payload.results);
      setStatus(`Loaded ${payload.results.length} recent conversations. Loading MMS previews...`);
      loadConversationPreviews(payload.results, requestId);
    }
  } catch (streamError) {
    if (requestId === resultsRequestId) setStatus(streamError.message, true);
  }
});

recoverableMmsButton.addEventListener('click', async () => {
  resultsRequestId += 1;
  setStatus('Scanning recent MMS attachments...');
  setResultsLoading('Scanning recoverable MMS attachments...');
  try {
    const payload = await api('/api/mms/recoverable?limit=80');
    renderResults(payload.results);
    setStatus(`Found ${payload.results.length} recoverable MMS attachment${payload.results.length === 1 ? '' : 's'}.`);
  } catch (error) {
    setStatus(error.message, true);
  }
});

statusButton.addEventListener('click', async () => {
  setStatus('Checking ADB device status...');
  try {
    const payload = await api('/api/status');
    setStatus(payload.devices.replace(/\s+/g, ' ').trim());
  } catch (error) {
    setStatus(error.message, true);
  }
});

refreshDeviceButton.addEventListener('click', loadDeviceDashboard);

brightnessInput.addEventListener('input', () => {
  brightnessValue.textContent = brightnessInput.value;
});

brightnessForm.addEventListener('submit', (event) => {
  event.preventDefault();
  runDeviceAction({ action: 'brightness', brightness: Number(brightnessInput.value) }, `Setting brightness to ${brightnessInput.value}...`);
});

forceStopRunningButton.addEventListener('click', forceStopRunningApps);

openContactButton.addEventListener('click', () => {
  if (selectedMessage?.contactId) openContact(selectedMessage.contactId);
});

createContactButton.addEventListener('click', () => {
  if (!selectedMessage?.address) return;
  switchView('contacts');
  newContactName.value = '';
  newContactPhone.value = selectedMessage.address;
  newContactName.focus();
});

replyButton.addEventListener('click', () => {
  composeTo.value = selectedRecipients.join(';');
  composeBody.value = '';
  composeDialog.showModal();
});

contactSearchForm.addEventListener('submit', (event) => {
  event.preventDefault();
  runContactSearch(contactSearchInput.value.trim());
});

refreshContactsButton.addEventListener('click', () => runContactSearch(contactSearchInput.value.trim(), true));

createContactForm.addEventListener('submit', (event) => {
  event.preventDefault();
  createContact(newContactName.value.trim(), newContactPhone.value.trim());
});

exportContactsJsonButton.addEventListener('click', () => downloadContacts('json'));

exportContactsVcfButton.addEventListener('click', () => downloadContacts('vcf'));

exportContactsCsvButton.addEventListener('click', () => downloadContacts('csv'));

analyzeContactsButton.addEventListener('click', analyzeContacts);

cancelEditContact.addEventListener('click', () => editContactDialog.close());

editContactForm.addEventListener('submit', (event) => {
  event.preventDefault();
  saveContact(editContactId.value, editContactName.value.trim(), editContactPhone.value.trim());
});

cancelCompose.addEventListener('click', () => composeDialog.close());

composeForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  setStatus(`Opening SMS draft to ${composeTo.value}...`);
  try {
    await api('/api/compose', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ to: composeTo.value, body: composeBody.value }),
    });
    composeDialog.close();
    setStatus('SMS draft opened on the phone. Review and tap Send there.');
  } catch (error) {
    setStatus(error.message, true);
  }
});

inlineComposeForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!selectedRecipients.length) return;

  setStatus('Opening draft on phone...');
  try {
    await api('/api/compose', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        to: selectedRecipients,
        body: inlineComposeBody.value,
      }),
    });
    setStatus('SMS draft opened on the phone. Review and tap Send there.');
  } catch (error) {
    setStatus(error.message, true);
  }
});
