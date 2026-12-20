/// <reference path="../pb_data/types.d.ts" />
// The audiobook: POST /api/ra-audio (a teacher sends one recording) and GET /api/ra-audio-file/{id} (a recording, only when allowed).
// The rest goes through /api/ra/{name}. (Hooks cannot see top-level variables, so audio_lib.js is loaded inside the handler.)
routerAdd("POST", "/api/ra-audio", (e) => {
  return require(`${__hooks}/audio_lib.js`).upload(e);
}, $apis.bodyLimit(260 * 1024 * 1024), $apis.requireAuth("teachers"));

routerAdd("GET", "/api/ra-audio-file/{id}", (e) => {
  return require(`${__hooks}/audio_lib.js`).serve(e);
}, $apis.requireAuth("teachers", "students"));
