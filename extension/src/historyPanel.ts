import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import type { HistoryStore } from './history';

function buildHtml(webview: vscode.Webview): string {
  const nonce = crypto.randomBytes(16).toString('base64');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>opencode History</title>
<style>
  body {
    margin: 0;
    padding: 0;
    color: var(--vscode-foreground);
    background: var(--vscode-editor-background);
    font-family: var(--vscode-font-family);
    font-size: var(--vscode-font-size);
  }
  .toolbar {
    position: sticky;
    top: 0;
    z-index: 1;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 8px 12px;
    background: var(--vscode-editor-background);
    border-bottom: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.35));
  }
  .summary { margin-right: auto; opacity: 0.85; }
  .status { opacity: 0.85; }
  .conn { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
  .conn .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--vscode-disabledForeground, #888888);
  }
  .conn.connected .dot { background: var(--vscode-testing-iconPassed, #3fb950); }
  .conn.disconnected .dot { background: var(--vscode-testing-iconFailed, #f14c4c); }
  button {
    color: var(--vscode-button-secondaryForeground);
    background: var(--vscode-button-secondaryBackground);
    border: 1px solid transparent;
    border-radius: 2px;
    padding: 3px 10px;
    cursor: pointer;
    font-family: inherit;
    font-size: inherit;
  }
  button:hover:not(:disabled) { background: var(--vscode-button-secondaryHoverBackground); }
  button:disabled { opacity: 0.5; cursor: default; }
  button.primary { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
  button.primary:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); }
  .list { list-style: none; margin: 0; padding: 4px 0; user-select: none; }
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 12px;
    cursor: pointer;
  }
  .row:hover { background: var(--vscode-list-hoverBackground); }
  .row.selected { background: var(--vscode-list-inactiveSelectionBackground, var(--vscode-list-hoverBackground)); }
  .row.dragging { opacity: 0.45; }
  .row.drag-over-before { box-shadow: inset 0 2px 0 var(--vscode-focusBorder); }
  .row.drag-over-after { box-shadow: inset 0 -2px 0 var(--vscode-focusBorder); }
  .row input[type="checkbox"] { margin: 0; cursor: pointer; }
  .ref {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--vscode-editor-font-family, monospace);
  }
  .time { opacity: 0.7; font-size: 0.9em; white-space: nowrap; }
  .empty { padding: 24px 12px; opacity: 0.7; }
</style>
</head>
<body>
<div class="toolbar">
  <span class="conn" id="connection"><span class="dot"></span><span id="connectionText">opencode: checking…</span></span>
  <span class="summary" id="summary"></span>
  <span class="status" id="status"></span>
  <button id="reverse">Reverse Order</button>
  <button id="selectAll">Select All</button>
  <button id="clearSelection">Clear Selection</button>
  <button id="copySelected" class="primary">Copy Selected</button>
  <button id="deleteSelected">Delete Selected</button>
  <button id="clearAll">Clear All</button>
</div>
<ul class="list" id="list"></ul>
<div class="empty" id="empty" hidden>No Ctrl+Alt+K history in this session.</div>
<script nonce="${nonce}">
(function () {
  const vscode = acquireVsCodeApi();
  const list = document.getElementById('list');
  const empty = document.getElementById('empty');
  const summary = document.getElementById('summary');
  const connection = document.getElementById('connection');
  const connectionText = document.getElementById('connectionText');
  const status = document.getElementById('status');
  const btnReverse = document.getElementById('reverse');
  const btnSelectAll = document.getElementById('selectAll');
  const btnClearSelection = document.getElementById('clearSelection');
  const btnCopy = document.getElementById('copySelected');
  const btnDelete = document.getElementById('deleteSelected');
  const btnClearAll = document.getElementById('clearAll');

  let items = [];
  let selected = new Set();
  let anchor = null;
  let statusTimer = null;
  let dragId = null;
  let dropHint = null;
  let pointerOnCheckbox = false;
  let suppressClick = false;

  function findIndex(id) {
    for (let i = 0; i < items.length; i++) {
      if (items[i].id === id) return i;
    }
    return -1;
  }

  function setSelected(id, value) {
    if (value) selected.add(id);
    else selected.delete(id);
  }

  function rangeSelect(id) {
    const targetIndex = findIndex(id);
    if (targetIndex < 0) return;
    if (anchor === null || findIndex(anchor) < 0) {
      anchor = id;
      setSelected(id, true);
      render();
      return;
    }
    const anchorIndex = findIndex(anchor);
    const lo = Math.min(anchorIndex, targetIndex);
    const hi = Math.max(anchorIndex, targetIndex);
    for (let i = lo; i <= hi; i++) selected.add(items[i].id);
    render();
  }

  function selectAll() {
    selected = new Set(items.map(function (item) { return item.id; }));
    render();
  }

  function clearSelection() {
    selected.clear();
    anchor = null;
    render();
  }

  function updateConnection(status) {
    const connected = !!(status && status.connected);
    const count = status && typeof status.count === 'number' ? status.count : 0;
    connection.classList.toggle('connected', connected);
    connection.classList.toggle('disconnected', !connected);
    connectionText.textContent = connected
      ? 'opencode: Connected (' + count + ')'
      : 'opencode: Disconnected';
    connection.title = connected
      ? 'opencode TUI connected (' + count + ' instance(s))'
      : 'opencode TUI not connected';
  }

  function showStatus(text) {
    status.textContent = text;
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(function () {
      status.textContent = '';
      statusTimer = null;
    }, 2000);
  }

  function render() {
    list.textContent = '';
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const li = document.createElement('li');
      li.className = 'row' + (selected.has(item.id) ? ' selected' : '');
      li.dataset.id = item.id;
      li.draggable = true;

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = selected.has(item.id);
      checkbox.tabIndex = -1;

      const ref = document.createElement('span');
      ref.className = 'ref';
      ref.textContent = item.reference;
      ref.title = item.reference;

      const time = document.createElement('span');
      time.className = 'time';
      time.textContent = new Date(item.createdAt).toLocaleTimeString();

      li.appendChild(checkbox);
      li.appendChild(ref);
      li.appendChild(time);
      list.appendChild(li);
    }

    empty.hidden = items.length > 0;
    summary.textContent = items.length + ' items, ' + selected.size + ' selected';
    btnCopy.disabled = selected.size === 0;
    btnDelete.disabled = selected.size === 0;
    btnSelectAll.disabled = items.length === 0 || selected.size === items.length;
    btnClearSelection.disabled = selected.size === 0;
    btnClearAll.disabled = items.length === 0;
    btnReverse.disabled = items.length < 2;
  }

  function clearDropHint() {
    if (!dropHint) return;
    const row = list.querySelector('.row[data-id="' + dropHint.id + '"]');
    if (row) row.classList.remove('drag-over-before', 'drag-over-after');
    dropHint = null;
  }

  function setDropHint(row, position) {
    if (dropHint && dropHint.id === row.dataset.id && dropHint.position === position) return;
    clearDropHint();
    row.classList.add(position === 'before' ? 'drag-over-before' : 'drag-over-after');
    dropHint = { id: row.dataset.id, position: position };
  }

  list.addEventListener('pointerdown', function (ev) {
    pointerOnCheckbox = ev.target instanceof HTMLInputElement && ev.target.type === 'checkbox';
  });

  list.addEventListener('dragstart', function (ev) {
    const row = ev.target instanceof Element ? ev.target.closest('.row') : null;
    if (!row || !row.dataset.id) return;
    if (pointerOnCheckbox) {
      ev.preventDefault();
      return;
    }
    dragId = row.dataset.id;
    if (ev.dataTransfer) {
      ev.dataTransfer.effectAllowed = 'move';
      try { ev.dataTransfer.setData('text/plain', dragId); } catch (e) { /* ignore */ }
    }
    row.classList.add('dragging');
  });

  list.addEventListener('dragover', function (ev) {
    if (dragId === null) return;
    const row = ev.target instanceof Element ? ev.target.closest('.row') : null;
    if (!row || !row.dataset.id || row.dataset.id === dragId) {
      clearDropHint();
      return;
    }
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
    const rect = row.getBoundingClientRect();
    const position = ev.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
    setDropHint(row, position);
  });

  list.addEventListener('drop', function (ev) {
    if (dragId === null) return;
    ev.preventDefault();
    const hint = dropHint;
    const id = dragId;
    clearDropHint();
    if (hint && hint.id !== id) {
      vscode.postMessage({ type: 'moveItem', id: id, targetId: hint.id, position: hint.position });
    }
  });

  list.addEventListener('dragend', function () {
    const dragging = list.querySelector('.row.dragging');
    if (dragging) dragging.classList.remove('dragging');
    clearDropHint();
    dragId = null;
    pointerOnCheckbox = false;
    suppressClick = true;
    setTimeout(function () { suppressClick = false; }, 0);
  });

  list.addEventListener('click', function (ev) {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    const row = ev.target instanceof Element ? ev.target.closest('.row') : null;
    if (!row || !row.dataset.id) return;
    const id = row.dataset.id;
    if (ev.shiftKey) {
      ev.preventDefault();
      rangeSelect(id);
      return;
    }
    const isCheckbox = ev.target instanceof HTMLInputElement && ev.target.type === 'checkbox';
    if (isCheckbox) {
      setSelected(id, ev.target.checked);
    } else {
      setSelected(id, !selected.has(id));
    }
    anchor = id;
    render();
  });

  btnReverse.addEventListener('click', function () {
    vscode.postMessage({ type: 'reverse' });
  });
  btnSelectAll.addEventListener('click', selectAll);
  btnClearSelection.addEventListener('click', clearSelection);
  btnCopy.addEventListener('click', function () {
    if (selected.size === 0) return;
    vscode.postMessage({ type: 'copySelected', ids: Array.from(selected) });
  });
  btnDelete.addEventListener('click', function () {
    if (selected.size === 0) return;
    vscode.postMessage({ type: 'deleteSelected', ids: Array.from(selected) });
  });
  btnClearAll.addEventListener('click', function () {
    if (items.length === 0) return;
    vscode.postMessage({ type: 'clearAll' });
  });

  document.addEventListener('keydown', function (ev) {
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'a') {
      ev.preventDefault();
      selectAll();
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      clearSelection();
    }
  });

  window.addEventListener('message', function (ev) {
    const msg = ev.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'update') {
      items = Array.isArray(msg.items) ? msg.items : [];
      const ids = new Set(items.map(function (item) { return item.id; }));
      for (const id of Array.from(selected)) {
        if (!ids.has(id)) selected.delete(id);
      }
      if (anchor !== null && !ids.has(anchor)) anchor = null;
      render();
    } else if (msg.type === 'connection') {
      updateConnection(msg.status);
    } else if (msg.type === 'status' && typeof msg.text === 'string') {
      showStatus(msg.text);
    }
  });

  render();
  vscode.postMessage({ type: 'ready' });
})();
</script>
</body>
</html>`;
}

function pushUpdate(view: vscode.WebviewView, store: HistoryStore): void {
  void view.webview.postMessage({ type: 'update', items: store.getItems() });
}

export interface ConnectionStatus {
  connected: boolean;
  count: number;
}

const CONNECTION_POLL_MS = 3000;

export class HistoryViewProvider implements vscode.WebviewViewProvider {
  constructor(
    private readonly store: HistoryStore,
    private readonly getConnectionStatus: () => Promise<ConnectionStatus>
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    view.webview.options = { enableScripts: true };
    view.webview.html = buildHtml(view.webview);

    let disposed = false;
    const pushConnection = (): void => {
      void this.getConnectionStatus().then(
        (status) => {
          if (!disposed) void view.webview.postMessage({ type: 'connection', status });
        },
        () => {
          if (!disposed) {
            void view.webview.postMessage({ type: 'connection', status: { connected: false, count: 0 } });
          }
        }
      );
    };
    const pollTimer = setInterval(pushConnection, CONNECTION_POLL_MS);

    const subscriptions: vscode.Disposable[] = [];
    subscriptions.push({ dispose: () => { disposed = true; clearInterval(pollTimer); } });
    subscriptions.push(this.store.onDidChange(() => pushUpdate(view, this.store)));
    subscriptions.push(view.webview.onDidReceiveMessage((message: unknown) => {
      if (typeof message !== 'object' || message === null) return;
      const msg = message as Record<string, unknown>;
      if (msg.type === 'ready') {
        pushUpdate(view, this.store);
        pushConnection();
        return;
      }
      if (msg.type === 'copySelected' && Array.isArray(msg.ids)) {
        const ids = new Set(msg.ids.filter((id): id is string => typeof id === 'string'));
        const text = this.store.getItems().filter((item) => ids.has(item.id)).map((item) => item.text).join('');
        if (text.length === 0) return;
        void vscode.env.clipboard.writeText(text).then(() => {
          void view.webview.postMessage({ type: 'status', text: `Copied ${ids.size} item(s)` });
        });
        return;
      }
      if (msg.type === 'deleteSelected' && Array.isArray(msg.ids)) {
        const ids = msg.ids.filter((id): id is string => typeof id === 'string');
        this.store.delete(ids);
        return;
      }
      if (msg.type === 'clearAll') {
        this.store.clear();
        return;
      }
      if (msg.type === 'reverse') {
        this.store.reverse();
        return;
      }
      if (
        msg.type === 'moveItem'
        && typeof msg.id === 'string'
        && typeof msg.targetId === 'string'
        && (msg.position === 'before' || msg.position === 'after')
      ) {
        this.store.move(msg.id, msg.targetId, msg.position);
      }
    }));

    pushConnection();
    view.onDidDispose(() => {
      for (const subscription of subscriptions) subscription.dispose();
    });
  }
}
