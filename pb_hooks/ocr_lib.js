// Scanned books. The browser sends a PDF here; the OCR service (ocr/server.mjs, this computer only) reads it page by page;
// the browser asks how far it got, then collects the lines of text and builds chapters from them, as it does for a text PDF.
// The PDF is deleted as soon as the result is collected. (Hooks cannot see top-level variables, so this file is loaded with require.)

const MAX_ACTIVE = 2;                                   // scans one teacher may have waiting at once

function problem(message, status) {
  const err = new Error(message);
  err.userStatus = status || 400;
  return err;
}

// The secret and address of the OCR service. No key: scanned books are switched off.
function config() {
  let key = String($os.getenv('RA_OCR_KEY') || '').trim();
  if (!key) { try { key = String(toString($os.readFile(`${__hooks}/../ocr-key.txt`))).trim(); } catch (err) { /* off */ } }
  if (key.length < 32) return null;
  return { key: key, url: String($os.getenv('RA_OCR_URL') || 'http://127.0.0.1:8095').replace(/\/+$/, '') };
}

// statusCode 0 means the service did not answer.
function call(method, path, body, seconds) {
  const cfg = config();
  if (!cfg) throw problem('Reading scanned books is not set up on this server yet. Ask whoever runs the server.', 503);
  try {
    const res = $http.send({
      url: cfg.url + path, method: method, timeout: seconds || 30,
      headers: { 'X-Ocr-Key': cfg.key, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { statusCode: res.statusCode, json: res.json };
  } catch (err) {
    return { statusCode: 0, json: null };
  }
}

const notRunning = () => problem('The scanned-book reader is not running. Ask whoever runs the server.', 503);

// The PDF has been saved by PocketBase. Hand it to the OCR service.
function upload(e) {
  try {
    if (!config()) throw problem('Reading scanned books is not set up on this server yet. Ask whoever runs the server.', 503);
    const teacher = e.auth;
    const since = new Date(Date.now() - 6 * 3600 * 1000).toISOString().replace('T', ' ');
    if (e.app.findRecordsByFilter('ocr_jobs', 'teacher = {:t} && created > {:s}', '', 0, 0, { t: teacher.id, s: since }).length >= MAX_ACTIVE) {
      throw problem('You already have scans being read. Wait for them to finish first.', 429);
    }
    // "vision": the pages are read by the AI by sight. Anything else: the letters are read here (OCR).
    let vision = null;
    if (String(e.request.formValue('mode') || '') === 'vision') {
      vision = require(`${__hooks}/ai_lib.js`).visionConfig(String(e.request.formValue('model') || 'haiku'));
      if (!vision) throw problem('AI reading is not set up on this server.', 503);
    }
    let files = [];
    try { files = e.findUploadedFiles('file'); } catch (err) { /* none */ }
    if (!files.length) throw problem('Choose a PDF to read.');
    const record = new Record(e.app.findCollectionByNameOrId('ocr_jobs'));
    record.set('teacher', teacher.id);
    record.set('filename', String(files[0].originalName || '').slice(0, 120));
    record.set('file', files[0]);
    try { e.app.save(record); } catch (err) { throw problem('That file could not be accepted. It must be a PDF, under 90 MB.'); }
    const path = `${e.app.dataDir()}/storage/${record.collection().id}/${record.id}/${record.getString('file')}`;
    const res = call('POST', '/jobs', { id: record.id, file: path, vision: vision }, 20);
    if (res.statusCode !== 200 && res.statusCode !== 202) {
      e.app.delete(record);
      if (res.statusCode === 429) throw problem((res.json && res.json.message) || 'The reader is busy. Please try again in a few minutes.', 429);
      if (res.statusCode === 400) throw problem((res.json && res.json.message) || 'That file cannot be read.');
      throw notRunning();
    }
    return e.json(200, { job: record.id });
  } catch (err) {
    if (err && err.userStatus) return e.json(err.userStatus, { message: err.message });
    e.app.logger().error('ocr upload failed', 'error', String(err));
    return e.json(500, { message: 'Something went wrong on the server. Please try again.' });
  }
}

function ownJob(ctx, id) {
  if (ctx.auth.collection().name !== 'teachers') throw problem('Teachers only.', 403);
  const found = ctx.db.findRecordsByFilter('ocr_jobs', 'id = {:id} && teacher = {:t}', '', 1, 0, { id: String(id || ''), t: ctx.auth.id });
  if (!found.length) throw problem('No such scan.', 404);
  return found[0];
}

const lost = 'The reading was lost (the server restarted). Please add the book again.';

// { state: queued|running|done|failed, done, pages, message, elapsed }
function status(ctx, id) {
  const job = ownJob(ctx, id);
  const res = call('GET', '/jobs/' + job.id);
  if (res.statusCode === 404) { ctx.db.delete(job); return { state: 'failed', done: 0, pages: 0, message: lost }; }
  if (res.statusCode !== 200) throw notRunning();
  return res.json;
}

// The pages of lines, once. The PDF is deleted with it.
function result(ctx, id) {
  const job = ownJob(ctx, id);
  const res = call('GET', '/jobs/' + job.id + '/result', null, 120);
  if (res.statusCode === 409) throw problem('The book is not finished yet.', 409);
  if (res.statusCode !== 200) throw notRunning();
  call('DELETE', '/jobs/' + job.id);
  ctx.db.delete(job);
  return res.json;
}

function cancel(ctx, id) {
  const job = ownJob(ctx, id);
  call('DELETE', '/jobs/' + job.id);
  ctx.db.delete(job);
  return true;
}

module.exports = { upload: upload, status: status, result: result, cancel: cancel };
