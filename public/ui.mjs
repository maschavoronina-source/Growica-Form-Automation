import {targetError} from './rules.mjs';

const form = document.querySelector('#batch-form');
const fields = form.elements;
const errorBox = document.querySelector('#form-error');
const history = document.querySelector('#history');
const historyList = document.querySelector('#history-list');
const results = document.querySelector('#results');
const stats = document.querySelector('#stats');
const rows = results.querySelector('tbody');
const filename = document.querySelector('#filename');
const removeAttachment = document.querySelector('#remove-attachment');
const startButton = form.querySelector('[type=submit]');
const statuses = ['Pending', 'Processing', 'Sent', 'Failed', 'Verification required', 'Unknown', 'Invalid'];
let currentId;
let refreshTimer;
let generation = 0;
let submissionAvailable = false;

function browserIP(value) {
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(value)) {
    return value.split('.').every(part => /^(?:0|[1-9]\d*)$/.test(part) && Number(part) <= 255);
  }
  if (!/^[0-9a-f:.]+$/i.test(value) || !value.includes(':')) return false;
  try { return new URL('http://[' + value + ']').hostname.startsWith('['); } catch { return false; }
}

function browserDomain(value) {
  try {
    const url = new URL('http://' + value);
    return browserIP(url.hostname) ? '' : url.hostname;
  } catch { return ''; }
}

function lines() {
  return fields.targets.value.split(/\r\n?|\n/).map(line => line.trim()).filter(Boolean);
}

function updateTargets() {
  const targets = lines();
  const errors = targets.map(value => targetError(fields.type.value, value, browserIP, browserDomain)).filter(Boolean);
  document.querySelector('#target-count').textContent = targets.length + (targets.length === 1 ? ' target' : ' targets');
  const hint = document.querySelector('#target-check');
  hint.hidden = !errors.length;
  hint.textContent = errors.length ? 'Invalid targets: ' + errors.length + '. ' + [...new Set(errors)].join(' ') : '';
  fields.targets.setCustomValidity(targets.length > 500 ? 'Enter up to 500 targets.' : fields.targets.value && !targets.length ? 'Enter at least one target.' : '');
}

async function api(path, options) {
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

function showError(message) {
  errorBox.hidden = !message;
  errorBox.textContent = message;
}

async function loadHistory() {
  const batches = await api('/api/batches');
  history.hidden = !batches.length;
  historyList.replaceChildren(...batches.map(batch => {
    const stamp = new Date(batch.created_at).toLocaleString();
    const source = batch.source === 'archived' ? ' · Archived' : '';
    return new Option('Batch ' + batch.id + ' · ' + batch.type + ' · ' + batch.total + source + ' · ' + stamp, batch.id);
  }));
  if (currentId != null) historyList.value = currentId;
  return batches;
}

function render(batch) {
  currentId = batch.id;
  results.hidden = false;
  const archived = batch.source === 'archived';
  document.querySelector('#results-heading').textContent = archived ? 'Archived results (no external submission)' : 'Batch results';
  const counts = Object.fromEntries(statuses.map(status => [status, 0]));
  rows.replaceChildren(...batch.jobs.map(job => {
    counts[job.status]++;
    const row = document.createElement('tr');
    for (const value of [job.target, job.status, job.code ?? job.error ?? '—']) {
      row.insertCell().textContent = value;
    }
    const retryCell = row.insertCell();
    if (submissionAvailable && !archived && job.status === 'Failed') {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Retry';
      button.setAttribute('aria-label', 'Retry ' + job.target);
      button.addEventListener('click', async () => {
        const version = generation;
        button.disabled = true;
        showError('');
        try {
          const updated = await api('/api/jobs/' + job.id + '/retry', {method: 'POST'});
          if (version === generation) selectBatch(updated.id, updated);
        } catch (error) {
          button.disabled = false;
          if (version === generation) showError(error.message);
        }
      });
      retryCell.append(button);
    }
    return row;
  }));
  stats.textContent = ['Total ' + batch.jobs.length, ...statuses.filter(s => counts[s]).map(s => s + ' ' + counts[s])].join(' · ');
  return submissionAvailable && !archived && (counts.Pending || counts.Processing);
}

function selectBatch(id, initial) {
  clearTimeout(refreshTimer);
  currentId = id;
  const version = ++generation;
  async function refresh(batch) {
    try {
      const next = batch ?? await api('/api/batches/' + id);
      if (version !== generation) return;
      if (render(next)) refreshTimer = setTimeout(refresh, 250);
    } catch (error) {
      if (version === generation) showError(error.message);
    }
  }
  return refresh(initial);
}

async function attachment() {
  const file = fields.attachment.files[0];
  if (!file) return null;
  if (!/\.(jpe?g|png|pdf)$/i.test(file.name)) throw new Error('Unsupported attachment extension. Choose JPG, JPEG, PNG or PDF.');
  if (file.size > 2_000_000) throw new Error('Attachment exceeds the 2,000,000-byte limit.');
  if (file.size === 0) throw new Error('The attachment is empty.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const signature = /\.png$/i.test(file.name) ? [137,80,78,71,13,10,26,10] :
    /\.pdf$/i.test(file.name) ? [37,80,68,70,45] : [255,216,255];
  if (!signature.every((byte, index) => bytes[index] === byte)) throw new Error('Attachment file signature is invalid.');
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return {name: file.name, data: btoa(binary)};
}

fields.targets.addEventListener('input', updateTargets);
fields.type.addEventListener('change', updateTargets);
function updateAttachment() {
  const selectedFile = fields.attachment.files[0];
  filename.textContent = selectedFile?.name ?? 'No file chosen';
  removeAttachment.hidden = !selectedFile;
}

fields.attachment.addEventListener('change', updateAttachment);
removeAttachment.addEventListener('click', () => {
  fields.attachment.value = '';
  updateAttachment();
  showError('');
  fields.attachment.focus();
});
fields.reason.addEventListener('input', () => {
  fields.reason.setCustomValidity(fields.reason.value && !fields.reason.value.trim() ? 'Enter a reason.' : '');
});
historyList.addEventListener('change', () => selectBatch(Number(historyList.value)));
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (startButton.disabled) return;
  startButton.disabled = true;
  showError('');
  try {
    const batch = await api('/api/batches', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        type: fields.type.value, targets: fields.targets.value, threat: fields.threat.value,
        reason: fields.reason.value, terms: fields.terms.checked, attachment: await attachment()
      })
    });
    await selectBatch(batch.id, batch);
    await loadHistory();
  } catch (error) {
    showError(error.message);
  } finally {
    startButton.disabled = false;
  }
});

api('/api/status').then(status => {
  submissionAvailable = status.submissionAvailable;
  startButton.disabled = !submissionAvailable;
  return loadHistory();
}).then(batches => {
  if (currentId == null && batches.length) selectBatch(batches[0].id);
}).catch(error => showError(error.message));
