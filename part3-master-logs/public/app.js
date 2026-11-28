(function () {
  'use strict';

  const API_KEY = sessionStorage.getItem('master_logs_api_key');
  if (!API_KEY) {
    window.location.href = '/login.html';
    return;
  }

  const istFormatter = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });

  function formatIST(isoStr) {
    if (!isoStr) return '—';
    try {
      return istFormatter.format(new Date(isoStr)) + ' IST';
    } catch {
      return isoStr;
    }
  }

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function apiFetch(path) {
    const res = await fetch(path, {
      headers: { 'X-API-Key': API_KEY },
    });
    if (res.status === 401) {
      sessionStorage.removeItem('master_logs_api_key');
      window.location.href = '/login.html';
      throw new Error('Unauthorized');
    }
    if (!res.ok) {
      throw new Error(`Request failed (${res.status})`);
    }
    return res.json();
  }

  let nextCursor = null;
  const tbody = document.getElementById('activityTableBody');
  const loadMoreBtn = document.getElementById('loadMoreBtn');
  const drawer = document.getElementById('detailDrawer');
  const drawerBody = document.getElementById('drawerBody');

  function getFilterParams() {
    const params = new URLSearchParams();
    const store = document.getElementById('filterStore').value;
    const from = document.getElementById('filterFrom').value;
    const to = document.getElementById('filterTo').value;
    const category = document.getElementById('filterCategory').value;
    const action = document.getElementById('filterAction').value;
    const actorType = document.getElementById('filterActorType').value;
    const q = document.getElementById('filterSearch').value.trim();

    if (store) params.set('store', store);
    if (from) params.set('from', new Date(from).toISOString());
    if (to) params.set('to', new Date(to + 'T23:59:59').toISOString());
    if (category) params.set('category', category);
    if (action) params.set('action', action);
    if (actorType) params.set('actor_type', actorType);
    if (q) params.set('q', q);

    return params;
  }

  async function loadStores() {
    try {
      const data = await apiFetch('/api/stores');
      const select = document.getElementById('filterStore');
      for (const s of data.stores || []) {
        const opt = document.createElement('option');
        opt.value = s.shop_domain;
        opt.textContent = s.shop_domain;
        select.appendChild(opt);
      }
    } catch (err) {
      console.error('Failed to load stores:', err);
    }
  }

  async function loadSummary() {
    try {
      const data = await apiFetch('/api/activities/summary');
      document.getElementById('tileTotal').textContent = data.total ?? 0;
      document.getElementById('tileProduct').textContent = data.byCategory?.product ?? 0;
      document.getElementById('tileCollection').textContent = data.byCategory?.collection ?? 0;
      document.getElementById('tileDiscount').textContent = data.byCategory?.discount ?? 0;
      document.getElementById('tileTheme').textContent = data.byCategory?.theme ?? 0;
    } catch (err) {
      console.error('Failed to load summary:', err);
    }
  }

  function renderActorBadge(act) {
    if (act.actor_type === 'deployment_system') {
      return `<span class="badge badge-deploy">${escapeHtml(act.actor_display)}</span>`;
    }
    if (act.actor_type === 'unknown') {
      return `<span class="badge badge-unknown">Unknown</span>`;
    }
    if (act.actor_type === 'app') {
      return `<span class="badge badge-app">${escapeHtml(act.actor_display)}</span>`;
    }
    return `<span class="badge badge-staff">${escapeHtml(act.actor_display)}</span>`;
  }

  function renderSourceBadge(act) {
    if (act.source === 'deployment_pipeline') {
      return `<span class="badge badge-ci">deployment_pipeline</span> <span class="badge badge-simulated">simulated</span>`;
    }
    if (act.source === 'simulated') {
      return `<span class="badge badge-simulated">simulated</span>`;
    }
    return `<span class="badge badge-webhook">${escapeHtml(act.source)}</span>`;
  }

  function renderRow(act) {
    const tr = document.createElement('tr');
    tr.className = 'activity-row';
    if (act.actor_type === 'deployment_system') {
      tr.classList.add('row-deployment');
    }
    tr.innerHTML = `
      <td>${escapeHtml(formatIST(act.event_timestamp_utc || act.created_at))}</td>
      <td>${escapeHtml(act.shop_domain)}</td>
      <td><span class="badge badge-cat">${escapeHtml(act.category)}</span></td>
      <td>${escapeHtml(act.action)}${act.is_out_of_order ? ' <span class="badge badge-warn" title="Out of order">OOO</span>' : ''}</td>
      <td>
        <strong>${escapeHtml(act.resource_name || act.resource_id)}</strong>
        <div class="sub-id">${escapeHtml(act.resource_type)} #${escapeHtml(act.resource_id)}</div>
      </td>
      <td>${renderActorBadge(act)}</td>
      <td>${renderSourceBadge(act)}</td>
    `;
    tr.addEventListener('click', () => openDetail(act.id));
    return tr;
  }

  async function loadActivities(append = false) {
    const params = getFilterParams();
    if (append && nextCursor) {
      params.set('cursor', nextCursor);
    } else {
      nextCursor = null;
      tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">Loading...</td></tr>';
    }

    try {
      const data = await apiFetch('/api/activities?' + params.toString());
      if (!append) tbody.innerHTML = '';

      if (!data.activities || data.activities.length === 0) {
        if (!append) {
          tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">No activities found.</td></tr>';
        }
        loadMoreBtn.hidden = true;
        return;
      }

      for (const act of data.activities) {
        tbody.appendChild(renderRow(act));
      }

      nextCursor = data.nextCursor;
      loadMoreBtn.hidden = !data.hasMore;
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-cell">Error: ${escapeHtml(err.message)}</td></tr>`;
    }
  }

  async function openDetail(id) {
    drawer.hidden = false;
    drawerBody.innerHTML = '<p>Loading details...</p>';

    try {
      const { activity } = await apiFetch(`/api/activities/${encodeURIComponent(id)}`);
      const fields = activity.changed_fields || [];
      const prev = activity.previous_values || {};
      const next = activity.updated_values || {};

      let diffRows = '';
      if (fields.length === 0) {
        diffRows = '<tr><td colspan="3">No field-level diff (initial snapshot or no prior state)</td></tr>';
      } else {
        diffRows = fields
          .map(
            (f) => `
          <tr>
            <td><code>${escapeHtml(f)}</code></td>
            <td><pre>${escapeHtml(JSON.stringify(prev[f] ?? null, null, 2))}</pre></td>
            <td><pre>${escapeHtml(JSON.stringify(next[f] ?? null, null, 2))}</pre></td>
          </tr>
        `
          )
          .join('');
      }

      drawerBody.innerHTML = `
        <dl class="meta-list">
          <dt>Event Time (IST)</dt><dd>${escapeHtml(formatIST(activity.event_timestamp_utc))}</dd>
          <dt>Received Time (IST)</dt><dd>${escapeHtml(formatIST(activity.received_at_utc))}</dd>
          <dt>Store</dt><dd>${escapeHtml(activity.shop_domain)}</dd>
          <dt>Resource</dt><dd>${escapeHtml(activity.resource_type)} / ${escapeHtml(activity.resource_name || activity.resource_id)}</dd>
          <dt>Actor</dt><dd>${escapeHtml(activity.actor_display)} (${escapeHtml(activity.actor_type)}, confidence: ${escapeHtml(activity.attribution_confidence)})</dd>
          <dt>Source</dt><dd>${escapeHtml(activity.source)}</dd>
          <dt>Out of Order</dt><dd>${activity.is_out_of_order ? 'Yes' : 'No'}</dd>
        </dl>

        <h3>Changed Fields</h3>
        <table class="diff-table">
          <thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead>
          <tbody>${diffRows}</tbody>
        </table>

        <h3>Raw Payload (Redacted)</h3>
        <pre class="raw-payload">${escapeHtml(JSON.stringify(activity.delivery_raw_payload || activity.updated_values || {}, null, 2))}</pre>
      `;
    } catch (err) {
      drawerBody.innerHTML = `<p class="error-text">${escapeHtml(err.message)}</p>`;
    }
  }

  // Event listeners
  document.getElementById('applyFiltersBtn').addEventListener('click', () => loadActivities(false));
  document.getElementById('resetFiltersBtn').addEventListener('click', () => {
    document.getElementById('filterStore').value = '';
    document.getElementById('filterFrom').value = '';
    document.getElementById('filterTo').value = '';
    document.getElementById('filterCategory').value = '';
    document.getElementById('filterAction').value = '';
    document.getElementById('filterActorType').value = '';
    document.getElementById('filterSearch').value = '';
    loadActivities(false);
  });

  loadMoreBtn.addEventListener('click', () => loadActivities(true));
  document.getElementById('closeDrawerBtn').addEventListener('click', () => {
    drawer.hidden = true;
  });

  document.getElementById('exportCsvBtn').addEventListener('click', async () => {
    const params = getFilterParams();
    const res = await fetch('/api/activities/export?' + params.toString(), {
      headers: { 'X-API-Key': API_KEY },
    });
    if (!res.ok) return alert('CSV export failed');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `master-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  });

  document.getElementById('logoutBtn').addEventListener('click', () => {
    sessionStorage.removeItem('master_logs_api_key');
    window.location.href = '/login.html';
  });

  // Initial load
  loadStores();
  loadSummary();
  loadActivities(false);
})();
