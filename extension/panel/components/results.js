// Una celda editada se trata como expresión SQL cruda (sin parametrizar) solo si
// es UNA llamada a función simple: nombre + paréntesis con argumentos que no
// contengan `;` ni paréntesis anidados. Así `f(1); DROP TABLE x -- )` NO califica
// como expr y se manda parametrizado.
const EXPR_FN = /^[A-Za-z_][A-Za-z0-9_]*\([^;()]*\)$/;

// Las columnas json/jsonb llegan ya parseadas como objeto/array JS (mysql2 y pg
// las deserializan). `String(obj)` daba "[object Object]"; las serializamos a
// JSON para mostrarlas/editarlas como texto.
function fmtCell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    try { return JSON.stringify(value); } catch { return String(value); }
  }
  return String(value);
}

export class ResultsTable {
  constructor(headEl, bodyEl) {
    this.head = headEl;
    this.body = bodyEl;
    this._fields = [];
    this._rows = [];
    this._callbacks = null;
    this._fkMap = new Map();
    this._editable = false;
    this._sortState = { col: -1, dir: 0 };
  }

  render(fields, rows, { fkMap = new Map(), onFkClick = null, blankRepeatCols = 0 } = {}) {
    this._fields = fields;
    this._rows = rows;
    this._fkMap = fkMap;
    this._callbacks = onFkClick ? { onFkClick } : null;
    this._editable = false;
    this._blankRepeatCols = blankRepeatCols;   // columnas-fila de pivot cuyas repeticiones se ocultan
    this._sortState = { col: -1, dir: 0 };
    this._buildHead(fields, false);
    this._buildBody(fields, rows, false);
  }

  renderEditable(fields, rows, callbacks) {
    this._fields = fields;
    this._rows = rows;
    this._fkMap = callbacks.fkMap ?? new Map();
    this._enumMap = callbacks.enumMap ?? new Map();
    this._callbacks = callbacks;
    this._editable = true;
    this._blankRepeatCols = 0;
    this._sortState = { col: -1, dir: 0 };
    this._buildHead(fields, true);
    this._buildBody(fields, rows, true);
    this._buildInsertRow(fields);
  }

  _sortedRows() {
    const { col, dir } = this._sortState;
    if (dir === 0 || col < 0) return this._rows;
    return [...this._rows].sort((a, b) => {
      const av = a[col], bv = b[col];
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      if (typeof av === 'number' && typeof bv === 'number') return dir * (av - bv);
      return dir * String(av).localeCompare(String(bv));
    });
  }

  _onHeaderClick(colIdx) {
    const s = this._sortState;
    if (s.col === colIdx) {
      if (s.dir === 1)       s.dir = -1;
      else if (s.dir === -1) { s.dir = 0; s.col = -1; }
    } else {
      s.col = colIdx;
      s.dir = 1;
    }
    this._buildHead(this._fields, this._editable);
    this._buildBody(this._fields, this._sortedRows(), this._editable);
    if (this._editable) this._buildInsertRow(this._fields);
  }

  _buildHead(fields, editable) {
    this.head.innerHTML = '';
    const tr = document.createElement('tr');
    const exTh = document.createElement('th');
    exTh.className = 'th-expand';
    tr.appendChild(exTh);
    fields.forEach((f, i) => {
      const th = document.createElement('th');
      th.title = `type id: ${f.dataTypeID}`;
      th.className = 'th-sortable';

      const label = document.createElement('span');
      label.textContent = f.name;
      th.appendChild(label);

      const ind = document.createElement('span');
      ind.className = 'sort-indicator';
      ind.textContent = this._sortState.col === i
        ? (this._sortState.dir === 1 ? ' ▲' : ' ▼')
        : '';
      th.appendChild(ind);

      th.addEventListener('click', () => this._onHeaderClick(i));
      tr.appendChild(th);
    });
    if (editable) {
      const th = document.createElement('th');
      th.className = 'th-actions';
      tr.appendChild(th);
    }
    this.head.appendChild(tr);
  }

  _buildBody(fields, rows, editable) {
    this.body.innerHTML = '';
    const frag = document.createDocumentFragment();
    // Pivot: ocultar etiquetas de grupo repetidas en las primeras N columnas, según el
    // orden actual (recalculado en cada render/sort para no romper al ordenar).
    const bn = (!editable && this._blankRepeatCols) ? this._blankRepeatCols : 0;
    for (let ri = 0; ri < rows.length; ri++) {
      const row = rows[ri];
      const prev = ri > 0 ? rows[ri - 1] : null;
      const snapshot = [...row];
      const tr = document.createElement('tr');

      // Columna de expandir: muestra el registro como key-value debajo.
      const exTd = document.createElement('td');
      exTd.className = 'td-expand';
      const exBtn = document.createElement('button');
      exBtn.className = 'row-expand-btn';
      exBtn.textContent = '▶';
      exBtn.title = 'Ver registro';
      exBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this._toggleRowDetail(tr, exBtn, fields, snapshot, editable);
      });
      exTd.appendChild(exBtn);
      tr.appendChild(exTd);

      for (let i = 0; i < row.length; i++) {
        const td = document.createElement('td');
        let val = row[i];
        if (bn && i < bn && prev) {
          let samePrefix = true;
          for (let k = 0; k <= i; k++) {
            if (String(row[k] ?? '') !== String(prev[k] ?? '')) { samePrefix = false; break; }
          }
          if (samePrefix) val = '';
        }
        this._setCellContent(td, fields[i].name, val);
        if (editable) {
          td.classList.add('td-editable');
          td.addEventListener('click', () => this._startEdit(td, fields[i].name, snapshot));
        }
        tr.appendChild(td);
      }
      if (editable) tr.appendChild(document.createElement('td'));
      frag.appendChild(tr);
    }
    this.body.appendChild(frag);
  }

  // Expande/colapsa el detalle key-value de una fila, insertándolo como <tr> siguiente.
  _toggleRowDetail(tr, btn, fields, snapshot, editable) {
    const next = tr.nextElementSibling;
    if (next && next.classList.contains('row-detail')) {
      next.remove();
      btn.textContent = '▶';
      tr.classList.remove('row-expanded');
      return;
    }

    const detailTr = document.createElement('tr');
    detailTr.className = 'row-detail';
    const td = document.createElement('td');
    td.colSpan = fields.length + 1 + (editable ? 1 : 0);

    const grid = document.createElement('div');
    grid.className = 'row-detail-grid';
    fields.forEach((f, i) => {
      const k = document.createElement('div');
      k.className = 'rd-key';
      k.textContent = f.name;
      const v = document.createElement('div');
      v.className = 'rd-val';
      this._setCellContent(v, f.name, snapshot[i]);   // reutiliza estilo NULL + navegación FK
      grid.appendChild(k);
      grid.appendChild(v);
    });

    td.appendChild(grid);
    detailTr.appendChild(td);
    tr.after(detailTr);
    btn.textContent = '▼';
    tr.classList.add('row-expanded');
  }

  _buildInsertRow(fields) {
    const tr = document.createElement('tr');
    tr.className = 'tr-insert';

    const exTd = document.createElement('td');
    exTd.className = 'td-expand';
    tr.appendChild(exTd);

    const inputs = fields.map(f => {
      const td = document.createElement('td');
      td.className = 'td-insert';
      const enumVals = this._enumMap?.get(f.name);
      let inp;
      if (enumVals && enumVals.length) {
        inp = document.createElement('select');
        inp.className = 'cell-input';
        inp.title = `${f.name} (enum) — vacío → default/null`;
        const blank = document.createElement('option');
        blank.value = ''; blank.textContent = `(${f.name})`;
        inp.appendChild(blank);
        for (const v of enumVals) {
          const o = document.createElement('option');
          o.value = v; o.textContent = v;
          inp.appendChild(o);
        }
      } else {
        inp = document.createElement('input');
        inp.className = 'cell-input';
        inp.placeholder = f.name;
        inp.title = 'Empty → default  |  NULL → null  |  now() / uuid() → SQL expression';
        inp.addEventListener('input', () => this._applyValueStyles(inp));
      }
      td.appendChild(inp);
      tr.appendChild(td);
      return inp;
    });

    const actionTd = document.createElement('td');
    actionTd.className = 'td-insert-action';
    const btn = document.createElement('button');
    btn.className = 'btn-insert';
    btn.textContent = '＋ Insert';

    const doInsert = async () => {
      const values = inputs.map(inp => inp.value.trim() === '' ? null : inp.value.trim());
      if (values.every(v => v === null)) return;
      btn.disabled = true;
      btn.textContent = '…';
      try {
        await this._callbacks.onInsert(fields, values);
        inputs.forEach(inp => { inp.value = ''; this._applyValueStyles(inp); });
        inputs[0]?.focus();
        tr.classList.add('tr-success');
        setTimeout(() => tr.classList.remove('tr-success'), 700);
      } catch (err) {
        tr.classList.add('tr-error');
        setTimeout(() => tr.classList.remove('tr-error'), 2500);
        this._callbacks.onError?.(err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = '＋ Insert';
      }
    };

    btn.addEventListener('click', doInsert);
    inputs[inputs.length - 1]?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); doInsert(); }
    });

    actionTd.appendChild(btn);
    tr.appendChild(actionTd);
    this.body.appendChild(tr);
  }

  // FK-aware cell content — shows ↗ nav button when fkMap has an entry for fieldName
  _setCellContent(td, fieldName, value) {
    td.innerHTML = '';
    td.classList.remove('null-cell', 'td-fk');

    if (value === null || value === undefined) {
      td.textContent = 'NULL';
      td.classList.add('null-cell');
      return;
    }

    const display = fmtCell(value);
    td.title = display;
    const fk = this._fkMap?.get(fieldName);
    const onFkClick = this._callbacks?.onFkClick;

    if (fk && onFkClick) {
      td.classList.add('td-fk');
      const span = document.createElement('span');
      span.textContent = display;
      td.appendChild(span);

      const btn = document.createElement('button');
      btn.className = 'fk-nav-btn';
      btn.textContent = '↗';
      btn.title = `→ ${fk.refTable} where ${fk.refCol} = ${display}`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        onFkClick(fk.refTable, fk.refCol, value);
      });
      td.appendChild(btn);
    } else {
      td.textContent = display;
    }
  }

  _classifyEditValue(raw) {
    if (raw.trim() === '') return { kind: 'param', value: null };
    const v = raw.trim();
    if (/^null$/i.test(v)) return { kind: 'param', value: null };
    if (EXPR_FN.test(v) || /^(CURRENT_TIMESTAMP|CURRENT_DATE|CURRENT_TIME)$/i.test(v))
      return { kind: 'expr', value: v };
    return { kind: 'param', value: raw };
  }

  _applyValueStyles(inp) {
    const v = inp.value.trim();
    const isNull = /^null$/i.test(v);
    const isExpr = !isNull && (EXPR_FN.test(v) || /^(CURRENT_TIMESTAMP|CURRENT_DATE|CURRENT_TIME)$/i.test(v));
    inp.classList.toggle('is-null', isNull);
    inp.classList.toggle('is-expr', isExpr);
  }

  _startEdit(td, fieldName, snapshot) {
    if (td.querySelector('input, select')) return;   // ya está en edición (input o select enum)

    const isNull = td.classList.contains('null-cell');
    // For FK cells the value lives in a <span>; fall back to textContent for plain cells
    const originalText = isNull ? '' : (td.querySelector('span')?.textContent ?? td.textContent);
    let cancelled = false;
    let confirmed = false;

    const enumVals = this._enumMap?.get(fieldName);
    let inp;
    if (enumVals && enumVals.length) {
      inp = document.createElement('select');
      inp.className = 'cell-input cell-input-inline';
      const blank = document.createElement('option');
      blank.value = ''; blank.textContent = '(null)';
      inp.appendChild(blank);
      for (const v of enumVals) {
        const o = document.createElement('option');
        o.value = v; o.textContent = v;
        inp.appendChild(o);
      }
      inp.value = isNull ? '' : originalText;
    } else {
      inp = document.createElement('input');
      inp.type = 'text';
      inp.value = originalText;
      inp.className = 'cell-input cell-input-inline';
    }
    td.innerHTML = '';
    td.classList.remove('null-cell', 'td-fk');
    td.appendChild(inp);
    inp.focus();
    inp.select?.();

    inp.addEventListener('input', () => this._applyValueStyles(inp));

    const restore = () => {
      td.innerHTML = '';
      this._setCellContent(td, fieldName, isNull ? null : originalText);
    };

    const cancel = () => {
      if (cancelled || confirmed) return;
      cancelled = true;
      restore();
    };

    const confirm = async () => {
      if (cancelled || confirmed) return;
      confirmed = true;

      const parsed = this._classifyEditValue(inp.value);
      if (!isNull && parsed.kind === 'param' && parsed.value === originalText) { restore(); return; }

      td.innerHTML = '<span class="cell-saving">saving…</span>';
      try {
        await this._callbacks.onUpdate(fieldName, parsed, snapshot);
        td.innerHTML = '';
        if (parsed.kind === 'expr') {
          this._setCellContent(td, fieldName, parsed.value);
          this._callbacks.onReload?.();
        } else {
          const idx = this._fields.findIndex(f => f.name === fieldName);
          if (idx >= 0) snapshot[idx] = parsed.value;
          this._setCellContent(td, fieldName, parsed.value);
        }
        td.classList.add('cell-saved');
        setTimeout(() => td.classList.remove('cell-saved'), 700);
      } catch (err) {
        restore();
        td.classList.add('cell-error');
        setTimeout(() => td.classList.remove('cell-error'), 3000);
        this._callbacks.onError?.(err.message);
      }
    };

    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter')  { e.preventDefault(); confirm(); }
      if (e.key === 'Escape') { e.preventDefault(); cancel(); }
    });
    inp.addEventListener('blur', confirm);
    if (inp.tagName === 'SELECT') inp.addEventListener('change', confirm);
  }

  _setValue(td, value) {
    td.classList.remove('null-cell');
    if (value === null || value === undefined) {
      td.textContent = 'NULL';
      td.classList.add('null-cell');
    } else {
      const display = fmtCell(value);
      td.textContent = display;
      td.title = display;
    }
  }

  clear() {
    this.head.innerHTML = '';
    this.body.innerHTML = '';
  }
}
