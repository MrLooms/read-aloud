/// <reference path="../pb_data/types.d.ts" />
// Scanned books: POST /api/ra-ocr (multipart, field "file") for teachers. The rest of the talk (status, result) goes through /api/ra/{name}.
// (PocketBase hooks cannot see top-level variables, so ocr_lib.js is loaded inside the handler.)
routerAdd("POST", "/api/ra-ocr", (e) => {
  return require(`${__hooks}/ocr_lib.js`).upload(e);
}, $apis.bodyLimit(90 * 1024 * 1024), $apis.requireAuth("teachers"));

// A scan that was never collected is deleted after 6 hours, so a copyrighted PDF does not sit on the server.
cronAdd("ra_ocr_cleanup", "17 * * * *", () => {
  const before = new Date(Date.now() - 6 * 3600 * 1000).toISOString().replace("T", " ");
  $app.findRecordsByFilter("ocr_jobs", "created < {:t}", "", 0, 0, { t: before }).forEach((r) => $app.delete(r));
});
