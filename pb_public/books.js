// Read-Aloud, Phase 1: adding a book (PDF or text), checking its chapters, and looking after saved books.
// The file is read inside this browser. Nothing is sent to the server until the teacher presses Save.
// app.js gives this file its helpers (window.RA) and calls Books.acts / Books.forms for the buttons and forms below.
(function () {
  const ui = () => window.RA;
  const num = n => Number(n || 0).toLocaleString();
  const MAX_FILE_MB = 80;
  const MIN_WORDS = 100;

  // Each chapter is one passage. The teacher may say what chapter headings start with, for books where the automatic search misses them.
  function settingsHtml(p, settings) {
    const { esc } = ui();
    const how = !settings.hasLayout ? '' :
      '<label for="' + p + 'method">How to split the book</label><select id="' + p + 'method">' +
      '<option value="parts"' + (settings.method === 'parts' ? ' selected' : '') + '>One passage for each Part (from the contents list and the blank divider pages)</option>' +
      '<option value="chapters"' + (settings.method === 'chapters' ? ' selected' : '') + '>One passage for each chapter in the contents list (shorter)</option>' +
      '<option value="auto"' + (settings.method === 'auto' ? ' selected' : '') + '>Search the text for chapter headings instead</option></select>';
    return how + '<label for="' + p + 'marker">Chapter headings start with (optional)</label><input id="' + p + 'marker" type="text" maxlength="40" placeholder="Chapter" value="' + esc(settings.marker) + '">' +
      '<p class="muted">Leave this empty to find chapters automatically (Chapter 1, Part 1, Day 1 with numbers or words, and so on). If your book marks chapters some other way (for example \'Day\' or \'***\'), type how each heading starts.</p>';
  }
  function readSettings(p) {
    const { val } = ui();
    const pick = document.getElementById(p + 'method');
    return { target: 0, marker: val('#' + p + 'marker').trim(), method: pick ? pick.value : undefined, hasLayout: !!pick };
  }

  let draft = null;                                   // the book being checked, before it is saved
  let saved = { id: '', editing: '' };                // the saved book on screen, and the passage being edited

  const clean = text => String(text || '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/).map(p => p.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n\n');
  const paragraphs = text => text.split('\n\n').map(p => '<p>' + ui().esc(p) + '</p>').join('');
  // The paragraphs of a chapter. In the review screen there is a button between two paragraphs to start a new chapter there.
  const paragraphsWithCuts = (text, ci, pi) => text.split('\n\n').map((p, k) => (k ? '<button class="link" data-act="bsplitat" data-c="' + ci + '" data-p="' + pi + '" data-k="' + k + '">✂ New chapter starts here</button>' : '') + '<p>' + ui().esc(p) + '</p>').join('');
  const preview = text => ui().esc(text.length > 150 ? text.slice(0, 150).replace(/\s+\S*$/, '') + '…' : text);
  const keepScroll = async fn => { const y = window.scrollY; await fn(); window.scrollTo(0, y); };

  /* ---------- the list on the teacher's home page ---------- */

  function listHtml(books) {
    const { esc } = ui();
    return '<h2>My books</h2><div class="card">' +
      (books.length ? '<table><thead><tr><th>Book</th><th>Chapters</th><th>Words</th><th></th></tr></thead><tbody>' +
        books.map(b => '<tr><td><strong>' + esc(b.title) + '</strong>' + (b.author ? '<br><span class="muted">' + esc(b.author) + '</span>' : '') + '</td><td>' + b.chapters + '</td><td>' + num(b.words) +
          '</td><td><button data-act="openbook" data-id="' + b.id + '">Open</button></td></tr>').join('') + '</tbody></table>'
        : '<p>No books yet.</p>') +
      '<p><button data-act="addbook">Add a book</button></p>' +
      '<p class="muted">Only add books you have the right to use in class. Students only ever receive the passage you release, never the whole book.</p></div>';
  }

  /* ---------- adding a book ---------- */

  function viewImport(message) {
    const { page, top, esc } = ui();
    page(top('', '<button class="secondary" data-act="home">Back</button>') + '<h1>Add a book</h1>' +
      '<p class="muted">Choose a PDF or text file, or paste the text. It is read here in your browser. Nothing is saved until you check the chapters and press Save.</p>' +
      '<form id="bookfile" class="card">' +
      '<label for="bfile">PDF or text file</label><input id="bfile" type="file" accept=".pdf,.txt,application/pdf,text/plain">' +
      '<label for="btext">Or paste the text</label><textarea id="btext" placeholder="Paste the text of the book here"></textarea>' +
      '<label for="btitle">Title</label><input id="btitle" type="text" maxlength="120">' +
      '<label for="bauthor">Author (optional)</label><input id="bauthor" type="text" maxlength="100">' +
      '<label for="bsource">Where it came from (optional, for your own notes)</label><input id="bsource" type="text" maxlength="200">' +
      settingsHtml('b', { target: 0, marker: '' }) +
      '<div id="aislot"></div>' +
      '<div class="msg">' + (message ? '<div class="error" role="alert">' + esc(message) + '</div>' : '') + '</div>' +
      '<p id="progress" class="muted" aria-live="polite"></p>' +
      '<p><button type="submit">Read the book</button></p></form>' +
      '<div class="notice">Scanned books (pictures of pages) are read by the server, which takes a few minutes. A PDF with selectable text, or a text file, is much faster. A scan is only as good as its pages: crooked or faint pages may have mistakes to fix on the next screen.</div>');
    // Offer the AI clean-up only when this server has it switched on.
    Net.call('apiTeacherAiReady').then(r => {
      const slot = document.getElementById('aislot');
      if (r && r.ready && slot) {
        slot.innerHTML = '<label class="check"><input type="checkbox" id="bchap" checked> Find chapters and parts with AI</label>' +
          '<p class="muted">Sends only the first few words of each paragraph (not the book) to the Claude AI, which says where each chapter or part starts. Falls back to the built-in search if it fails.</p>' +
          '<label for="bscan">If the PDF is pictures of pages (a scan)</label>' +
          '<div class="row"><select id="bscan" style="width:auto"><option value="vision">AI reads the page pictures (best)</option><option value="ocr">Plain letter reading (OCR)</option></select>' +
          '<select id="bmodel" style="width:auto"><option value="haiku">Haiku 5.5 (cheapest)</option><option value="sonnet">Sonnet 5.5 (more careful, costs more)</option></select></div>' +
          '<p class="muted" id="bscanhelp"></p>' +
          '<label class="check" id="baiwrap"><input type="checkbox" id="bai" checked> Then fix leftover mistakes with AI</label>';
        const sync = () => {
          const vision = document.getElementById('bscan').value === 'vision';
          document.getElementById('bmodel').style.display = vision ? '' : 'none';
          document.getElementById('baiwrap').style.display = vision ? 'none' : '';
          document.getElementById('bscanhelp').textContent = vision
            ? 'Each page picture is sent to the Claude AI, which reads it like a person would: it finds chapter and part pages even when they are pictures, and keeps the punctuation. Only the book pages are sent, nothing about students. Roughly under a dollar for a novel with Haiku, a few dollars with Sonnet. The cost is shown when it finishes.'
            : 'The server reads the letters itself. Poor scans have mistakes, and chapter pages made of pictures may be missed. The option below sends the text (not the pictures) to the AI to fix mistakes.';
        };
        document.getElementById('bscan').addEventListener('change', sync);
        sync();
      }
    }, () => {});
  }

  async function readPdf(file) {
    const progress = text => { const box = document.getElementById('progress'); if (box) box.textContent = text; };
    let pdfjs;
    try { pdfjs = await import('/vendor/pdf.min.js'); } catch (e) { throw new Error('The PDF reader could not load. Check the internet connection and try again.'); }
    pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.js';
    let doc;
    try {
      doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    } catch (e) {
      if (e && e.name === 'PasswordException') throw new Error('This PDF is locked with a password, so it cannot be read.');
      throw new Error('That file could not be read as a PDF.');
    }
    // Look at a few pages spread through the book. Pictures of pages have no text in them.
    const sample = [];
    for (let k = 0; k < 8; k++) sample.push(Math.min(doc.numPages, 1 + Math.floor((doc.numPages * k) / 8)));
    let sampled = 0;
    for (const n of Array.from(new Set(sample))) {
      const content = await (await doc.getPage(n)).getTextContent();
      sampled += Ingest.linesFromItems(content.items).reduce((t, l) => t + Ingest.words(l.text), 0);
    }
    if (sampled < 40) {
      try { doc.destroy(); } catch (e) { /* done anyway */ }
      return readOnServer(file);
    }
    const pages = [];
    let rawWords = 0;
    for (let n = 1; n <= doc.numPages; n++) {
      progress('Reading page ' + n + ' of ' + doc.numPages + '…');
      const content = await (await doc.getPage(n)).getTextContent();
      const lines = Ingest.linesFromItems(content.items);
      lines.forEach(l => { rawWords += Ingest.words(l.text); });
      pages.push({ lines: lines });
    }
    const count = doc.numPages;
    try { doc.destroy(); } catch (e) { /* done anyway */ }
    progress('Finding chapters…');
    const stripped = Ingest.stripRunning(pages);
    const paras = Ingest.paragraphsFromPages(stripped);
    paras.info = { pages: count, rawWords: rawWords };
    try { paras.layout = Ingest.layoutBreaks(stripped); } catch (e) { paras.layout = null; }
    return paras;
  }

  // A scan (pictures of pages): the server reads the letters. The book is sent to this server only, and deleted from it when done.
  async function readOnServer(file) {
    const progress = text => { const box = document.getElementById('progress'); if (box) box.textContent = text; };
    const pick = document.getElementById('bscan');
    const vision = !!pick && pick.value === 'vision';
    const model = vision ? document.getElementById('bmodel').value : '';
    const asked = vision
      ? 'This PDF is pictures of pages. Each page will be sent to the Claude AI (Anthropic) to be read. It takes several minutes for a whole book and costs a small amount on the server\'s AI account.\n\nThe PDF itself is deleted from the server as soon as the text is ready. Continue?'
      : 'This PDF is pictures of pages, so the letters have to be read by the server. That takes a few minutes for a whole book.\n\nThe file is sent to this server only, and deleted from it as soon as the text is ready. Continue?';
    if (!confirm(asked)) throw new Error('Cancelled. Nothing was sent.');
    progress('Sending the book to the server…');
    const form = new FormData();
    form.append('mode', vision ? 'vision' : 'ocr');
    if (model) form.append('model', model);
    form.append('file', file, file.name);
    const sent = await Net.upload('/api/ra-ocr', form);
    const started = Date.now();
    for (;;) {
      await new Promise(r => setTimeout(r, 2000));
      const s = await Net.call('apiTeacherOcrStatus', sent.job);
      if (s.state === 'failed') throw new Error(s.message || 'The server could not read that book.');
      if (s.state === 'done') break;
      if (s.state === 'queued') { progress('Waiting for the reader to be free…'); continue; }
      const left = s.done > 0 ? Math.max(1, Math.round(((Date.now() - started) / s.done) * (s.pages - s.done) / 60000)) : 0;
      progress('Reading page ' + s.done + ' of ' + (s.pages || '…') + (left ? ' (about ' + left + ' more minute' + (left === 1 ? '' : 's') + ')' : '') + '. Keep this page open.');
    }
    progress('Finding chapters…');
    const got = await Net.call('apiTeacherOcrResult', sent.job);
    if (got.mode === 'vision') {
      const seen = Ingest.parasFromVision(got.pages);
      seen.info = { pages: got.pages.length, rawWords: seen.reduce((t, p) => t + Ingest.words(p.t), 0) };
      seen.vision = { usage: got.usage || {}, model: got.model || '', failed: seen.failed };
      return seen;
    }
    const paras = Ingest.paragraphsFromPages(Ingest.stripRunning(got.pages));
    paras.info = { pages: got.pages.length, rawWords: paras.reduce((t, p) => t + Ingest.words(p.t), 0) };
    paras.scanned = true;
    return paras;
  }

  // The AI pass over a scan: paragraphs go out a few thousand words at a time and come back corrected. If anything goes wrong the
  // original text is kept, so this can only help. Returns the paragraphs and a sentence for the review screen.
  async function aiPass(paras) {
    const progress = text => { const box = document.getElementById('progress'); if (box) box.textContent = text; };
    const MAX_CHARS = 12000, MAX_PARAS = 50, TOO_LONG = 20000;
    const chunks = [];
    let cur = [], size = 0;
    const flush = () => { if (cur.length) chunks.push(cur); cur = []; size = 0; };
    paras.forEach((p, i) => {
      if (p.t.length > TOO_LONG) { flush(); return; }
      if (cur.length >= MAX_PARAS || size + p.t.length > MAX_CHARS) flush();
      cur.push(i); size += p.t.length;
    });
    flush();
    const out = paras.map(p => Object.assign({}, p));
    let done = 0, changed = 0, stopped = '';
    let next = 0;
    const worker = async () => {
      while (next < chunks.length && !stopped) {
        const idx = chunks[next++];
        try {
          const r = await Net.call('apiTeacherAiTidy', idx.map(i => paras[i].t));
          idx.forEach((i, k) => { out[i].t = r.paragraphs[k]; });
          changed += r.changed;
        } catch (e) {
          if (!stopped) stopped = (e && e.message) || 'It stopped.';
        }
        done++;
        progress('Fixing reading mistakes with AI… ' + done + ' of ' + chunks.length + ' parts.');
      }
    };
    progress('Fixing reading mistakes with AI… 0 of ' + chunks.length + ' parts.');
    await Promise.all([worker(), worker(), worker()]);
    out.info = paras.info;
    out.scanned = true;
    return { paras: out, note: stopped ? 'The AI clean-up stopped early (' + stopped + '). The parts it did not reach are the plain scan text.' : 'The AI fixed reading mistakes in ' + num(changed) + ' of ' + num(paras.length) + ' paragraphs. Read it over, it can still miss things.' };
  }

  // Where the chapters start, according to the AI. The book goes in windows of paragraphs (short openings only); the answers are joined.
  async function aiBreaks(paras, marker) {
    const progress = text => { const box = document.getElementById('progress'); if (box) box.textContent = text; };
    const WINDOW = 1200, OVERLAP = 15;
    const spans = [];
    for (let from = 0; ; from += WINDOW - OVERLAP) { spans.push([from, Math.min(paras.length, from + WINDOW)]); if (from + WINDOW >= paras.length) break; }
    let found = [];
    for (let k = 0; k < spans.length; k++) {
      progress('Finding chapters with AI… ' + (k + 1) + ' of ' + spans.length + '.');
      const [from, to] = spans[k];
      const r = await Net.call('apiTeacherAiChapters', Ingest.outline(paras, from, to), marker || '');
      if (!r || !r.ok) throw new Error('The AI gave an answer that could not be used.');
      found = found.concat(r.chapters.map(c => ({ start: c.start + from, body: c.body + from, title: c.title, story: c.story })));
    }
    return found;
  }

  // What the AI reading cost, roughly (price per million tokens, input and output), and any pages it could not read.
  const PRICE = { 'claude-haiku-5-5': [0.10, 0.50], 'claude-sonnet-5-5': [2, 10] };
  function visionNote(v, info) {
    const p = PRICE[v.model];
    const dollars = p ? ((v.usage.input || 0) * p[0] + (v.usage.output || 0) * p[1]) / 1e6 : 0;
    const cost = !p ? '' : dollars < 0.01 ? ' It cost under 1 cent.' : ' It cost about $' + dollars.toFixed(2) + '.';
    const failed = v.failed && v.failed.length ? ' Pages that could not be read (marked in the text): ' + v.failed.join(', ') + '.' : '';
    return 'The AI read ' + info.pages + ' pages.' + cost + ' It copies the page as printed, so skim a few chapters against the book.' + failed;
  }

  async function readBook(form) {
    const { $, val } = ui();
    const file = $('#bfile').files[0];
    const pasted = val('#btext');
    if (!file && Ingest.words(pasted) < MIN_WORDS) throw new Error('Choose a PDF or text file, or paste the text of the book.');
    let paras, name = '';
    if (file) {
      if (file.size > MAX_FILE_MB * 1024 * 1024) throw new Error('That file is bigger than ' + MAX_FILE_MB + ' MB.');
      name = file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
      paras = /\.pdf$/i.test(file.name) || file.type === 'application/pdf' ? await readPdf(file) : Ingest.paragraphsFromText(await file.text());
    } else {
      paras = Ingest.paragraphsFromText(pasted);
    }
    const total = paras.reduce((n, p) => n + Ingest.words(p.t), 0);
    if (total < MIN_WORDS) {
      const i = paras.info;
      if (i && i.rawWords < MIN_WORDS) throw new Error('This PDF has ' + i.pages + ' pages but only ' + i.rawWords + ' words of real text. It is probably a scan that could not be read. Please try again, or use a text version of the book.');
      throw new Error('Read ' + (i ? i.pages + ' pages and ' + i.rawWords + ' words' : 'the file') + ', but could not find ' + MIN_WORDS + ' words of story text. Please tell the developer about this file.');
    }
    let aiNote = '';
    if (paras.vision) aiNote = visionNote(paras.vision, paras.info);
    const wantAi = document.getElementById('bai');
    if (paras.scanned && wantAi && wantAi.checked) { const r = await aiPass(paras); paras = r.paras; aiNote = r.note; }
    const settings = readSettings('b');
    const useAi = !!document.getElementById('bchap') && document.getElementById('bchap').checked;
    let breaks = null;
    if (paras.layout) {
      settings.method = 'parts';
      settings.hasLayout = true;
      aiNote += ' ' + paras.layout.note + ' Each Part is one passage; use "How to split the book" below to get one for each chapter instead.';
    } else if (useAi) {
      try {
        breaks = await aiBreaks(paras, settings.marker);
        const own = Ingest.detectChapters(paras, settings.marker);
        const n = Ingest.chaptersFromBreaks(paras, breaks).chapters.filter(c => c.include).length;
        if (!breaks.length) { breaks = null; aiNote += ' The AI found no chapter breaks, so the built-in search was used.'; }
        else aiNote += ' The AI found ' + n + ' chapters or parts (the built-in search finds ' + own.chapters.filter(c => c.include).length + ').';
      } catch (e) { breaks = null; aiNote += ' Finding chapters with AI failed (' + ((e && e.message) || 'unknown') + '), so the built-in search was used.'; }
    }
    draft = { notes: aiNote ? [aiNote] : [], meta: { title: val('#btitle').trim() || name, author: val('#bauthor').trim(), sourceNote: val('#bsource').trim() }, settings: settings, paras: paras, editing: null };
    draft.useAi = useAi;
    draft.notes = aiNote.trim() ? [aiNote.trim()] : [];
    draft.layout = paras.layout || null;
    Object.assign(draft, Ingest.buildDraft(paras, Object.assign({ breaks: breaks, layout: draft.layout }, settings)));
    viewReview();
  }

  /* ---------- checking the chapters ---------- */

  function stats() {
    const used = draft.chapters.filter(c => c.include);
    let passages = 0, words = 0;
    used.forEach(c => c.passages.forEach(p => { passages++; words += Ingest.words(p); }));
    return { chapters: used.length, passages: passages, words: words };
  }

  function viewReview(message) {
    const { page, top, esc } = ui();
    const s = stats();
    const editing = draft.editing;
    page(top('', '<button class="secondary" data-act="cancelbook">Cancel</button>') + '<h1>Check the book</h1>' +
      '<p class="muted">Look over the chapters. Change anything that is wrong, then press Save at the bottom.</p>' +
      '<div class="card"><label for="mtitle">Title</label><input id="mtitle" type="text" maxlength="120" data-field="title" value="' + esc(draft.meta.title) + '">' +
      '<label for="mauthor">Author</label><input id="mauthor" type="text" maxlength="100" data-field="author" value="' + esc(draft.meta.author) + '">' +
      '<label for="msource">Where it came from</label><input id="msource" type="text" maxlength="200" data-field="sourceNote" value="' + esc(draft.meta.sourceNote) + '">' +
      settingsHtml('m', draft.settings) +
      '<p><button class="secondary" data-act="resplit">Find chapters again</button></p>' +
      '<p class="muted">This starts again from the original text, so it throws away your changes below.</p></div>' +
      (draft.found ? '' : '<div class="notice"><strong>No chapter headings were found,</strong> so the whole book is one chapter. Type how a chapter heading starts in the box above (for example Part) and press the button, or open the text and use "New chapter starts here" between two paragraphs.</div>') +
      (draft.notes || []).map(n => '<div class="notice">' + esc(n) + '</div>').join('') +
      '<div class="notice"><strong>' + s.chapters + ' chapters, ' + num(s.words) + ' words</strong> will be saved. Each chapter is one passage for the class. Unticked chapters (title pages, contents, thanks) are left out.</div>' +
      (message ? '<div class="error" role="alert">' + esc(message) + '</div>' : '') +
      draft.chapters.map((c, ci) => {
        const words = c.passages.reduce((n, p) => n + Ingest.words(p), 0);
        return '<div class="card' + (c.include ? '' : ' off') + '"><div class="row space"><label class="check"><input type="checkbox" data-cinc="' + ci + '"' + (c.include ? ' checked' : '') + '> Include</label>' +
          '<span class="muted">' + num(words) + ' words</span></div>' +
          '<label for="ct' + ci + '">Chapter title</label><input id="ct' + ci + '" type="text" maxlength="120" data-ctitle="' + ci + '" value="' + esc(c.title) + '">' +
          (ci > 0 ? '<p><button class="secondary small" data-act="joinchapter" data-c="' + ci + '">Join with the chapter above</button></p>' : '') +
          c.passages.map((p, pi) => passageHtml(ci, pi, p, editing && editing.c === ci && editing.p === pi)).join('') + '</div>';
      }).join('') +
      '<form id="booksave" class="card"><div class="msg"></div><p><button type="submit">Save book</button> <button type="button" class="secondary" data-act="cancelbook">Cancel</button></p></form>');
  }

  function passageHtml(ci, pi, text, isEditing) {
    const { esc } = ui();
    const where = 'data-c="' + ci + '" data-p="' + pi + '"';
    const head = '<div class="row space"><span class="muted">' + Ingest.words(text) + ' words</span></div>';
    if (isEditing) {
      return '<div class="passage">' + head + '<label for="bedit">Edit the text (a blank line starts a new paragraph; misspelled words are underlined)</label><textarea id="bedit" spellcheck="true" style="min-height:260px">' + esc(text) + '</textarea>' +
        '<p class="row"><button data-act="bsaveedit" ' + where + '>Keep changes</button><button class="secondary" data-act="bcanceledit">Cancel</button></p></div>';
    }
    return '<div class="passage">' + head + '<details><summary>' + preview(text) + '</summary>' + paragraphsWithCuts(text, ci, pi) + '</details>' +
      '<div class="row"><button class="secondary small" data-act="bedit" ' + where + '>Edit the text</button></div></div>';
  }

  const at = b => ({ c: Number(b.dataset.c), p: Number(b.dataset.p) });

  async function saveDraft() {
    const chapters = draft.chapters.filter(c => c.include && c.passages.length).map(c => ({ title: c.title, passages: c.passages }));
    if (!chapters.length) throw new Error('There is nothing to save. Tick at least one chapter.');
    const book = await Net.call('apiTeacherSaveBook', draft.meta, chapters);
    draft = null;
    return viewBook(book.id, 'Saved. "' + book.title + '" has ' + book.chapters + ' chapters.');
  }

  /* ---------- a saved book ---------- */

  async function viewBook(id, notice) {
    const { page, top, esc } = ui();
    let data;
    try { data = await Net.call('apiTeacherBook', id); } catch (e) { return ui().home(); }
    const b = data.book;
    saved.id = id;
    page(top('', '<button class="secondary" data-act="home">All classes and books</button>') + '<h1>' + esc(b.title) + '</h1>' +
      '<p class="muted">' + (b.author ? esc(b.author) + ' · ' : '') + b.chapters + ' chapters, ' + num(b.words) + ' words</p>' +
      (notice ? '<div class="notice">' + esc(notice) + '</div>' : '') +
      '<div class="notice">Only you can see this text. Students will only ever receive the passage you release to the class.</div>' +
      data.chapters.map(c => '<div class="card"><div class="row space"><h2 style="margin:0">' + esc(c.title) + '</h2><button class="secondary small" data-act="brenamechapter" data-id="' + c.id + '" data-title="' + esc(c.title) + '">Rename</button></div>' +
        c.passages.map(p => {
          if (saved.editing === p.id) {
            return '<form class="passage" id="pedit" data-id="' + p.id + '"><label for="pedittext">Edit the chapter text (a blank line starts a new paragraph)</label><textarea id="pedittext" spellcheck="true" style="min-height:260px">' + esc(p.text) + '</textarea>' +
              '<div class="msg"></div><p class="row"><button type="submit">Save changes</button><button type="button" class="secondary" data-act="pcancel">Cancel</button></p></form>';
          }
          return '<div class="passage"><div class="row space"><span class="muted">' + num(p.words) + ' words</span></div>' +
            '<details><summary>' + preview(p.text) + '</summary>' + paragraphs(p.text) + '</details>' +
            '<p><button class="secondary small" data-act="pedit" data-id="' + p.id + '">Edit text</button></p></div>';
        }).join('') + '</div>').join('') +
      '<div id="audioslot"></div><div id="vocabslot"></div><div id="checkslot"></div>' +
      '<form id="bookinfo" class="card"><h2>Book details</h2><label for="itl">Title</label><input id="itl" type="text" maxlength="120" value="' + esc(b.title) + '" required>' +
      '<label for="iau">Author</label><input id="iau" type="text" maxlength="100" value="' + esc(b.author) + '">' +
      '<label for="iso">Where it came from</label><input id="iso" type="text" maxlength="200" value="' + esc(b.sourceNote) + '"><div class="msg"></div><p><button type="submit">Save details</button></p></form>' +
      '<form id="bookdel" class="card"><h2>Delete this book</h2><p class="muted">Deletes the text of the whole book from the server. This cannot be undone.</p>' +
      '<label for="idel">Type the book title to confirm</label><input id="idel" type="text" autocomplete="off"><div class="msg"></div><p><button class="danger" type="submit">Delete book</button></p></form>');
    if (window.Audiobook) Audiobook.mount(id, b.title, data.chapters);
    if (window.Words) Words.mountVocab(id, data.chapters);
    if (window.Checks) Checks.mountEditor(id, data.chapters);
  }

  /* ---------- buttons and forms (app.js calls these) ---------- */

  const acts = {
    addbook: () => viewImport(),
    openbook: b => { saved.editing = ''; return viewBook(b.dataset.id); },
    cancelbook: () => { if (draft && !confirm('Leave without saving this book?')) return; draft = null; return ui().home(); },
    resplit: async () => {
      if (!confirm('Find chapters again? Your changes to chapters are lost.')) return;
      draft.settings = readSettings('m');
      draft.editing = null;
      let breaks = null;
      let note = '';
      if (draft.useAi && draft.settings.method === 'auto' || (draft.useAi && !draft.layout)) {
        try { breaks = await aiBreaks(draft.paras, draft.settings.marker); if (!breaks.length) breaks = null; } catch (e) { note = 'Finding chapters with AI failed (' + ((e && e.message) || 'unknown') + '), so the built-in search was used.'; }
      }
      Object.assign(draft, Ingest.buildDraft(draft.paras, Object.assign({ breaks: breaks, layout: draft.layout }, draft.settings)));
      draft.notes = draft.notes || [];
      if (note) draft.notes.push(note);
      return keepScroll(() => viewReview());
    },
    joinchapter: b => {
      const c = Number(b.dataset.c);
      const [gone] = draft.chapters.splice(c, 1);
      draft.chapters[c - 1].passages = [draft.chapters[c - 1].passages.concat(gone.passages).join('\n\n')];
      draft.editing = null;
      return keepScroll(() => viewReview());
    },
    bedit: b => { draft.editing = at(b); return keepScroll(() => viewReview()); },
    bcanceledit: () => { draft.editing = null; return keepScroll(() => viewReview()); },
    bsaveedit: b => {
      const { c, p } = at(b);
      const text = clean(ui().val('#bedit'));
      if (!text) return alert('A passage cannot be empty. Use Delete to remove it.');
      draft.chapters[c].passages[p] = text;
      draft.editing = null;
      return keepScroll(() => viewReview());
    },
    // A new chapter starts at a paragraph the teacher picks.
    bsplitat: b => {
      const { c, p } = at(b);
      const k = Number(b.dataset.k);
      const pieces = draft.chapters[c].passages[p].split('\n\n');
      draft.chapters[c].passages[p] = pieces.slice(0, k).join('\n\n');
      draft.chapters.splice(c + 1, 0, { title: 'New chapter', include: true, passages: [pieces.slice(k).join('\n\n')] });
      draft.editing = null;
      return keepScroll(() => viewReview());
    },
    pedit: b => { saved.editing = b.dataset.id; return keepScroll(() => viewBook(saved.id)); },
    pcancel: () => { saved.editing = ''; return keepScroll(() => viewBook(saved.id)); },
    brenamechapter: async b => {
      const title = prompt('Chapter title:', b.dataset.title);
      if (title == null) return;
      await Net.call('apiTeacherRenameChapter', b.dataset.id, title);
      return keepScroll(() => viewBook(saved.id));
    },
  };

  const forms = {
    bookfile: form => readBook(form),
    booksave: () => saveDraft(),
    bookinfo: async () => {
      const { val } = ui();
      await Net.call('apiTeacherUpdateBook', saved.id, { title: val('#itl'), author: val('#iau'), sourceNote: val('#iso') });
      return viewBook(saved.id, 'Details saved.');
    },
    pedit: async form => {
      await Net.call('apiTeacherUpdatePassage', form.dataset.id, ui().val('#pedittext'));
      saved.editing = '';
      return keepScroll(() => viewBook(saved.id));
    },
    bookdel: async () => {
      await Net.call('apiTeacherDeleteBook', saved.id, ui().val('#idel'));
      saved = { id: '', editing: '' };
      return ui().home();
    },
  };

  // Typing in the review boxes is kept in the draft without redrawing the page.
  document.addEventListener('input', ev => {
    const t = ev.target;
    if (!draft || !t.dataset) return;
    if (t.dataset.field) draft.meta[t.dataset.field] = t.value;
    else if (t.dataset.ctitle !== undefined) draft.chapters[Number(t.dataset.ctitle)].title = t.value;
  });
  document.addEventListener('change', ev => {
    const t = ev.target;
    if (!draft || !t.dataset || t.dataset.cinc === undefined) return;
    draft.chapters[Number(t.dataset.cinc)].include = t.checked;
    keepScroll(() => viewReview());
  });

  window.Books = { acts: acts, forms: forms, listHtml: listHtml };
})();
