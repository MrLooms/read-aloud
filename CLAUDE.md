# Read-Aloud

A classroom read-aloud novel study app: the teacher reads (live, recorded, or TTS), students follow on Chromebooks with synced highlighting, word lookups, checkpoints, private questions and sketching. A **self-hosted PocketBase app** with a plain HTML, CSS and JavaScript page, built like Skyfray (`C:\shattered-sky-server`).

- **The plan is `PLAN.md`.** Read it before starting a phase. Update it when a decision changes.
- Page: `pb_public/` (plain JS, no build step). Server rules: `pb_hooks/` (`ra_lib.js` holds the functions the page can call). Database: `pb_migrations/`.
- Running, installing and updating: `SETUP.md`. Try it locally: `node dev/demo-server.mjs`.
- Tests: `node dev/test-accounts.mjs`, `test-books.mjs`, `test-live.mjs`, `test-align.mjs`, `test-audio.mjs`, `test-words.mjs`, `test-checks.mjs`, `test-discuss.mjs`, `test-react.mjs`, `test-sketch.mjs`, `test-away.mjs`, `test-pad.mjs`, `test-report.mjs`, `test-tracker.mjs`, `test-record.mjs`, `test-sub.mjs`, `test-switches.mjs`, `test-ingest.mjs`, `test-ai.mjs`, `test-vision.mjs`, `test-ocr.mjs` (needs `cd ocr && npm install`). Add a `dev/test-*.mjs` for each new phase, built on `dev/test-lib.mjs`.

## Rules that must not break

- Every collection is locked (all API rules null). The browser only signs in directly; everything else goes through `POST /api/ra/{name}` and `ra_lib.js`, which checks who is asking. The one exception is the tablet sketch pad, `POST /api/ra-pad/{what}` (`pad_lib.js`): no sign in, a single-use code from a signed-in student, and it can only send drawings.
- The second exception, approved by the teacher: the substitute route `POST /api/ra-sub/{name}` and `GET /api/ra-sub-audio/{id}` (`sub_lib.js`). A single-use code a teacher made gives a key that expires that night and reaches only the names in `ALLOWED` (running a reading; seeing and showing what is sent during it). Never add to that list anything that deletes, changes accounts or passwords, edits books, marks work, calls the AI, or returns past records, reports or downloads.
- Book text is only ever read by teacher routes (`apiTeacher*`). PDF reading and chapter/passage splitting happen in the teacher's browser (`pb_public/ingest.js`, `books.js`); the server only checks and stores what the teacher saves.
- **Copyright:** students only ever receive the currently released passage (text and audio). Never add a route that returns a whole book to a student.
- **Privacy:** students have usernames only, no emails. No student data goes to AI or any outside service, with one exception the teacher approved (Dec 2026): when the teacher presses **Mark with AI**, the written answers to that question are sent anonymously and numbered, with emails, long numbers and classmates' names removed. Never send names, usernames, ids or anything else about students, and never send answers without that button. Otherwise AI sees only the book text the teacher uploads. Drawings and photos auto-delete.
- PocketBase hooks cannot see top-level variables: load libraries with `require` inside the handler.
- Never name a form input `id`: it hides the form's own `id` (this broke the first login screen).
- A password change makes the old sign-in token stop working, so the page signs in again after it.
- ELL (home-language) support is **parked** (`PLAN.md` section 12). Do not build it unprompted.

## Ports and names

PocketBase `8094`, audio service `8093` and scanned-book reader `8095` (both localhost only, never tunneled), Windows tasks `ReadAloudServer`, `ReadAloudOcr` and `ReadAloudAudio`, public address `read.learningwithloomer.ca`.

Never commit `pb_data`, passwords, student lists, `portal-key.txt`, `ai-key.txt`, `audio-key.txt`, `ocr-key.txt` or `books/`.
