import { encryptConnections, decryptConnections } from './crypto.js';

const STORAGE_KEY = 'bridge_config';

export const CONN_COLORS = [
  '#58a6ff', // blue
  '#3fb950', // green
  '#bc8cff', // purple
  '#e8834d', // orange
  '#e3b341', // yellow
  '#39d0a0', // teal
  '#f85149', // red
  '#f778ba', // pink
];

// Nombre legible de cada color (para el tooltip al hacer hover).
export const CONN_COLOR_NAMES = {
  '#58a6ff': 'blue',
  '#3fb950': 'green',
  '#bc8cff': 'purple',
  '#e8834d': 'orange',
  '#e3b341': 'yellow',
  '#39d0a0': 'teal',
  '#f85149': 'red',
  '#f778ba': 'pink',
};

export const colorName = (hex) => CONN_COLOR_NAMES[hex] || hex;

// Ícono accesible (para daltónicos): una forma distinta por color de la paleta.
// SVG inline (no Unicode) para evitar glifos "tofu" que no rendericen.
const COLOR_ICONS = [
  '<circle cx="12" cy="12" r="8"/>',                                   // 1 blue   — círculo
  '<rect x="5" y="5" width="14" height="14" rx="2"/>',                 // 2 green  — cuadrado
  '<polygon points="12,4 20,19 4,19"/>',                              // 3 purple — triángulo
  '<polygon points="12,3 21,12 12,21 3,12"/>',                       // 4 orange — rombo
  '<polygon points="12,2 14.3,8.8 21.5,8.9 15.8,13.2 17.9,20.1 12,16 6.1,20.1 8.2,13.2 2.5,8.9 9.7,8.8"/>', // 5 yellow — estrella
  '<path d="M12 3C12 3 5 11 5 15a7 7 0 0 0 14 0C19 11 12 3 12 3Z"/>', // 6 teal   — gota
  '<path d="M12 20.5C4 14 5.5 5.5 12 8.2 18.5 5.5 20 14 12 20.5Z"/>', // 7 red    — corazón
  '<polygon points="12,3 20,7.5 20,16.5 12,21 4,16.5 4,7.5"/>',       // 8 pink   — hexágono
];
export const colorIconSvg = (hex) => {
  const i = CONN_COLORS.indexOf(hex);
  const shape = i >= 0 ? COLOR_ICONS[i] : '<circle cx="12" cy="12" r="7"/>';
  return `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${shape}</svg>`;
};

// Color de texto (negro o blanco) con buen contraste sobre el color de fondo dado.
export const colorTextColor = (hex) => {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex || '');
  if (!m) return '#fff';
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.6 ? '#000' : '#fff';
};

export class Settings {
  constructor({ modalEl, bodyEl, onApply, onTestSsh, onTestDb }) {
    this._modal = modalEl;
    this._body = bodyEl;
    this._onApply  = onApply;
    this._onTestSsh = onTestSsh;
    this._onTestDb  = onTestDb;
    this._config = { connections: [] };
    this._editIdx = null; // null=list, 'export', 'import', -1=new, >=0=editing
    this._draft = null;
    this._importFileContent = null;
    this._importFileName    = '';

    modalEl.addEventListener('click', (e) => { if (e.target === modalEl) this.close(); });
  }

  get config() { return { connections: this._config.connections }; }

  /** Token de auth del bridge (lo pega el usuario una vez). */
  get token() { return this._config.token || ''; }

  async load() {
    const r = await chrome.storage.local.get(STORAGE_KEY);
    if (r[STORAGE_KEY]) this._config = r[STORAGE_KEY];
  }

  open() {
    this._editIdx = null;
    this._render();
    this._modal.classList.remove('hidden');
  }

  close() {
    this._modal.classList.add('hidden');
  }

  async _save() {
    await chrome.storage.local.set({ [STORAGE_KEY]: this._config });
    this.close();
    await this._onApply({ connections: this._config.connections });
  }

  _render() {
    this._body.innerHTML = '';
    if      (this._editIdx === null)     this._renderList();
    else if (this._editIdx === 'export') this._renderExport();
    else if (this._editIdx === 'import') this._renderImport();
    else                                 this._renderForm();
  }

  _renderList() {
    const { connections } = this._config;

    // ── Connections section ──
    const section = el('div', 'settings-section');

    const header = el('div', 'settings-section-header');
    header.append(text('span', 'Connections', 'settings-section-title'));
    const addBtn = btn('+ Add', 'btn-sm', () => {
      this._editIdx = -1;
      this._draft = { name: '', type: 'mysql', host: 'localhost', port: 3306, database: '', user: '', password: '', readOnly: false, color: CONN_COLORS[0] };
      this._render();
    });
    header.appendChild(addBtn);
    section.appendChild(header);

    if (connections.length === 0) {
      const empty = el('div', 'settings-empty');
      empty.textContent = 'No connections yet. Click "+ Add" to configure one.';
      section.appendChild(empty);
    } else {
      for (let i = 0; i < connections.length; i++) {
        const c = connections[i];
        const row = el('div', 'settings-conn-row');

        const info = el('div', 'settings-conn-info');
        const dot = el('span', 'conn-dot');
        dot.style.background = c.color ?? CONN_COLORS[0];
        const nameEl = text('span', c.name, 'settings-conn-name');
        const roTag = c.readOnly ? ' · read-only' : (c.confirmWrites ? ' · confirm writes' : '');
        const bioTag = c.requireBiometric ? ' · 🔒' : '';
        const sub = text('span', `${c.type} · ${c.host}:${c.port} / ${c.database}${roTag}${bioTag}`, 'settings-conn-sub');
        info.append(dot, nameEl, sub);

        const actions = el('div', 'settings-conn-actions');

        const upBtn = btn('↑', 'btn-sm', () => {
          if (i === 0) return;
          [connections[i - 1], connections[i]] = [connections[i], connections[i - 1]];
          this._render();
        });
        upBtn.disabled = i === 0;
        upBtn.title = 'Move up';

        const downBtn = btn('↓', 'btn-sm', () => {
          if (i === connections.length - 1) return;
          [connections[i], connections[i + 1]] = [connections[i + 1], connections[i]];
          this._render();
        });
        downBtn.disabled = i === connections.length - 1;
        downBtn.title = 'Move down';

        actions.appendChild(upBtn);
        actions.appendChild(downBtn);
        if (c.imported) {
          actions.appendChild(text('span', 'imported', 'conn-imported-badge'));
        } else {
          actions.appendChild(btn('Edit', 'btn-sm', () => {
            this._editIdx = i;
            this._draft = { ...this._config.connections[i] };
            this._render();
          }));
        }
        actions.appendChild(btn('Delete', 'btn-sm btn-danger', () => {
          if (confirm(`Delete "${c.name}"?`)) {
            this._config.connections.splice(i, 1);
            this._render();
          }
        }));

        row.append(info, actions);
        section.appendChild(row);
      }
    }
    this._body.appendChild(section);

    // ── Bridge token section ──
    const tokenSection = el('div', 'settings-section');
    const tokenHeader = el('div', 'settings-section-header');
    tokenHeader.append(text('span', 'Bridge token', 'settings-section-title'));
    tokenSection.appendChild(tokenHeader);

    const tokenInput = input('password', this._config.token || '', 'Pegá el token del bridge');
    tokenInput.classList.add('modal-input');
    tokenInput.addEventListener('input', () => { this._config.token = tokenInput.value.trim(); });

    const tokenEye = document.createElement('button');
    tokenEye.type = 'button';
    tokenEye.className = 'icon-btn pw-eye-btn';
    tokenEye.title = 'Show/hide token';
    tokenEye.innerHTML = SVG_EYE;
    tokenEye.addEventListener('click', () => {
      const show = tokenInput.type === 'password';
      tokenInput.type = show ? 'text' : 'password';
      tokenEye.innerHTML = show ? SVG_EYE_OFF : SVG_EYE;
    });
    const tokenWrap = el('div', 'settings-pw-wrap');
    tokenWrap.append(tokenInput, tokenEye);
    tokenSection.appendChild(tokenWrap);

    const tokenHint = text('div', 'Requerido para conectar. Lo imprime scripts/install-service.sh al instalar el bridge.', 'settings-empty');
    tokenSection.appendChild(tokenHint);
    this._body.appendChild(tokenSection);

    // ── Footer ──
    const footer = el('div', 'settings-footer settings-footer-split');

    const leftBtns = el('div', 'settings-footer-left');
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.tabdbpro,.json';
    fileInput.style.display = 'none';
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files[0];
      if (!file) return;
      this._importFileContent = await file.text();
      this._importFileName = file.name;
      this._editIdx = 'import';
      this._render();
    });
    const importBtn = btn('Import…', 'btn-sm', () => fileInput.click());
    const exportBtn = btn('Export…', 'btn-sm', () => { this._editIdx = 'export'; this._render(); });
    exportBtn.disabled = connections.length === 0;
    exportBtn.title    = connections.length === 0 ? 'Add a connection first' : 'Export all connections encrypted';
    leftBtns.append(fileInput, importBtn, exportBtn);

    const saveBtn = btn('Save & Apply', 'btn-primary', () => this._save());
    saveBtn.disabled = connections.length === 0;

    footer.append(leftBtns, saveBtn);
    this._body.appendChild(footer);
  }

  _renderForm() {
    const isNew = this._editIdx === -1;
    const d = this._draft;

    const form = el('div', 'settings-form');

    const nameEl   = input('text',     d.name,     '');
    const typeEl   = this._typeSelect(d.type);
    const hostEl   = input('text',     d.host,     'localhost');
    const portEl   = input('number',   d.port,     '5432');
    const dbEl     = input('text',     d.database, 'mydb');
    const userEl   = input('text',     d.user,     'root');
    const pwEl     = input('password', d.password, '');

    // Show/hide password
    const pwWrap = el('div', 'settings-pw-wrap');
    const eyeBtn = document.createElement('button');
    eyeBtn.type = 'button';
    eyeBtn.className = 'icon-btn pw-eye-btn';
    eyeBtn.title = 'Show/hide password';
    eyeBtn.innerHTML = SVG_EYE;
    eyeBtn.addEventListener('click', () => {
      const show = pwEl.type === 'password';
      pwEl.type = show ? 'text' : 'password';
      eyeBtn.innerHTML = show ? SVG_EYE_OFF : SVG_EYE;
    });
    pwWrap.append(pwEl, eyeBtn);

    // Update default port when type changes
    typeEl.addEventListener('change', () => {
      portEl.value = typeEl.value === 'mysql' ? '3306' : '5432';
    });

    // Modo de acceso: Read-write / Ask before writes / Read-only
    const accessSel = document.createElement('select');
    accessSel.className = 'modal-input';
    for (const [val, label] of [
      ['readwrite', 'Read-write'],
      ['confirm',   'Ask before writes'],
      ['readonly',  'Read-only'],
    ]) {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = label;
      accessSel.appendChild(o);
    }
    accessSel.value = d.readOnly ? 'readonly' : (d.confirmWrites ? 'confirm' : 'readwrite');

    // Desbloqueo biométrico (Touch ID) opt-in por conexión
    const bioLabel = el('label', 'settings-ro-label');
    const bioCheck = document.createElement('input');
    bioCheck.type = 'checkbox';
    bioCheck.checked = d.requireBiometric ?? false;
    bioLabel.append(bioCheck, ' Require Touch ID to unlock');

    // Color picker
    let selectedColor = d.color ?? CONN_COLORS[0];
    const colorWrap = el('div', 'color-swatch-row');
    const renderSwatches = () => {
      colorWrap.innerHTML = '';
      for (const c of CONN_COLORS) {
        const sw = el('button', 'color-swatch' + (c === selectedColor ? ' selected' : ''));
        sw.type = 'button';
        sw.style.background = c;
        sw.style.color = colorTextColor(c);
        sw.innerHTML = colorIconSvg(c);
        sw.title = colorName(c);
        sw.addEventListener('click', () => { selectedColor = c; renderSwatches(); });
        colorWrap.appendChild(sw);
      }
    };
    renderSwatches();

    // SSH tunnel section
    const sshCheck = document.createElement('input');
    sshCheck.type = 'checkbox';
    sshCheck.checked = !!d.ssh;
    const sshToggleLabel = el('label', 'settings-ro-label');
    sshToggleLabel.append(sshCheck, ' Connect via SSH tunnel');

    const sshFields = el('div', 'ssh-fields' + (d.ssh ? '' : ' hidden'));
    const sshHostEl = input('text',   d.ssh?.host           ?? '', 'bastion.example.com');
    const sshPortEl = input('number', d.ssh?.port           ?? 22, '22');
    const sshUserEl = input('text',   d.ssh?.user           ?? '', 'ubuntu');
    const sshKeyEl  = input('text',   d.ssh?.privateKeyPath ?? '', '~/.ssh/id_ed25519');
    const sshPassEl = input('password', d.ssh?.passphrase   ?? '', 'passphrase (optional)');

    // Track loaded key content (from file picker); null = use path instead
    let sshKeyContent = d.ssh?.privateKeyContent ?? null;

    // File picker for SSH key
    const sshKeyFileInput = document.createElement('input');
    sshKeyFileInput.type = 'file';
    sshKeyFileInput.style.display = 'none';
    sshKeyFileInput.addEventListener('change', async () => {
      const file = sshKeyFileInput.files[0];
      if (!file) return;
      sshKeyContent = await file.text();
      sshKeyEl.value = file.name;
      sshKeyEl.title = file.name;
    });

    const sshKeyBrowseBtn = document.createElement('button');
    sshKeyBrowseBtn.type = 'button';
    sshKeyBrowseBtn.className = 'btn-sm';
    sshKeyBrowseBtn.textContent = 'Browse…';
    sshKeyBrowseBtn.addEventListener('click', () => sshKeyFileInput.click());
    // Clear stored content when user edits the path field manually
    sshKeyEl.addEventListener('input', () => { sshKeyContent = null; });

    const sshKeyWrap = el('div', 'settings-key-wrap');
    sshKeyWrap.append(sshKeyEl, sshKeyBrowseBtn, sshKeyFileInput);

    sshFields.append(
      field('SSH Host',    sshHostEl),
      field('SSH Port',    sshPortEl),
      field('SSH User',    sshUserEl),
      field('Key',         sshKeyWrap),
      field('Passphrase',  sshPassEl),
    );

    sshCheck.addEventListener('change', () => sshFields.classList.toggle('hidden', !sshCheck.checked));

    // Test SSH button (inside sshFields)
    const sshTestRow = el('div', 'test-row');
    const sshTestBtn = btn('Test SSH', 'btn-sm', async () => {
      const status = sshTestRow.querySelector('.test-status');
      setTestStatus(status, 'loading', 'Connecting…');
      try {
        await this._onTestSsh?.({
          host:              sshHostEl.value.trim(),
          port:              parseInt(sshPortEl.value, 10) || 22,
          user:              sshUserEl.value.trim(),
          privateKeyPath:    sshKeyContent ? undefined : sshKeyEl.value.trim(),
          privateKeyContent: sshKeyContent || undefined,
          passphrase:        sshPassEl.value || undefined,
        });
        setTestStatus(status, 'ok', '✓ SSH connection successful');
      } catch (err) {
        setTestStatus(status, 'error', '✗ ' + err.message);
      }
    });
    const sshStatusEl = el('span', 'test-status');
    sshTestRow.append(sshTestBtn, sshStatusEl);
    sshFields.appendChild(sshTestRow);

    form.append(
      field('Name',      nameEl),
      field('Type',      typeEl),
      field('Host',      hostEl),
      field('Port',      portEl),
      field('Database',  dbEl),
      field('Username',  userEl),
      field('Password',  pwWrap),
      field('Color',     colorWrap),
      field('Access',    accessSel),
      field('',          bioLabel),
      field('',          sshToggleLabel),
      sshFields,
    );
    this._body.appendChild(form);

    const errEl = el('div', 'save-modal-error settings-form-error');
    this._body.appendChild(errEl);

    const footer = el('div', 'settings-footer');
    footer.appendChild(btn('← Back', 'btn-sm', () => { this._editIdx = null; this._render(); }));

    // Test full DB connection button
    const dbTestRow = el('div', 'test-row');
    const dbStatusEl = el('span', 'test-status');
    const dbTestBtn = btn('Test connection', 'btn-sm', async () => {
      setTestStatus(dbStatusEl, 'loading', 'Connecting…');
      try {
        const connSnap = {
          type:     typeEl.value,
          host:     hostEl.value.trim() || 'localhost',
          port:     parseInt(portEl.value, 10) || (typeEl.value === 'mysql' ? 3306 : 5432),
          database: dbEl.value.trim(),
          user:     userEl.value.trim(),
          password: pwEl.value,
          ssh: sshCheck.checked ? {
            host:              sshHostEl.value.trim(),
            port:              parseInt(sshPortEl.value, 10) || 22,
            user:              sshUserEl.value.trim(),
            privateKeyPath:    sshKeyContent ? undefined : sshKeyEl.value.trim(),
            privateKeyContent: sshKeyContent || undefined,
            passphrase:        sshPassEl.value || undefined,
          } : undefined,
        };
        await this._onTestDb?.(connSnap);
        setTestStatus(dbStatusEl, 'ok', '✓ Connected successfully');
      } catch (err) {
        setTestStatus(dbStatusEl, 'error', '✗ ' + err.message);
      }
    });
    dbTestRow.append(dbTestBtn, dbStatusEl);
    footer.appendChild(dbTestRow);

    footer.appendChild(btn(isNew ? 'Add connection' : 'Save', 'btn-primary', () => {
      const conn = {
        name:     nameEl.value.trim(),
        type:     typeEl.value,
        host:     hostEl.value.trim() || 'localhost',
        port:     parseInt(portEl.value, 10) || (typeEl.value === 'mysql' ? 3306 : 5432),
        database: dbEl.value.trim(),
        user:     userEl.value.trim(),
        password: pwEl.value,
        color:    selectedColor,
        readOnly:      accessSel.value === 'readonly',
        confirmWrites: accessSel.value === 'confirm',
        requireBiometric: bioCheck.checked,
        ssh: sshCheck.checked ? {
          host:              sshHostEl.value.trim(),
          port:              parseInt(sshPortEl.value, 10) || 22,
          user:              sshUserEl.value.trim(),
          privateKeyPath:    sshKeyContent ? undefined : sshKeyEl.value.trim(),
          privateKeyContent: sshKeyContent || undefined,
          passphrase:        sshPassEl.value || undefined,
        } : undefined,
      };
      if (!conn.name) { errEl.textContent = 'Name is required.'; return; }
      if (!conn.user) { errEl.textContent = 'Username is required.'; return; }
      if (conn.ssh) {
        if (!conn.ssh.host) { errEl.textContent = 'SSH Host is required.'; return; }
        if (!conn.ssh.user) { errEl.textContent = 'SSH User is required.'; return; }
        if (!conn.ssh.privateKeyContent && !conn.ssh.privateKeyPath) { errEl.textContent = 'SSH Key is required.'; return; }
      }

      if (isNew) this._config.connections.push(conn);
      else       this._config.connections[this._editIdx] = conn;

      this._editIdx = null;
      this._render();
    }));
    this._body.appendChild(footer);
  }

  _renderExport() {
    const { connections } = this._config;
    const form = el('div', 'settings-form');

    // ── Connection checkboxes ──
    const pickSection = el('div', 'export-conn-list');
    const checks = connections.map((c) => {
      const row  = el('label', 'export-conn-row');
      const chk  = document.createElement('input');
      chk.type    = 'checkbox';
      chk.checked = true;
      const dot  = el('span', 'conn-dot');
      dot.style.background = c.color ?? CONN_COLORS[0];
      const name = text('span', c.name, 'export-conn-name');
      const sub  = text('span', `${c.type} · ${c.host}`, 'settings-conn-sub');
      row.append(chk, dot, name, sub);
      pickSection.appendChild(row);
      return { chk, conn: c, row };
    });

    // ── Filtro por color (mismo comportamiento que en el sidebar: toggle) ──
    let activeFilter = null;
    const colors = [];
    for (const { conn } of checks) {
      const col = conn.color ?? CONN_COLORS[0];
      if (col && !colors.includes(col)) colors.push(col);
    }
    const applyFilter = () => {
      for (const { conn, row } of checks) {
        const col = conn.color ?? CONN_COLORS[0];
        row.classList.toggle('hidden', !!activeFilter && col !== activeFilter);
      }
    };
    let filterBar = null;
    if (colors.length >= 2) {
      filterBar = el('div', 'conn-filter');
      const drawSwatches = () => {
        filterBar.innerHTML = '';
        for (const col of colors) {
          const sw = el('span', 'conn-swatch' + (activeFilter === col ? ' active' : ''));
          sw.style.background = col;
          sw.title = colorName(col);
          sw.addEventListener('click', () => {
            activeFilter = activeFilter === col ? null : col;
            drawSwatches();
            applyFilter();
          });
          filterBar.appendChild(sw);
        }
      };
      drawSwatches();
    }

    // Select all / none toggle (opera sobre las filas visibles con el filtro activo)
    const toggleRow = el('div', 'export-toggle-row');
    const toggleAll = btn('Select all', 'btn-sm', () => {
      const visible = checks.filter(({ row }) => !row.classList.contains('hidden'));
      const allOn = visible.every(({ chk }) => chk.checked);
      visible.forEach(({ chk }) => { chk.checked = !allOn; });
      toggleAll.textContent = allOn ? 'Select all' : 'Select none';
      updateInfo();
    });
    toggleRow.appendChild(toggleAll);
    pickSection.prepend(toggleRow);
    if (filterBar) pickSection.prepend(filterBar);

    // ── Passphrase ──
    const pw1El   = input('password', '', 'Passphrase');
    const pw1Wrap = el('div', 'settings-pw-wrap');
    pw1Wrap.append(pw1El, _eyeBtn(pw1El));

    const pw2El   = input('password', '', 'Confirm passphrase');
    const pw2Wrap = el('div', 'settings-pw-wrap');
    pw2Wrap.append(pw2El, _eyeBtn(pw2El));

    // ── Info box (updates with selection) ──
    const info = el('div', 'settings-info-box');
    const updateInfo = () => {
      const selected = checks.filter(({ chk }) => chk.checked);
      const hasKeys  = selected.some(({ conn }) => conn.ssh?.privateKeyContent);
      info.innerHTML =
        `<strong>${selected.length}</strong> of ${connections.length} connection${connections.length !== 1 ? 's' : ''} selected` +
        (hasKeys ? ', including stored SSH keys' : '') +
        '.<br>Share the <code>.tabdbpro</code> file freely — share the passphrase through a separate secure channel (Signal, phone call).';
    };
    checks.forEach(({ chk }) => chk.addEventListener('change', updateInfo));
    updateInfo();

    form.append(
      field('Connections', pickSection),
      field('Passphrase',  pw1Wrap),
      field('Confirm',     pw2Wrap),
      field('',            info),
    );
    this._body.appendChild(form);

    const errEl = el('div', 'save-modal-error settings-form-error');
    this._body.appendChild(errEl);

    const footer = el('div', 'settings-footer');
    footer.appendChild(btn('← Back', 'btn-sm', () => { this._editIdx = null; this._render(); }));
    footer.appendChild(btn('Download .tabdbpro', 'btn-primary', async () => {
      const selected = checks.filter(({ chk }) => chk.checked).map(({ conn }) => conn);
      if (selected.length === 0)      { errEl.textContent = 'Select at least one connection.'; return; }
      const passphrase = pw1El.value;
      if (!passphrase)                { errEl.textContent = 'Passphrase is required.'; return; }
      if (passphrase !== pw2El.value) { errEl.textContent = 'Passphrases do not match.'; return; }
      errEl.textContent = '';
      try {
        const blob = new Blob([await encryptConnections(selected, passphrase)], { type: 'application/json' });
        const a = Object.assign(document.createElement('a'), {
          href: URL.createObjectURL(blob),
          download: 'connections.tabdbpro',
        });
        a.click();
        URL.revokeObjectURL(a.href);
        this._editIdx = null;
        this._render();
      } catch (err) {
        errEl.textContent = '✗ ' + err.message;
      }
    }));
    this._body.appendChild(footer);
  }

  _renderImport() {
    const form = el('div', 'settings-form');

    const fileInfo = el('div', 'settings-info-box');
    fileInfo.innerHTML = `<strong>File:</strong> ${this._importFileName}`;

    const pwEl  = input('password', '', 'Passphrase');
    const pwWrap = el('div', 'settings-pw-wrap');
    pwWrap.append(pwEl, _eyeBtn(pwEl));

    const info = el('div', 'settings-info-box');
    info.textContent = 'Imported connections are read-only and cannot be edited, only deleted. If a name already exists, a numeric suffix will be added automatically.';

    form.append(field('', fileInfo), field('Passphrase', pwWrap), field('', info));
    this._body.appendChild(form);

    const errEl = el('div', 'save-modal-error settings-form-error');
    this._body.appendChild(errEl);

    const footer = el('div', 'settings-footer');
    footer.appendChild(btn('← Back', 'btn-sm', () => { this._editIdx = null; this._render(); }));
    footer.appendChild(btn('Import', 'btn-primary', async () => {
      const passphrase = pwEl.value;
      if (!passphrase) { errEl.textContent = 'Passphrase is required.'; return; }
      try {
        const imported = await decryptConnections(this._importFileContent, passphrase);
        for (const conn of imported) {
          const name = _uniqueName(conn.name, this._config.connections);
          this._config.connections.push({ ...conn, name, imported: true });
        }
        this._importFileContent = null;
        this._importFileName    = '';
        this._editIdx = null;
        this._render();
      } catch (err) {
        errEl.textContent = '✗ ' + err.message;
      }
    }));
    this._body.appendChild(footer);
  }

  _typeSelect(current) {
    const sel = document.createElement('select');
    sel.className = 'modal-input';
    for (const t of ['postgres', 'mysql']) {
      const o = document.createElement('option');
      o.value = t; o.textContent = t; o.selected = current === t;
      sel.appendChild(o);
    }
    return sel;
  }
}

// ── Icons ──
const SVG_EYE = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
  <circle cx="12" cy="12" r="3"/>
</svg>`;

const SVG_EYE_OFF = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/>
  <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/>
  <line x1="1" y1="1" x2="23" y2="23"/>
</svg>`;

// ── DOM helpers ──
function el(tag, className) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  return e;
}
function text(tag, content, className) {
  const e = el(tag, className);
  e.textContent = content;
  return e;
}
function btn(label, className, onClick) {
  const b = document.createElement('button');
  b.className = className;
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}
function input(type, value, placeholder) {
  const i = document.createElement('input');
  i.type = type;
  i.className = 'modal-input';
  i.value = value ?? '';
  i.placeholder = placeholder ?? '';
  return i;
}
function field(label, control) {
  const row = el('div', 'settings-field');
  const lbl = text('label', label, 'settings-field-label');
  row.append(lbl, control);
  return row;
}

function setTestStatus(el, state, message) {
  el.className = `test-status test-status-${state}`;
  el.textContent = message;
}

function _uniqueName(base, existing) {
  if (!existing.some(c => c.name === base)) return base;
  let i = 2;
  while (existing.some(c => c.name === `${base}_${i}`)) i++;
  return `${base}_${i}`;
}

function _eyeBtn(inputEl) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'icon-btn pw-eye-btn';
  b.title = 'Show/hide';
  b.innerHTML = SVG_EYE;
  b.addEventListener('click', () => {
    const show = inputEl.type === 'password';
    inputEl.type = show ? 'text' : 'password';
    b.innerHTML  = show ? SVG_EYE_OFF : SVG_EYE;
  });
  return b;
}
