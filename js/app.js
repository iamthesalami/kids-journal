/*
 * app.js — Kids Journal application logic.
 * No framework, no build step: plain DOM manipulation, event listeners,
 * and the DB helper from db.js. Views are just <section> elements toggled
 * via the `hidden` attribute (see showView()).
 */
(function () {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  // ---------------------------------------------------------------
  // View routing — just show/hide <section class="view"> elements.
  // The persistent bottom bar (and the Settings corner button) only make
  // sense on the three "home" views (Journal, Tasks, Notes); the
  // full-screen editor/settings/migrate views have their own Back button
  // instead.
  //
  // The bottom bar's two flanking buttons jump directly to the other two
  // home views — whichever one you were on right before the current view
  // sits on the left, and the third (least recently visited) sits on the
  // right. Ping-ponging between two favourite views this way always keeps
  // the other one a single tap away on the left, without a popover.
  // ---------------------------------------------------------------
  const HOME_VIEWS = { timeline: 'Journal', tasks: 'Tasks', notes: 'Notes' };
  const HOME_VIEW_ICONS = { timeline: '▤', tasks: '☑', notes: '✎' };
  let currentView = 'timeline';
  let lastHomeView = 'tasks'; // sensible default for the very first render

  function showView(name) {
    const wasHome = currentView in HOME_VIEWS;
    const isHomeView = name in HOME_VIEWS;
    if (wasHome && isHomeView && name !== currentView) {
      lastHomeView = currentView;
    }
    currentView = name;
    if (taskSelectMode && name !== 'tasks') setTaskSelectMode(false); // don't leave "picking" mode dangling
    $$('.view').forEach((v) => (v.hidden = v.id !== `view-${name}`));
    $('#bottom-bar').hidden = !isHomeView;
    $('#btn-settings').hidden = !isHomeView;
    if (isHomeView) updateBottomBarNav();
    window.scrollTo(0, 0);
  }

  function setNavButton(btn, view) {
    btn.dataset.view = view;
    btn.querySelector('.bar-icon').textContent = HOME_VIEW_ICONS[view];
    btn.querySelector('.bar-label').textContent = HOME_VIEWS[view];
  }

  function updateBottomBarNav() {
    const leftView = lastHomeView;
    const rightView = Object.keys(HOME_VIEWS).find((v) => v !== currentView && v !== leftView);
    setNavButton($('#btn-nav-left'), leftView);
    setNavButton($('#btn-nav-right'), rightView);
  }

  function goToHomeView(name) {
    showView(name);
    if (name === 'timeline') renderTimeline();
    else if (name === 'tasks') renderTasks();
    else if (name === 'notes') renderNotesList();
  }

  // ---------------------------------------------------------------
  // Object URL bookkeeping — created blob: URLs must be revoked or they
  // leak memory. Each render function revokes its own previous batch
  // before creating a new one.
  // ---------------------------------------------------------------
  function makeUrlTracker() {
    let urls = [];
    return {
      track(url) { urls.push(url); return url; },
      revokeAll() { urls.forEach((u) => URL.revokeObjectURL(u)); urls = []; },
    };
  }
  const timelineUrls = makeUrlTracker();
  const editorUrls = makeUrlTracker();
  const notesListUrls = makeUrlTracker();
  const noteEditorUrls = makeUrlTracker();

  function formatDateLabel(iso) {
    const d = new Date(iso);
    const now = new Date();
    const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const sameDay = (a, b) => a.toDateString() === b.toDateString();
    if (sameDay(d, now)) return `Today, ${time}`;
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (sameDay(d, yesterday)) return `Yesterday, ${time}`;
    return d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }) + `, ${time}`;
  }

  // Notes just need a quiet, compact date in the corner — not the precise
  // "Today, 3:42 PM" style journal entries use, since for a note the date
  // is present but deliberately not the main point.
  function formatNoteDate(iso) {
    const d = new Date(iso);
    const now = new Date();
    const opts = { day: 'numeric', month: 'short' };
    if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
    return d.toLocaleDateString([], opts);
  }

  function startOfDay(d) {
    const x = new Date(d);
    x.setHours(0, 0, 0, 0);
    return x;
  }

  // ---------------------------------------------------------------
  // Timeline — rendered as a day-grouped ledger: one bordered box per
  // calendar day (a big day-of-month number + weekday on the left), with
  // that day's individual moments stacked on the right. A quiet divider
  // marks a gap of skipped days between two groups.
  // ---------------------------------------------------------------
  let selectMode = false;
  const selectedIds = new Set();

  function buildEntryRow(entry, photos) {
    const row = document.createElement('div');
    row.className = 'entry-row' + (entry.migrated ? ' migrated' : '');
    row.dataset.id = entry.id;

    if (selectMode) {
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'entry-row-select';
      cb.checked = selectedIds.has(entry.id);
      cb.addEventListener('click', (e) => {
        e.stopPropagation();
        if (cb.checked) selectedIds.add(entry.id); else selectedIds.delete(entry.id);
        updateSelectBar();
      });
      row.appendChild(cb);
    }

    const head = document.createElement('div');
    head.className = 'entry-row-head';
    const time = document.createElement('span');
    time.className = 'entry-row-time';
    time.textContent = new Date(entry.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    head.appendChild(time);
    if (entry.migrated) {
      const badge = document.createElement('span');
      badge.className = 'entry-row-badge';
      badge.textContent = 'Migrated';
      head.appendChild(badge);
    }
    row.appendChild(head);

    if (entry.text) {
      const text = document.createElement('p');
      text.className = 'entry-row-text';
      text.textContent = entry.text;
      row.appendChild(text);
    }

    if (photos.length) {
      const photoRow = document.createElement('div');
      photoRow.className = 'entry-row-photos';
      for (const p of photos) {
        const img = document.createElement('img');
        img.src = timelineUrls.track(URL.createObjectURL(p.blob));
        img.alt = '';
        photoRow.appendChild(img);
      }
      row.appendChild(photoRow);
    }

    row.addEventListener('click', () => {
      if (selectMode) {
        if (selectedIds.has(entry.id)) selectedIds.delete(entry.id); else selectedIds.add(entry.id);
        renderTimeline();
      } else {
        openEntryEditor(entry.id);
      }
    });
    return row;
  }

  function buildDayGroup(dateObj, dayEntries, photosMap) {
    const wrap = document.createElement('div');
    wrap.className = 'day-group';

    const dayCol = document.createElement('div');
    dayCol.className = 'day-col';
    const num = document.createElement('div');
    num.className = 'day-num';
    num.textContent = dateObj.getDate();
    const dow = document.createElement('div');
    dow.className = 'day-dow';
    dow.textContent = dateObj.toLocaleDateString([], { weekday: 'short' });
    dayCol.append(num, dow);
    wrap.appendChild(dayCol);

    const entriesCol = document.createElement('div');
    entriesCol.className = 'entries-col';
    for (const entry of dayEntries) {
      entriesCol.appendChild(buildEntryRow(entry, photosMap.get(entry.id) || []));
    }
    wrap.appendChild(entriesCol);
    return wrap;
  }

  async function renderTimeline() {
    const entries = await DB.getAllEntries(); // newest first
    const photosMap = await DB.getAllPhotosGrouped();
    timelineUrls.revokeAll();

    const list = $('#timeline-list');
    list.innerHTML = '';
    $('#timeline-empty').hidden = entries.length !== 0;
    if (entries.length === 0) return;

    // Group consecutive entries (already newest-first) by calendar day.
    const groups = [];
    const groupByKey = new Map();
    for (const entry of entries) {
      const d = new Date(entry.createdAt);
      const key = d.toDateString();
      if (!groupByKey.has(key)) {
        const g = { dateObj: d, entries: [] };
        groupByKey.set(key, g);
        groups.push(g);
      }
      groupByKey.get(key).entries.push(entry);
    }
    // Within a day, read top-to-bottom in the order things happened.
    for (const g of groups) g.entries.sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    let prevDay = null;
    for (const g of groups) {
      if (prevDay) {
        const gapDays = Math.round((startOfDay(prevDay) - startOfDay(g.dateObj)) / 86400000);
        if (gapDays > 1) {
          const skipped = new Date(prevDay);
          skipped.setDate(skipped.getDate() - 1);
          const divider = document.createElement('p');
          divider.className = 'day-divider';
          divider.textContent = skipped.toLocaleDateString([], { weekday: 'long' });
          list.appendChild(divider);
        }
      }
      list.appendChild(buildDayGroup(g.dateObj, g.entries, photosMap));
      prevDay = g.dateObj;
    }
  }

  function updateSelectBar() {
    $('#select-count').textContent = `${selectedIds.size} selected`;
  }

  function setSelectMode(on) {
    selectMode = on;
    if (!on) selectedIds.clear();
    $('#select-bar').hidden = !on;
    updateSelectBar();
    renderTimeline();
  }

  // ---------------------------------------------------------------
  // Entry editor
  // ---------------------------------------------------------------
  let editingEntryId = null;
  let editorPhotos = []; // { id, blob, isNew }
  let removedPhotoIds = [];

  function renderEditorPhotoGrid() {
    editorUrls.revokeAll();
    const grid = $('#photo-grid');
    grid.innerHTML = '';
    for (const p of editorPhotos) {
      const thumb = document.createElement('div');
      thumb.className = 'photo-thumb';
      const img = document.createElement('img');
      img.src = editorUrls.track(URL.createObjectURL(p.blob));
      img.alt = '';
      thumb.appendChild(img);

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'photo-remove';
      removeBtn.textContent = '✕';
      removeBtn.setAttribute('aria-label', 'Remove photo');
      removeBtn.addEventListener('click', () => {
        if (!p.isNew) removedPhotoIds.push(p.id);
        editorPhotos = editorPhotos.filter((x) => x !== p);
        renderEditorPhotoGrid();
      });
      thumb.appendChild(removeBtn);
      grid.appendChild(thumb);
    }
  }

  async function openEntryEditor(entryId) {
    editingEntryId = entryId || null;
    editorPhotos = [];
    removedPhotoIds = [];

    $('#entry-text').value = '';
    $('#entry-date').textContent = formatDateLabel(new Date().toISOString());
    $('#btn-entry-delete').hidden = !editingEntryId;
    renderEditorPhotoGrid();

    // Show the view and focus the textarea *before* any `await` below —
    // see the matching comment in openNoteEditor() for why: focusing
    // after an awaited read can silently fail to raise iOS's keyboard.
    showView('entry');
    $('#entry-text').focus();

    if (editingEntryId) {
      const entry = await DB.getEntry(editingEntryId);
      const photos = await DB.getPhotosForEntry(editingEntryId);
      $('#entry-date').textContent = formatDateLabel(entry.createdAt);
      $('#entry-text').value = entry.text || '';
      editorPhotos = photos.map((p) => ({ id: p.id, blob: p.blob, isNew: false }));
      renderEditorPhotoGrid();
    }
  }

  function addFilesToEditor(fileList) {
    for (const file of fileList) {
      editorPhotos.push({ id: DB.uuid(), blob: file, isNew: true });
    }
    renderEditorPhotoGrid();
  }

  async function saveEntry() {
    const text = $('#entry-text').value.trim();

    if (!text && editorPhotos.length === 0) {
      alert('Add a bit of text or at least one photo before saving.');
      return;
    }

    const newBlobs = editorPhotos.filter((p) => p.isNew).map((p) => p.blob);

    if (editingEntryId) {
      for (const id of removedPhotoIds) await DB.deletePhoto(id);
      await DB.updateEntry(editingEntryId, { text }, newBlobs);
    } else {
      await DB.createEntry({ text, photoBlobs: newBlobs });
    }

    showView('timeline');
    renderTimeline();
  }

  async function deleteCurrentEntry() {
    if (!editingEntryId) return;
    if (!confirm('Delete this moment? This cannot be undone.')) return;
    await DB.deleteEntry(editingEntryId);
    showView('timeline');
    renderTimeline();
  }

  // ---------------------------------------------------------------
  // Settings view — just data management, no personalisation fields.
  // ---------------------------------------------------------------
  // ---- Minimal ZIP writer (no compression — photos are already compressed) ----
  // Memory-safe on purpose: each photo is read once to get its checksum, then released.
  // The finished archive is stitched together from Blob pieces, which the browser keeps
  // on disk, so it never exists as one giant string in memory (that crashed iOS before).
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function createZip() {
    const enc = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;
    const now = new Date();
    const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

    return {
      async add(name, data) {
        const blob = typeof data === 'string' ? new Blob([data]) : data;
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const crc = crc32(bytes);
        const nameBytes = enc.encode(name);
        const h = new DataView(new ArrayBuffer(30));
        h.setUint32(0, 0x04034b50, true);
        h.setUint16(4, 20, true);
        h.setUint16(6, 0x0800, true); // names are UTF-8
        h.setUint16(10, dosTime, true);
        h.setUint16(12, dosDate, true);
        h.setUint32(14, crc, true);
        h.setUint32(18, bytes.length, true);
        h.setUint32(22, bytes.length, true);
        h.setUint16(26, nameBytes.length, true);
        parts.push(h.buffer, nameBytes, blob);
        central.push({ nameBytes, crc, size: bytes.length, offset });
        offset += 30 + nameBytes.length + bytes.length;
      },
      finish() {
        const cdStart = offset;
        let cdSize = 0;
        for (const f of central) {
          const h = new DataView(new ArrayBuffer(46));
          h.setUint32(0, 0x02014b50, true);
          h.setUint16(4, 20, true);
          h.setUint16(6, 20, true);
          h.setUint16(8, 0x0800, true);
          h.setUint16(12, dosTime, true);
          h.setUint16(14, dosDate, true);
          h.setUint32(16, f.crc, true);
          h.setUint32(20, f.size, true);
          h.setUint32(24, f.size, true);
          h.setUint16(28, f.nameBytes.length, true);
          h.setUint32(42, f.offset, true);
          parts.push(h.buffer, f.nameBytes);
          cdSize += 46 + f.nameBytes.length;
        }
        if (cdStart + cdSize > 0xFFFFFFF0) throw new Error('Export is too large for a single ZIP (over 4 GB).');
        const end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054b50, true);
        end.setUint16(8, central.length, true);
        end.setUint16(10, central.length, true);
        end.setUint32(12, cdSize, true);
        end.setUint32(16, cdStart, true);
        parts.push(end.buffer);
        return new Blob(parts, { type: 'application/zip' });
      },
    };
  }

  const pad2 = (n) => String(n).padStart(2, '0');
  function stampFor(iso) {
    const d = new Date(iso);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}.${pad2(d.getMinutes())}`;
  }
  function safeName(s) {
    return String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().slice(0, 40);
  }
  function extFor(blob) {
    const t = (blob.type || '').toLowerCase();
    if (t.includes('jpeg') || t.includes('jpg')) return 'jpg';
    if (t.includes('png')) return 'png';
    if (t.includes('heic')) return 'heic';
    if (t.includes('webp')) return 'webp';
    if (t.includes('gif')) return 'gif';
    return 'img';
  }

  // ---- Word (.docx) builder ----
  // A .docx is just a ZIP of XML files, so we reuse createZip(). Photos are shrunk to
  // ~1400px JPEGs first so the document stays small enough for Word to open comfortably
  // (the full-size originals are in the ZIP export).
  const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

  const xmlEsc = (s) => String(s == null ? '' : s)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  function runsFor(text, rPr) {
    return String(text).split('\n').map((line, i) =>
      `${i ? '<w:r><w:br/></w:r>' : ''}<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${xmlEsc(line)}</w:t></w:r>`
    ).join('');
  }
  const para = (inner, pPr) => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${inner}</w:p>`;

  async function downscalePhoto(blob) {
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode(); // also applies the photo's EXIF rotation on iOS
      const w0 = img.naturalWidth, h0 = img.naturalHeight;
      if (!w0 || !h0) return null;
      const scale = Math.min(1, 1400 / Math.max(w0, h0));
      const w = Math.max(1, Math.round(w0 * scale));
      const h = Math.max(1, Math.round(h0 * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const out = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.82));
      canvas.width = canvas.height = 0; // release the pixel memory straight away
      return out ? { blob: out, w, h } : null;
    } catch {
      return null; // e.g. a format this browser can't decode; the original is still in the ZIP
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function imageXml(rid, n, cx, cy) {
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>` +
      `<wp:docPr id="${n}" name="Photo ${n}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
      `<pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="photo${n}.jpeg"/><pic:cNvPicPr/></pic:nvPicPr>` +
      `<pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
      `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
      `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  }

  function createDocx() {
    const zip = createZip();
    const body = [];
    const rels = [];
    let imgN = 0;
    const api = {
      heading(text, level) { body.push(para(runsFor(text), `<w:pStyle w:val="Heading${level}"/>`)); },
      meta(text) { body.push(para(runsFor(text, '<w:i/><w:color w:val="808080"/><w:sz w:val="18"/>'), '<w:keepNext/><w:spacing w:after="40"/>')); },
      text(t) { if (t) body.push(para(runsFor(t))); },
      async photo(blob, label) {
        const img = await downscalePhoto(blob);
        if (!img) {
          body.push(para(runsFor(`[photo could not be embedded: ${label}]`, '<w:i/><w:color w:val="808080"/>')));
          return;
        }
        imgN++;
        const name = `image${imgN}.jpeg`;
        await zip.add(`word/media/${name}`, img.blob);
        const rid = `rIdImg${imgN}`;
        rels.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${name}"/>`);
        // Treat pixels as 96 per inch, then fit inside 5.5in x 6in.
        const fit = Math.min(1, 5.5 / (img.w / 96), 6 / (img.h / 96));
        const cx = Math.round((img.w / 96) * fit * 914400);
        const cy = Math.round((img.h / 96) * fit * 914400);
        body.push(para(imageXml(rid, imgN, cx, cy), '<w:spacing w:after="160"/>'));
      },
      async finish() {
        const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
        const sect = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>';
        await zip.add('[Content_Types].xml', `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Default Extension="jpeg" ContentType="image/jpeg"/>' +
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
          '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>');
        await zip.add('_rels/.rels', `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
        await zip.add('word/_rels/document.xml.rels', `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
          `${rels.join('')}</Relationships>`);
        const style = (id, name, sz, before) =>
          `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/>` +
          `<w:pPr><w:keepNext/><w:spacing w:before="${before}" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="${sz}"/></w:rPr></w:style>`;
        await zip.add('word/styles.xml', `${XML_HEAD}<w:styles ${W}>` +
          '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia" w:cs="Georgia"/><w:sz w:val="22"/></w:rPr></w:rPrDefault>' +
          '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
          '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
          style('Heading1', 'heading 1', 36, 360) + style('Heading2', 'heading 2', 28, 320) + style('Heading3', 'heading 3', 24, 240) +
          '</w:styles>');
        await zip.add('word/document.xml', `${XML_HEAD}<w:document ${W} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
          'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
          `xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body.join('')}${sect}</w:body></w:document>`);
        return zip.finish();
      },
    };
    return api;
  }

  // The built export files wait here so the "tap to save" button can use them.
  let pendingExportFiles = null;

  // Hands the finished files to the user. iPhone Safari (especially the installed
  // home-screen app) silently ignores hidden download links, so we prefer the native
  // share sheet ("Save to Files", AirDrop, Mail...) and only fall back to links.
  async function deliverExportFiles(files) {
    if (navigator.canShare && navigator.canShare({ files })) {
      try {
        await navigator.share({ files, title: 'Kids Journal export' });
        xlog('share sheet closed');
        return true;
      } catch (err) {
        if (err && err.name === 'AbortError') return true; // user closed the sheet on purpose
        xlog('share refused: ' + (err && err.name));
        return false; // e.g. NotAllowedError: the tap was too long ago — needs a fresh tap
      }
    }
    // No file sharing (e.g. desktop browsers): classic download links.
    for (const file of files) {
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      await new Promise((r) => setTimeout(r, 400));
    }
    return true;
  }

  // Flight recorder: every export step is saved to storage immediately, so if iOS kills
  // the page mid-export we can still see how far it got on the next launch.
  const XLOG_KEY = 'kj_export_log';
  let xlogStart = 0;
  function xlog(msg) {
    try {
      const lines = JSON.parse(localStorage.getItem(XLOG_KEY) || '[]');
      lines.push(`${Math.round(performance.now() - xlogStart)}ms ${msg}`);
      localStorage.setItem(XLOG_KEY, JSON.stringify(lines.slice(-60)));
    } catch { /* logging must never break the export */ }
  }
  function reportInterruptedExport() {
    try {
      const lines = JSON.parse(localStorage.getItem(XLOG_KEY) || '[]');
      if (!lines.length) return;
      localStorage.removeItem(XLOG_KEY);
      const last = lines[lines.length - 1];
      if (/ (DONE|ERROR)/.test(last)) return;
      alert('The last export was interrupted (the app was closed by iOS). Please screenshot this and send it to Claude:\n\n' + lines.slice(-12).join('\n'));
    } catch { /* ignore */ }
  }
  const tick = () => new Promise((r) => setTimeout(r, 0)); // let the screen repaint

  async function exportAllData() {
    const label = $('#btn-export span');
    const original = label.textContent;
    label.textContent = 'Preparing export…';
    xlogStart = performance.now();
    localStorage.removeItem(XLOG_KEY);
    xlog('start');
    try {
      await buildAndDeliverExport();
      xlog('DONE');
    } catch (err) {
      xlog('ERROR ' + (err && err.name) + ': ' + (err && err.message));
      alert('Sorry, the export failed: ' + (err && err.message ? err.message : err));
    } finally {
      label.textContent = original;
    }
  }

  async function buildAndDeliverExport() {
    $('#export-ready').hidden = true;
    const label = $('#btn-export span');
    // Entries/notes are small; photos are fetched one moment at a time below so we
    // never hold all of them in memory together.
    const entries = (await DB.getAllEntries()).slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const notes = (await DB.getAllNotes()).slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const total = entries.length + notes.length;
    xlog(`loaded ${entries.length} moments, ${notes.length} notes`);
    const zip = createZip();
    const doc = createDocx();
    const journal = [];
    let done = 0;
    const used = new Set();
    const folderFor = (kind, stamp, extra) => {
      let base = `${kind}/${stamp}${extra ? ' ' + extra : ''}`;
      let name = base, i = 2;
      while (used.has(name)) name = `${base} (${i++})`;
      used.add(name);
      return name;
    };
    const longDate = (iso) => new Date(iso).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const timeOf = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

    doc.heading('Kids Journal', 1);
    doc.meta(`Exported ${longDate(new Date().toISOString())}`);
    let lastDay = '';

    for (const entry of entries) {
      const folder = folderFor('Moments', stampFor(entry.createdAt));
      xlog(`moment ${done + 1}/${total}: reading photos`);
      const photos = (await DB.getPhotosForEntry(entry.id)).sort((x, y) => (x.createdAt || 0) - (y.createdAt || 0));
      const dayKey = new Date(entry.createdAt).toDateString();
      if (dayKey !== lastDay) { doc.heading(longDate(entry.createdAt), 2); lastDay = dayKey; }
      doc.meta(timeOf(entry.createdAt));
      doc.text(entry.text);
      const names = [];
      let n = 1;
      for (const p of photos) {
        const fname = `photo-${n++}.${extFor(p.blob)}`;
        xlog(`  photo ${p.blob.size} bytes ${p.blob.type}`);
        await zip.add(`${folder}/${fname}`, p.blob);
        await doc.photo(p.blob, fname);
        names.push(fname);
      }
      await zip.add(`${folder}/moment.txt`, `${stampFor(entry.createdAt)}\n\n${entry.text || ''}\n`);
      journal.push(`— ${stampFor(entry.createdAt)}${entry.migrated ? ' (migrated)' : ''}\n${entry.text || '(photo only)'}${names.length ? `\n[photos: ${folder}/ — ${names.join(', ')}]` : ''}\n`);
      label.textContent = `Preparing export… ${++done}/${total}`;
      await tick();
    }

    xlog('moments done');
    const noteLines = [];
    if (notes.length) doc.heading('Notes', 1);
    for (const note of notes) {
      const folder = folderFor('Notes', stampFor(note.createdAt), safeName(note.title));
      const photos = (await DB.getPhotosForNote(note.id)).sort((x, y) => (x.createdAt || 0) - (y.createdAt || 0));
      doc.heading(note.title || '(untitled)', 3);
      doc.meta(`${longDate(note.createdAt)}, ${timeOf(note.createdAt)}`);
      doc.text(note.text);
      const names = [];
      let n = 1;
      for (const p of photos) {
        const fname = `photo-${n++}.${extFor(p.blob)}`;
        await zip.add(`${folder}/${fname}`, p.blob);
        await doc.photo(p.blob, fname);
        names.push(fname);
      }
      const body = `${note.title || '(untitled)'}\n${stampFor(note.createdAt)}\n\n${note.text || ''}\n`;
      await zip.add(`${folder}/note.txt`, body);
      noteLines.push(`— ${note.title || '(untitled)'} (${stampFor(note.createdAt)})\n${note.text || ''}${names.length ? `\n[photos: ${folder}/ — ${names.join(', ')}]` : ''}\n`);
      label.textContent = `Preparing export… ${++done}/${total}`;
      await tick();
    }

    xlog('notes done');
    await zip.add('journal.txt', `KIDS JOURNAL — exported ${stampFor(new Date().toISOString())}\n\nMOMENTS\n\n${journal.join('\n')}\n${noteLines.length ? `\nNOTES\n\n${noteLines.join('\n')}\n` : ''}`);
    await zip.add('tasks.json', JSON.stringify(tasks, null, 2));

    const day = new Date().toISOString().slice(0, 10);
    const zipFile = new File([zip.finish()], `kids-journal-export-${day}.zip`, { type: 'application/zip' });
    const docxFile = new File([await doc.finish()], `kids-journal-${day}.docx`, { type: DOCX_MIME });
    xlog(`built docx ${docxFile.size} bytes, zip ${zipFile.size} bytes; opening share sheet`);
    const files = [docxFile, zipFile];

    // Try straight away; if Safari refuses (the original tap has expired while we
    // built the files), show a button so the user's next tap can do it.
    const delivered = await deliverExportFiles(files);
    if (!delivered) {
      pendingExportFiles = files;
      $('#export-ready').hidden = false;
    }
  }

  async function savePendingExport() {
    if (!pendingExportFiles) return;
    const ok = await deliverExportFiles(pendingExportFiles);
    if (ok) {
      pendingExportFiles = null;
      $('#export-ready').hidden = true;
    } else {
      alert('Your browser would not open the save/share sheet. Try opening Kids Journal in Safari rather than the home-screen icon, then export again.');
    }
  }

  async function clearAllData() {
    if (!confirm('Delete ALL moments, notes, photos, and tasks on this device? This cannot be undone.')) return;
    if (!confirm('Are you absolutely sure? There is no way to recover this data afterwards.')) return;
    await DB.clearAll();
    tasks = [];
    saveTasks();
    showView('timeline');
    renderTimeline();
  }

  // ---------------------------------------------------------------
  // Migrate view — select entries, produce a plain-text block the user
  // can paste into any AI chat themselves, then mark them as migrated.
  // ---------------------------------------------------------------
  const migrateSelectedIds = new Set();
  let migrateEntriesCache = [];

  async function openMigrate(preselectedIds) {
    migrateSelectedIds.clear();
    if (preselectedIds) preselectedIds.forEach((id) => migrateSelectedIds.add(id));
    $('#migrate-picker').hidden = false;
    $('#migrate-result').hidden = true;
    await renderMigrateList();
    showView('migrate');
  }

  function buildMigrateRow(entry) {
    const row = document.createElement('label');
    row.className = 'migrate-row';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = migrateSelectedIds.has(entry.id);
    cb.addEventListener('change', () => {
      if (cb.checked) migrateSelectedIds.add(entry.id); else migrateSelectedIds.delete(entry.id);
      updateMigrateCount();
    });
    row.appendChild(cb);

    const body = document.createElement('div');
    body.className = 'migrate-row-body';
    const date = document.createElement('div');
    date.className = 'migrate-row-date';
    date.textContent = formatDateLabel(entry.createdAt);
    body.appendChild(date);
    if (entry.text) {
      const text = document.createElement('p');
      text.className = 'migrate-row-text';
      text.textContent = entry.text;
      body.appendChild(text);
    }
    row.appendChild(body);
    return row;
  }

  async function renderMigrateList() {
    const all = await DB.getAllEntries();
    migrateEntriesCache = all.filter((e) => !e.migrated);

    const list = $('#migrate-list');
    list.innerHTML = '';
    $('#migrate-empty').hidden = migrateEntriesCache.length !== 0;

    for (const entry of migrateEntriesCache) list.appendChild(buildMigrateRow(entry));
    updateMigrateCount();
  }

  function updateMigrateCount() {
    $('#migrate-selected-count').textContent = migrateSelectedIds.size;
  }

  function buildMigrateText() {
    const selected = migrateEntriesCache
      .filter((e) => migrateSelectedIds.has(e.id))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)); // oldest first reads as a narrative

    const lines = [];
    lines.push(
      'Here are some quick notes I jotted down about my kids. Please combine them into one warm, ' +
      'well-written journal entry in my voice, in chronological order:'
    );
    lines.push('');
    for (const entry of selected) {
      const d = new Date(entry.createdAt);
      const dateStr = d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
      lines.push(`— ${dateStr}`);
      lines.push(entry.text || '(no text, photo only)');
      lines.push('');
    }
    return lines.join('\n').trim();
  }

  function showMigrateResult() {
    if (migrateSelectedIds.size === 0) {
      alert('Select at least one moment first.');
      return;
    }
    $('#migrate-output').value = buildMigrateText();
    $('#migrate-picker').hidden = true;
    $('#migrate-result').hidden = false;
  }

  async function copyMigrateOutput() {
    const text = $('#migrate-output').value;
    try {
      await navigator.clipboard.writeText(text);
      flashButton('#btn-copy-output', 'Copied!');
    } catch {
      // Older Safari fallback: select the text so the user can copy manually.
      const ta = $('#migrate-output');
      ta.focus();
      ta.select();
      alert('Could not auto-copy — the text is selected, so use Copy from the menu that appears.');
    }
  }

  function flashButton(sel, msg) {
    const btn = $(sel);
    const original = btn.textContent;
    btn.textContent = msg;
    setTimeout(() => (btn.textContent = original), 1500);
  }

  async function shareMigrateOutput() {
    const text = $('#migrate-output').value;
    if (navigator.share) {
      try {
        await navigator.share({ text });
      } catch {
        /* user cancelled the share sheet — nothing to do */
      }
    } else {
      alert('Sharing is not supported in this browser — use Copy to Clipboard instead.');
    }
  }

  async function markSelectedMigrated() {
    await DB.markMigrated(Array.from(migrateSelectedIds));
    showView('timeline');
    renderTimeline();
  }

  // ---------------------------------------------------------------
  // Tasks — a simple always-editable checklist. Kept in localStorage
  // rather than IndexedDB: there are no photos here, so a plain JSON
  // array is plenty and avoids all the async ceremony. Supports
  // touch-based drag reordering, since native HTML5 drag-and-drop
  // doesn't work reliably on iOS Safari.
  // ---------------------------------------------------------------
  const TASKS_KEY = 'kidsJournalTasks';

  function loadTasks() {
    try {
      return JSON.parse(localStorage.getItem(TASKS_KEY)) || [];
    } catch {
      return [];
    }
  }
  function saveTasks() {
    localStorage.setItem(TASKS_KEY, JSON.stringify(tasks));
  }
  let tasks = loadTasks();
  let dragState = null;

  // "Do Today" shortlist: a task is on it when task.todayDate equals today's
  // local date. Storing the date (not just true/false) means yesterday's picks
  // quietly drop back into the normal list, so each day starts with a fresh
  // shortlist. Older tasks without the field are simply "not today".
  const localDateKey = () => {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  };
  const isTodayTask = (t) => t.todayDate === localDateKey();

  let taskSelectMode = false;
  const selectedTaskIds = new Set();

  function updateTaskSelectBar() {
    $('#task-select-count').textContent = `${selectedTaskIds.size} selected`;
  }

  function setTaskSelectMode(on) {
    taskSelectMode = on;
    selectedTaskIds.clear();
    $('#task-select-bar').hidden = !on;
    $('#btn-task-select').hidden = on;
    updateTaskSelectBar();
    renderTasks();
  }

  function applyTodayToSelection(makeToday) {
    if (selectedTaskIds.size === 0) { setTaskSelectMode(false); return; }
    for (const t of tasks) {
      if (!selectedTaskIds.has(t.id)) continue;
      if (makeToday) t.todayDate = localDateKey();
      else delete t.todayDate;
    }
    saveTasks();
    setTaskSelectMode(false);
  }

  function buildTaskRow(task) {
    const row = document.createElement('div');
    row.className = 'task-row' + (task.done ? ' done' : '') + (isTodayTask(task) ? ' today' : '') + (taskSelectMode ? ' selecting' : '');
    row.dataset.id = task.id;

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    if (taskSelectMode) {
      // While picking, the checkbox means "selected" rather than "done".
      checkbox.checked = selectedTaskIds.has(task.id);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) selectedTaskIds.add(task.id); else selectedTaskIds.delete(task.id);
        updateTaskSelectBar();
      });
      row.addEventListener('click', (e) => {
        if (e.target === checkbox) return;
        checkbox.checked = !checkbox.checked;
        checkbox.dispatchEvent(new Event('change'));
      });
    } else {
      checkbox.checked = task.done;
      checkbox.addEventListener('change', () => {
        task.done = checkbox.checked;
        saveTasks();
        row.classList.toggle('done', task.done);
        updateClearCompletedVisibility();
        updateTodaySummary();
      });
    }
    row.appendChild(checkbox);

    const text = document.createElement('input');
    text.type = 'text';
    text.readOnly = taskSelectMode;
    text.value = task.text;
    text.addEventListener('input', () => {
      task.text = text.value;
      saveTasks();
    });
    row.appendChild(text);

    const handle = document.createElement('div');
    handle.className = 'task-drag-handle';
    handle.textContent = '⠿';
    handle.addEventListener('pointerdown', (e) => startTaskDrag(e, row));
    row.appendChild(handle);

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'task-delete';
    del.textContent = '✕';
    del.setAttribute('aria-label', 'Delete task');
    del.addEventListener('click', () => {
      tasks = tasks.filter((t) => t.id !== task.id);
      saveTasks();
      renderTasks();
    });
    row.appendChild(del);

    return row;
  }

  function renderTasks() {
    const list = $('#task-list');
    list.innerHTML = '';
    $('#task-empty').hidden = tasks.length !== 0;
    // Do Today tasks first. Array.sort is stable, so everything keeps its own
    // order within each group (and the underlying saved order is untouched).
    const ordered = tasks.slice().sort((a, b) => (isTodayTask(b) ? 1 : 0) - (isTodayTask(a) ? 1 : 0));
    for (const task of ordered) list.appendChild(buildTaskRow(task));
    updateClearCompletedVisibility();
    updateTodaySummary();
  }

  function updateTodaySummary() {
    const today = tasks.filter(isTodayTask);
    const el = $('#task-today-summary');
    el.textContent = today.length ? `Do Today: ${today.filter((t) => t.done).length} of ${today.length} done` : '';
  }

  function updateClearCompletedVisibility() {
    $('#btn-clear-completed').hidden = !tasks.some((t) => t.done);
  }

  function addTask(text) {
    // New tasks go to the top, so the one you just dictated is right
    // there in front of you as you keep going.
    tasks.unshift({ id: DB.uuid(), text, done: false });
    saveTasks();
    renderTasks();
  }

  function clearCompletedTasks() {
    tasks = tasks.filter((t) => !t.done);
    saveTasks();
    renderTasks();
  }

  // Drag reordering: the dragged row's on-screen position is driven purely
  // by the pointer (translateY relative to its own natural, untransformed
  // offsetTop), while neighbours are swapped in the DOM live as the
  // dragged row's center crosses their center. Because the transform is
  // always recomputed as (desired position − current natural position),
  // it stays visually continuous across swaps with no manual jump
  // correction needed.
  function startTaskDrag(e, row) {
    e.preventDefault();
    const list = $('#task-list');
    const listRect = list.getBoundingClientRect();
    dragState = {
      row,
      grabOffset: e.clientY - (listRect.top + row.offsetTop),
      listTop: listRect.top,
      pointerId: e.pointerId,
    };
    row.classList.add('dragging');
    row.style.position = 'relative';
    row.setPointerCapture(e.pointerId);
    row.addEventListener('pointermove', onTaskDragMove);
    row.addEventListener('pointerup', endTaskDrag);
    row.addEventListener('pointercancel', endTaskDrag);
  }

  function onTaskDragMove(e) {
    if (!dragState) return;
    const { row, grabOffset, listTop } = dragState;
    const desiredTop = e.clientY - grabOffset - listTop;

    const list = $('#task-list');
    const rows = Array.from(list.children);
    const index = rows.indexOf(row);
    const draggedCenter = desiredTop + row.offsetHeight / 2;

    const prev = rows[index - 1];
    const next = rows[index + 1];
    if (prev && draggedCenter < prev.offsetTop + prev.offsetHeight / 2) {
      list.insertBefore(row, prev);
    } else if (next && draggedCenter > next.offsetTop + next.offsetHeight / 2) {
      list.insertBefore(next, row);
    }

    row.style.transform = `translateY(${desiredTop - row.offsetTop}px)`;
  }

  function endTaskDrag() {
    if (!dragState) return;
    const { row, pointerId } = dragState;
    row.releasePointerCapture(pointerId);
    row.removeEventListener('pointermove', onTaskDragMove);
    row.removeEventListener('pointerup', endTaskDrag);
    row.removeEventListener('pointercancel', endTaskDrag);
    row.classList.remove('dragging');
    row.style.transform = '';
    row.style.position = '';
    dragState = null;

    // Persist the on-screen order back into the tasks array.
    const ids = Array.from($('#task-list').children).map((r) => r.dataset.id);
    tasks.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    saveTasks();
  }

  // ---------------------------------------------------------------
  // Notes — quick colour-tagged jottings (ideas, names, anything you want
  // to note down and delete again easily). A flat list, no day-grouping,
  // no migrate flow — just create/edit/delete. Photos reuse the same
  // IndexedDB pattern as journal entries, just in their own stores.
  // ---------------------------------------------------------------
  const NOTE_COLORS = ['rose', 'sage', 'gold', 'slate', 'terracotta'];

  function buildNoteRow(note, photos) {
    const row = document.createElement('div');
    row.className = 'note-row';
    row.dataset.id = note.id;
    if (note.color) row.style.setProperty('--note-color', `var(--note-${note.color})`);

    const date = document.createElement('span');
    date.className = 'note-row-date';
    date.textContent = formatNoteDate(note.createdAt);
    row.appendChild(date);

    const title = document.createElement('p');
    title.className = 'note-row-title';
    title.textContent = note.title || '(untitled)';
    row.appendChild(title);

    if (note.text) {
      const text = document.createElement('p');
      text.className = 'note-row-text';
      text.textContent = note.text;
      row.appendChild(text);
    }

    if (photos.length) {
      const photoRow = document.createElement('div');
      photoRow.className = 'note-row-photos';
      for (const p of photos) {
        const img = document.createElement('img');
        img.src = notesListUrls.track(URL.createObjectURL(p.blob));
        img.alt = '';
        photoRow.appendChild(img);
      }
      row.appendChild(photoRow);
    }

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'note-delete';
    del.textContent = '✕';
    del.setAttribute('aria-label', 'Delete note');
    del.addEventListener('click', async (e) => {
      e.stopPropagation();
      await DB.deleteNote(note.id);
      renderNotesList();
    });
    row.appendChild(del);

    row.addEventListener('click', () => openNoteEditor(note.id));
    return row;
  }

  async function renderNotesList() {
    const notes = await DB.getAllNotes();
    const photosMap = await DB.getAllNotePhotosGrouped();
    notesListUrls.revokeAll();

    const list = $('#notes-list');
    list.innerHTML = '';
    $('#notes-empty').hidden = notes.length !== 0;
    for (const note of notes) list.appendChild(buildNoteRow(note, photosMap.get(note.id) || []));
  }

  let editingNoteId = null;
  let editorNotePhotos = []; // { id, blob, isNew }
  let removedNotePhotoIds = [];
  let selectedNoteColor = null;

  function renderNoteColorSwatches() {
    const row = $('#note-color-row');
    row.innerHTML = '';

    const noneBtn = document.createElement('button');
    noneBtn.type = 'button';
    noneBtn.className = 'color-swatch none' + (selectedNoteColor === null ? ' selected' : '');
    noneBtn.setAttribute('aria-label', 'No colour');
    noneBtn.addEventListener('click', () => { selectedNoteColor = null; renderNoteColorSwatches(); });
    row.appendChild(noneBtn);

    for (const color of NOTE_COLORS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'color-swatch' + (selectedNoteColor === color ? ' selected' : '');
      btn.style.setProperty('--swatch-color', `var(--note-${color})`);
      btn.setAttribute('aria-label', color);
      btn.addEventListener('click', () => { selectedNoteColor = color; renderNoteColorSwatches(); });
      row.appendChild(btn);
    }
  }

  function renderNoteEditorPhotoGrid() {
    noteEditorUrls.revokeAll();
    const grid = $('#note-photo-grid');
    grid.innerHTML = '';
    for (const p of editorNotePhotos) {
      const thumb = document.createElement('div');
      thumb.className = 'photo-thumb';
      const img = document.createElement('img');
      img.src = noteEditorUrls.track(URL.createObjectURL(p.blob));
      img.alt = '';
      thumb.appendChild(img);

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'photo-remove';
      removeBtn.textContent = '✕';
      removeBtn.setAttribute('aria-label', 'Remove photo');
      removeBtn.addEventListener('click', () => {
        if (!p.isNew) removedNotePhotoIds.push(p.id);
        editorNotePhotos = editorNotePhotos.filter((x) => x !== p);
        renderNoteEditorPhotoGrid();
      });
      thumb.appendChild(removeBtn);
      grid.appendChild(thumb);
    }
  }

  async function openNoteEditor(noteId) {
    editingNoteId = noteId || null;
    editorNotePhotos = [];
    removedNotePhotoIds = [];
    selectedNoteColor = null;

    $('#note-title').value = '';
    $('#note-text').value = '';
    $('#note-date').textContent = formatDateLabel(new Date().toISOString());
    $('#btn-note-delete').hidden = !editingNoteId;
    renderNoteColorSwatches();
    renderNoteEditorPhotoGrid();

    // Show the view and focus the title *before* any `await` below. iOS
    // Safari only reliably raises the keyboard (and its dictation mic) for
    // a focus() call made within the original tap's call stack — once
    // execution resumes after an awaited IndexedDB read, even a fast one,
    // the keyboard can silently fail to appear. So we focus first, then
    // fill in the loaded note's details a moment later.
    showView('note-editor');
    $('#note-title').focus();

    if (editingNoteId) {
      const note = await DB.getNote(editingNoteId);
      const photos = await DB.getPhotosForNote(editingNoteId);
      $('#note-date').textContent = formatDateLabel(note.createdAt);
      $('#note-title').value = note.title || '';
      $('#note-text').value = note.text || '';
      selectedNoteColor = note.color || null;
      editorNotePhotos = photos.map((p) => ({ id: p.id, blob: p.blob, isNew: false }));
      renderNoteColorSwatches();
      renderNoteEditorPhotoGrid();
    }
  }

  function addFilesToNoteEditor(fileList) {
    for (const file of fileList) {
      editorNotePhotos.push({ id: DB.uuid(), blob: file, isNew: true });
    }
    renderNoteEditorPhotoGrid();
  }

  async function saveNote() {
    const title = $('#note-title').value.trim();
    const text = $('#note-text').value.trim();

    if (!title && !text && editorNotePhotos.length === 0) {
      alert('Add a title, some text, or a photo before saving.');
      return;
    }

    const newBlobs = editorNotePhotos.filter((p) => p.isNew).map((p) => p.blob);

    if (editingNoteId) {
      for (const id of removedNotePhotoIds) await DB.deleteNotePhoto(id);
      await DB.updateNote(editingNoteId, { title, text, color: selectedNoteColor }, newBlobs);
    } else {
      await DB.createNote({ title, text, color: selectedNoteColor, photoBlobs: newBlobs });
    }

    showView('notes');
    renderNotesList();
  }

  async function deleteCurrentNote() {
    if (!editingNoteId) return;
    if (!confirm('Delete this note? This cannot be undone.')) return;
    await DB.deleteNote(editingNoteId);
    showView('notes');
    renderNotesList();
  }

  // ---------------------------------------------------------------
  // Wire up all event listeners
  // ---------------------------------------------------------------
  function init() {
    // The mic button is context-sensitive: a new journal moment from the
    // Timeline, or just focusing the add-task field while on Tasks.
    $('#btn-new-dictate').addEventListener('click', () => {
      if (currentView === 'tasks') {
        $('#task-input').focus();
      } else if (currentView === 'notes') {
        openNoteEditor(null);
      } else {
        openEntryEditor(null);
      }
    });
    $('#btn-settings').addEventListener('click', () => showView('settings'));

    $('#btn-nav-left').addEventListener('click', () => goToHomeView($('#btn-nav-left').dataset.view));
    $('#btn-nav-right').addEventListener('click', () => goToHomeView($('#btn-nav-right').dataset.view));

    $('#btn-note-back').addEventListener('click', () => { showView('notes'); renderNotesList(); });
    $('#btn-save-note').addEventListener('click', saveNote);
    $('#btn-note-delete').addEventListener('click', deleteCurrentNote);
    $('#btn-note-add-camera').addEventListener('click', () => $('#note-input-camera').click());
    $('#btn-note-add-library').addEventListener('click', () => $('#note-input-library').click());
    $('#note-input-camera').addEventListener('change', (e) => { addFilesToNoteEditor(e.target.files); e.target.value = ''; });
    $('#note-input-library').addEventListener('change', (e) => { addFilesToNoteEditor(e.target.files); e.target.value = ''; });

    $('#btn-open-select').addEventListener('click', () => {
      showView('timeline');
      setSelectMode(true);
    });
    $('#btn-select-cancel').addEventListener('click', () => setSelectMode(false));
    $('#btn-select-migrate').addEventListener('click', () => {
      const ids = Array.from(selectedIds);
      setSelectMode(false);
      openMigrate(ids);
    });

    $('#btn-task-mic').addEventListener('click', () => $('#task-input').focus());
    $('#task-input').addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const input = $('#task-input');
      const value = input.value.trim();
      if (value) addTask(value);
      input.value = '';
      input.focus();
    });
    $('#btn-clear-completed').addEventListener('click', clearCompletedTasks);
    $('#btn-task-select').addEventListener('click', () => setTaskSelectMode(true));
    $('#btn-task-select-cancel').addEventListener('click', () => setTaskSelectMode(false));
    $('#btn-task-today').addEventListener('click', () => applyTodayToSelection(true));
    $('#btn-task-untoday').addEventListener('click', () => applyTodayToSelection(false));

    $('#btn-entry-back').addEventListener('click', () => { showView('timeline'); renderTimeline(); });
    $('#btn-save-entry').addEventListener('click', saveEntry);
    $('#btn-entry-delete').addEventListener('click', deleteCurrentEntry);

    $('#btn-add-camera').addEventListener('click', () => $('#input-camera').click());
    $('#btn-add-library').addEventListener('click', () => $('#input-library').click());
    $('#input-camera').addEventListener('change', (e) => { addFilesToEditor(e.target.files); e.target.value = ''; });
    $('#input-library').addEventListener('change', (e) => { addFilesToEditor(e.target.files); e.target.value = ''; });

    $('#btn-settings-back').addEventListener('click', () => showView('timeline'));
    $('#btn-export').addEventListener('click', exportAllData);
    $('#btn-export-save').addEventListener('click', savePendingExport);
    $('#btn-clear-data').addEventListener('click', clearAllData);

    $('#btn-migrate-back').addEventListener('click', () => { showView('timeline'); renderTimeline(); });
    $('#btn-quick-7days').addEventListener('click', () => {
      const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
      migrateSelectedIds.clear();
      migrateEntriesCache.forEach((e) => { if (new Date(e.createdAt).getTime() >= cutoff) migrateSelectedIds.add(e.id); });
      renderMigrateList();
    });
    $('#btn-quick-all').addEventListener('click', () => {
      migrateSelectedIds.clear();
      migrateEntriesCache.forEach((e) => migrateSelectedIds.add(e.id));
      renderMigrateList();
    });
    $('#btn-summarise').addEventListener('click', showMigrateResult);
    $('#btn-copy-output').addEventListener('click', copyMigrateOutput);
    $('#btn-share-output').addEventListener('click', shareMigrateOutput);
    $('#btn-mark-migrated').addEventListener('click', markSelectedMigrated);
    $('#btn-migrate-cancel-result').addEventListener('click', () => {
      $('#migrate-result').hidden = true;
      $('#migrate-picker').hidden = false;
    });

    renderTimeline();
    updateBottomBarNav();
    reportInterruptedExport();
    // Keep in step with CACHE_NAME in sw.js: shows which build of the app is running.
    $('#app-version').textContent = 'Version 15';

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => { /* offline caching just won't be available */ });
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
