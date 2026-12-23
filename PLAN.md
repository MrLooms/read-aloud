# Read-Aloud Classroom App: PLAN

Working title: **Read-Aloud**. Teacher reads a novel aloud (live, from a recording, or with TTS). Every student's Chromebook shows the passage, highlights the current line, and scrolls in lockstep. Students look up words, answer checkpoints, send private questions, and sketch. Teacher sees it all on a dashboard.

Built the same way as Beau Monde! and Skyfray: self-hosted **PocketBase** app, plain HTML/CSS/JS, behind the existing Cloudflare Tunnel, accounts made by the teacher, student logins listed in the existing student login portal.

## 1. Decisions so far

| Topic | Decision |
|---|---|
| Stack | PocketBase (`pb_hooks`, `pb_migrations`, `pb_public`), plain JS page. Same layout and dev scripts as `C:\shattered-sky-server`. |
| Hosting | Home server, Win11, 5600X / 32 GB / RTX 3080 10 GB. Existing Cloudflare Tunnel. New subdomain (suggest `read.learningwithloomer.ca`). |
| Accounts | **No Google OAuth.** Teacher-created student accounts with username + password, same as Beau Monde! and Skyfray. Student email is not stored in this app. The portal Sheet maps school email to username. |
| Realtime | PocketBase realtime (SSE). Works through the tunnel and most school filters. |
| Pacing | Three modes: teacher live pace (WPM slider), recorded audio, Kokoro TTS. **Voice-following dropped.** |
| Student scroll | Locked to teacher. Students cannot get behind. |
| Copyright | Students only receive the current passage (text and audio). Teacher releases passages. |
| Audio | DRM-free files, the teacher's own recordings, and Kokoro TTS. No DRM-protected audiobooks. |
| AI | Teacher-side only, drafting questions and vocab. No student data goes to AI. Same key-file pattern as Skyfray (`ai-key.txt`, never committed). |
| Student submissions | Private to teacher. No voting. Teacher picks what to bring up. |
| ELL | **PARKED. Revisit after the MVP pilot.** Design notes kept in section 12. Nothing in Phases 0 to 9 depends on it. |
| Dev vs server | Built on the laptop (RTX 3080 Laptop, 8 GB). Deployed to the home server (5600X, RTX 3080 10 GB, Win11). Kokoro lives on the server. |

## 2. Features

**Core**
- Upload PDF (also .txt and .docx later). Text is extracted in the teacher's browser (pdf.js), chapters auto-detected, split into passages, then reviewed and fixed on a review screen.
- Live read mode: a **line-by-line highlight** (decided after Phase 1; not word-for-word) follows the teacher's pace. Student text auto-scrolls to keep the current line in view. Students cannot scroll away.
- Teacher console: play/pause, WPM slider, tap a line to jump, release next passage, end session.
- Student join: log in with username/password, then enter class code (or auto-join the active class).
- **Projector view:** its own window (Reading screen), large text, no controls; the controls are a separate tabbed window. Good for the whole room and for any student without a device.

**Audio**
- **Kokoro TTS:** passages are pre-generated on the server GPU, saved as audio plus word timestamps, so highlighting matches exactly. Sub-day mode and "listen again" use this.
- **Teacher recordings:** record in-app (or upload) per passage or chapter. A Whisper-based aligner (on the 3080) matches the recording to the known text and produces word timestamps (only line-level accuracy is needed).
- **DRM-free audiobooks** (LibriVox, DRM-free purchases): same aligner.
- Playback: every student has headphones, so each Chromebook plays the audio itself, synced to the session clock, with highlight following. Teacher can also play to room speakers (students muted). Per-student volume and a "mute audio, text only" toggle.
- Idea: **read live once, record it, align it** and reuse that recording on sub days, in your voice.

**Word tools**
- Tap a word for a kid-friendly definition, with a pronunciation button (pre-generated Kokoro audio for approved vocab, browser TTS fallback for other words).
- Personal glossary (saved lookups, reviewable later).
- Tapping a word shows the English word and a simple English definition, with buttons to **hear the word** and **hear the definition** (Kokoro audio, pre-generated per passage and cached).
- Home-language support is **parked** (see section 12).
- Lookup heatmap for teacher (which words got tapped, by passage and class).

**Checkpoints**
- Comprehension questions after a passage (multiple choice, short answer).
- Pause-and-infer prompts at teacher-set spots mid-passage. Highlight stops and the prompt appears.
- Reactions (love it, funny, surprised, sad, I wonder, confused), live tally.
- AI drafts questions and vocab on upload. Teacher edits and approves everything before students see it.

**Student voice**
- Submit question or comment during or after reading. Goes to teacher inbox only.
- Teacher can star, group, mark "bring up", and show an item to the class anonymously.

**Creative**
- Sketch canvas (touch and stylus).
- Camera capture of paper drawings (`getUserMedia`), with crop.

**Trackers**
- Character and setting tracker: students add entries and notes as they read, tied to passage location.

**Accessibility**
- Font size, dyslexia-friendly font, line and letter spacing, high-contrast and color overlays, reduced motion, screen-reader-friendly markup, keyboard operable.
- Sub mode: TTS or a recording reads the passage when the teacher is absent.

**Dashboard and export**
- Participation, checkpoint results, who has not responded, pulse history, heatmap, inbox.
- Export: CSV and PDF only (decided).

## 3. Architecture

```
Chromebook (Chrome)  <--HTTPS/SSE-->  Cloudflare Tunnel  <-->  Home server (Win11)
                                                               |- PocketBase (API, auth, realtime, SQLite, files)
                                                               |- pb_hooks (rules, signup, portal reset, passage gating)
                                                               |- Audio sidecar (Python, GPU): Kokoro TTS + Whisper aligner
                                                               '- Claude API (teacher-side drafting only)
```

- **Frontend:** `pb_public/` plain JS, no build step, runs on low-end Chromebooks.
- **Highlight = whole line (decision, Dec 2026).** (Update: each device can also choose word-by-word or line-and-word in Reading settings; the default stays the line.) The session clock still gives a position in the passage (a word index), but each Chromebook highlights the whole *line* that position falls on. "Line" means a line as that screen wraps it, so the page measures where the words sit after layout and groups them into lines (re-done on resize or when the text size setting changes). Nothing about lines is stored on the server. Why: easier to follow at reading speed, forgiving of drift and of small alignment errors (so Whisper timestamps and ad-libs matter much less), and a bigger tap target for "jump here". Per-word timestamps are still kept in the audio table because they are cheap and give the position; the line is derived from them. Tap-a-word lookups are unchanged (Phase 3). Passages are whole chapters (one passage per chapter), so a session scrolls through a long text; releasing a "passage" releases a chapter.
- **Sync model:** a `session` record holds `{passage, startWord, startedAt, wpm, paused, audioId}`. Clients compute the current word from the clock (`startWord + elapsed * wpm`, or the audio timestamp table). Small updates only, easy resync after reconnect. Server time offset measured on connect to handle clock drift.
- **Passage gating:** PocketBase API rules plus a hook so students can only read the passage in the active session (and any the teacher marks as "read, visible in history"). Whole-book fetch is impossible from the student side.
- **Audio lockstep (decided Dec 2026, started):** the teacher uploads the DRM-free audiobook (one MP3 per chapter; each text Part may hold several). A speech listener (faster-whisper on the RTX 3080, `audio/transcribe.py`, Python 3.12 in `audio/.venv`) writes what it hears with times; `audio/align-lib.mjs` (plain Node, tested with `dev/test-align.mjs`) matches that to the book's exact text using 4-word anchors that are unique in the book plus word-level alignment between them, so intros, ad-libs, misheard words and dropped words are tolerated. Only the *times* come from the listener, the words stay the book's. Several MP3s are joined into one timeline per text Part. Playback: audio is the clock; each student's device plays the released chapter's audio in headphones and corrects drift beyond about 0.3 s against the class clock; one tap per student starts audio (Chrome autoplay rule). Match quality is reported to the teacher (share matched, gaps over 3 s). **BUILT:** aligner (`pb_public/align.js`, runs in the teacher's browser and in Node), listener (`audio/transcribe.py --serve` under `audio/server.mjs`, port 8093, task `ReadAloudAudio`), tables `audio_files` and `audio_maps`, the Audiobook card on a saved book (send, match, save), the session clock in audio mode (seconds, with playback speed), and playback on every device (`pb_public/audioplay.js`: whole recording fetched with the sign-in and played from memory, drift over 0.35 s corrected). Checked on a real chapter (Two Degrees ch. 1: 98.9% of words heard, 0 gaps) and with a pretend listener in `dev/test-audio.mjs` plus a browser run with a beep at every word. **Not yet tried:** the full 108-recording book on the real listener, and a real classroom of Chromebooks (audio drift on slow devices, school filters and `blob:` playback).
- **Audio sidecar:** small Python HTTP service on localhost, called by a hook or dev script. It runs as a background job queue: generate TTS (Kokoro, word timestamps), align a recording (Whisper/stable-ts forced alignment), and write results back as files plus a JSON timestamp table. Runs on the RTX 3080. Nothing runs live per student tap, everything is cached.
- **PDF ingest:** pdf.js in teacher's browser. Chapter detection by heading patterns ("Chapter N", roman numerals, large or centered runs) plus a review screen. Scanned PDFs have no text: the page notices, asks the teacher, and the PDF goes to a small OCR service on the server (`ocr/`, Node + tesseract.js, port 8095, localhost only, CPU not GPU). The teacher reviews the result, since OCR errors would show in front of students.
- **TTS:** Kokoro for all English audio (book narration, vocab words, definitions), behind a small interface so another engine can be added later.
- **Definitions:** bundled word list plus free dictionary API fallback, cached. AI-drafted kid-friendly definitions for teacher-approved vocab.
- **Backups:** reuse `dev/backup-copy.ps1` pattern, nightly copy of `pb_data`.
- **Dev conventions:** same as Skyfray. `SETUP.md`, `CLAUDE.md`, `dev/test-*.mjs` checks, `dev/demo-server.mjs` for local throwaway data, `dev/update-server.ps1` and `restart-server.ps1`.

## 4. Data model (sketch)

PocketBase collections:

- `users` (PocketBase auth: username, role[teacher|student], home_language, class)
- `classes` (teacher, name, join_code)
- `books` (teacher, title, author, source_note)
- `chapters` (book, ord, title)
- `passages` (chapter, ord, text, word_count)
- `audio` (passage, kind[tts|recording|audiobook], file, timestamps_json, status)
- `vocab` (passage, word, definition, translations_json, audio_file)
- `sessions` (class, passage, state_json, started_at, ended_at)
- `lookups` (session, user, word, ts)
- `questions` (passage, kind[comp|infer], prompt, options_json, anchor_word_index)
- `answers` (question, user, answer, ts)
- `reactions` (class, student, session, chapter, word, kind, ts)
- `submissions` (session, user, kind[question|comment], body, status, ts)
- `drawings` (user, passage, file, ts)
- `tracker_entries` (user, book, kind[character|setting], name, notes, passage)
- `glossary` (user, word, definition, passage)

## 5. Privacy and safety

- Same account model already approved for the other apps. Usernames only, no student emails in this app, no tracking beyond the time-away record students are told about (section 13), no ads, no third-party analytics.
- Student data never sent to AI. AI only sees book text the teacher uploads.
- Drawings and photos: stored on the home server, auto-delete after a set period (default 60 days, teacher can delete sooner). Capture UI warns "No faces, just your drawing."
- All traffic HTTPS via Cloudflare. Secrets (`ai-key.txt`, portal key) never committed.
- Teacher can delete any student's data and wipe a class at year end.
- Short data-practices note for district review, copied from the other apps and edited.
- Add a Read-Aloud row per student to the existing portal Sheet (`Student Email | App | Username | Login URL`) so students find their login the same way. Optional password reset via `pb_hooks/portal.pb.js`, same pattern.

## 6. Copyright handling

- Book text and audio stored on the server. Students only ever receive the currently released passage, plus already-read passages the teacher chooses to keep visible.
- No full-book download or export for students. Enforced by server rules, not just the UI.
- Audio files are served the same way: per passage, signed and short-lived.
- Teacher uploads only books and audio they have the right to use in class. Public-domain titles work freely.
- Text selection and copy disabled by default (light deterrent, not security).

## 7. Phases

**Phase 0: Foundation** (BUILT on the laptop and tested locally. Not yet installed on the server, tunnel and real-Chromebook test still to do. See `SETUP.md`.)
Project skeleton copied from the Skyfray layout. PocketBase, teacher signup, teacher-created student accounts, class and join code, tunnel hostname, test on a real school Chromebook (filter, SSE).

**Phase 1: Text ingest** (BUILT and tested locally; deploy with `dev\update-server.ps1`, then try a real book)
PDF or text upload in the browser (pdf.js self-hosted in `pb_public/vendor`), repeated page headers and page numbers removed, hyphenated line ends joined, chapters found ("Chapter N", number words, bare numbers, prologue/epilogue, Part dividers skipped, contents lines ignored, front/back matter unticked), passages are **whole chapters only** (decision: no word-count cutting; the old splitter code remains in `ingest.js` but the page no longer offers it); chapter headings with reading mistakes still found; "Part 1", "Part One" and "Part I" count as chapters (also when they are only a white-on-grey picture page in a scan: OCR re-reads near-empty pages for light letters, glued "PARTI" and an unread number are handled, a caps line above becomes the title) when a book has no "Chapter N" headings; the teacher can say what headings start with; "New chapter starts here" between paragraphs; **Contents-list layout splitter: BUILT** (for text PDFs whose Part/chapter titles are pictures: contents list + blank divider pages + chapters that start lower on the page; no AI; matched 19 parts and 108 chapters of "Two Degrees"; the teacher picks Parts or chapters). **AI chapter finder: BUILT** (the page sends "number|words|first words" lines to Claude Haiku 5.5, windows of 1,200 paragraphs, answer validated, built-in search as fallback; this is the main path now that the teacher's book is a proper text PDF). **AI reads scanned pages by sight: BUILT** (`ocr/vision-lib.mjs`: each page picture goes to Claude Haiku 5.5 or Sonnet 5.5, teacher's choice, returns headings and paragraphs; handles picture divider pages; failed pages are marked; PocketBase passes the key with each job, the reader keeps nothing; found because Tesseract could not do picture dividers or poor print). **AI clean-up of OCR text: BUILT** (the cheaper fallback for plain OCR) (Claude Haiku 5.5 via `pb_hooks/ai_lib.js`, key in `ai-key.txt`, run automatically after the OCR step when ticked, no per-change approval; only book text is sent; each corrected paragraph is only accepted if it stays close to the original, otherwise the original is kept), review screen (edit, join, new chapter, include/exclude), saved books (edit passage, rename chapter, details, delete). Teacher-only routes; students get nothing yet. **Scanned PDFs: BUILT** (needs `dev\install-ocr.ps1` once on the server). The page notices a scan, the PDF is sent to PocketBase (`/api/ra-ocr`), the OCR service reads it page by page (shows progress), the page collects the lines and builds chapters as for a text PDF, and the PDF is deleted the moment the result is collected (or after 6 hours). Own service, separate from the Phase 6 audio service. Not done: .docx.

**Phase 2: Live read (MVP centerpiece)** (BUILT, first cut: tested locally with a pretend class; not yet on the server or a real Chromebook. Sync is by polling every 2 s, not SSE: collections are locked so students cannot subscribe, and polling works through school filters. Audio-driven position comes in the audio phase; for now the clock is speed (words/min) plus the teacher clicking a line.)
Teacher console, synced highlight and scroll, WPM control, passage release and gating, projector view, accessibility settings.

**Phase 3: Word tools**
Tap-to-define, pronunciation, glossary, heatmap (ELL translation parked). **BUILT (Dec 2026):** teacher word list per book (`vocab`, by hand or AI-suggested then approved), student tap sheet with the teacher's kid-friendly definition (plurals and -ed/-ing find the base word), hear the word and the definition (browser voice; Kokoro audio later), My words (`glossary`), and a per-class heatmap of taps (`lookups`) with define-it-now. Fallback for undefined words: a bundled offline dictionary (WordNet, 77k words, `pb_hooks/dict`, per-book switch), labelled as the dictionary's. No outside dictionary: a tap sends nothing off the server. Only words in the released chapter can be looked up. `pb_hooks/words_lib.js`, `pb_public/words.js`, `dev/test-words.mjs`.

**Phase 4: Checkpoints**
Comprehension and infer questions, pulse check, AI drafting, results view. **BUILT (Dec 2026):** `checkpoints`, `responses`, `pulses` tables; teacher Questions card on a book (hand-written or AI-drafted then approved); console panel with Ask now / Close, live tally, pause-and-infer auto-pause when the class reaches its paragraph, pulse board; student question sheet (multiple choice marked at once, written answers editable while open) and pulse buttons; per-class Question results. `pb_hooks/check_lib.js`, `pb_public/checks.js`, `dev/test-checks.mjs`. **Added (Dec 2026):** suggested answers on written questions; teacher-approved chapter summaries (`summaries`) so drafted questions can reach back to earlier chapters without sending the whole book (never later ones); AI marking of written answers (full / partial / none, generous about spelling), only on the teacher's button, anonymous, teacher can override; students do not see marks. This is the one case where student-written text leaves the server. Word taps: only dictionary or teacher-listed words; little words (the, and, to, is...) and names are not tappable. Not built: export of results (comes with the CSV/PDF export phase). The pulse check was later replaced by reactions (section 13).

**Phase 5: Student voice**
Submission box, teacher inbox with star/group/show-to-class.

**Phase 6: Audio**
Sidecar setup, Kokoro TTS per passage with timestamps, audio-driven highlight, in-app recording, Whisper alignment of recordings and DRM-free audiobooks, sub mode. **BUILT (Dec 2026):** audiobook alignment and playback, and **in-app recording** (the Audiobook card: pick a chapter, read from the text on screen, listen back, send; 16 kHz WAV; matched to that chapter alone and wins over the audiobook for it; `pb_public/recorder.js`, `dev/test-record.mjs`). **Sub codes: BUILT** (Dec 2026): the teacher makes a code on the main page; a substitute signs in with it and runs the classes until the end of that day, with nothing destructive and no past records (`pb_hooks/sub_lib.js`, `pb_public/sub.js`, `dev/test-sub.mjs`). Sketching and word meanings can each be turned off per class (console Settings tab). Not built: Kokoro TTS.

**Phase 7: Sketch and camera**
Canvas, camera capture, crop, storage and teacher gallery. **BUILT (Dec 2026):** the canvas and gallery (section 13), and **📷 Photo** on the sketch pad and tablet pad: camera, drag a box to crop, the picture lands on the pad to draw over and send ("No faces" warning; sent as JPEG; deleted with other sketches after 60 days). `pb_public/camera.js`.

**Phase 8: Trackers**
Character and setting tracker with passage anchors. **BUILT (Dec 2026):** a **Tracker** tab beside the text (character or place, name, note; kept with the chapter and the words being read; stays with the book; private to the student and their teacher), a gathered-by-name list on the class page, and in the class report. `pb_hooks/tracker_lib.js`, `pb_public/tracker.js`, `dev/test-tracker.mjs`.

**Phase 9: Dashboard and export**
Per-class and per-student views, CSV/PDF export (no Google export). **BUILT (Dec 2026):** **Class report** on the class page: one row per student (answers, multiple choice right, written marks, comments, reactions, sketches, words looked up, time away), a page for each student, two spreadsheet files (totals; every answer and comment) made in the teacher's browser, and Print or save as PDF. `pb_hooks/report_lib.js`, `pb_public/report.js`, `dev/test-report.mjs`. Attendance is not recorded, so "nothing sent" does not mean absent.

**MVP = Phases 0 to 3**, then pilot in class. Phase 6 can move earlier if you want audio sooner, since it is independent of Phases 4 and 5.

## 8. Risks

| Risk | Mitigation |
|---|---|
| District filter blocks the new subdomain | Same tunnel and domain as the other apps, which already work. Test early. Ask IT to allowlist. |
| Home server down during class | Restart script, health check, teacher can still read from the book. Consider a UPS. |
| GPU shared with other projects | Sidecar queues jobs, runs only on demand, unloads models when idle. |
| PDF chapter detection wrong on odd formatting | Review screen always shown. Manual split tool. |
| Scanned PDFs without text | Server OCR (Phase 1). Quality depends on the scan, so the review screen matters. |
| Alignment errors on recordings (ad-libs, skipped words) | Teacher can fix timestamps on a review screen. Fall back to WPM pacing for that passage. |
| Clock drift between devices | Server offset at connect, periodic resync. |
| Student distraction (lookups, doodling) | Teacher toggles lookups and sketch off per passage. |

## 9. Last-minute suggestions

1. **Record-once, reuse:** read live, hit record, auto-align, replay on sub days. Plan covers it in Phase 6.
2. **Projector view:** cheap and useful, included in Phase 2.
3. **"Previously on..." recap:** AI-drafted summary of the last passage shown at the start of the next session, teacher-approved.
4. **Absent-student catch-up:** a returning student gets the passages they missed in a teacher-controlled history view, same gating rules.
5. **Kokoro voices:** pick one or two good voices and test them on real passages before committing. Kokoro is great for narration and pronunciation but may stumble on invented fantasy names, so add a per-book pronunciation list (same idea as `pronunciations.csv` in `C:\chatterbox`).

## 10. Answered

- Subdomain: `read.learningwithloomer.ca`.
- Server is the PC with the 3080 (5600X, 32 GB). Kokoro is installed there; how it is exposed (HTTP or Python library) is not yet known.
- ELL languages (for later): Arabic, Russian, Punjabi, Turkish, audio-first. Parked.
- Books: any source (PDF with text, scans, public domain). OCR therefore moves from "later add" to a planned Phase 1 stretch item.

- Class size: 22 to 23 students per session. Design and load-test for **30**.
- Headphones: **every student has them.** Per-student audio playback is in scope (Phase 6), not just room speakers.
- Export: CSV and PDF only. No Google export.
- Kokoro: installed on the server as a Python package (`kokoro` 0.9.4, venv in `C:\shattered-voice`), used by Skyfray's "Listen" speech service in `C:\shattered-sky-server\voice\` (`service.py`, `store.py`, localhost-only on port 8092, PocketBase is the only caller, models in `C:\shattered-voice\models`). Ports 8090 to 8092 and 8787 are taken.

## 11. Open questions

None blocking. Phase 6 needs an audio-sidecar decision, see section 3 addendum.

### Audio sidecar addendum (decided)

- **Do not touch the working Skyfray voice service.** Read-Aloud gets its own small service, copied from the same pattern (`service.py` plus `store.py` queue and saved audio), on a new localhost-only port (**8093**, never exposed through the tunnel). PocketBase is its only caller, using a key file like `voice-key.txt`.
- It reuses the existing Kokoro venv and downloaded model (no second 300 MB download), or its own venv if the two apps need different package versions.
- Kokoro 0.9.x gives per-word timestamps for English voices, which drives the highlight when TTS audio plays.
- Whisper (forced alignment for recordings and DRM-free audiobooks) is a new install in this service. (OCR turned out not to need it: it is its own small Node service, `ocr/`.) One GPU, one job at a time, models unloaded when idle so Skyfray Listen still has the card.
- **Server health:** the Skyfray notes say the server had random restarts, bad downloads and a memory-test warning. Before installing anything new on it: MemTest86 four clean passes, a fresh backup, install outside class time. Same rules as `voice/README.md`.
- **Headphones:** each student's Chromebook plays the passage audio itself, synced to the session clock (drift correction by nudging playback rate or seeking when off by more than ~150 ms). Room speakers become optional. Audio is fetched per passage and cached in the browser, so 30 devices do not stream live.

## 13. Student screen redesign (all six pieces built)

Chosen from dev/mockups/student-views.html: layout B (tabs beside the text, reactions under it).

Decided:
- Questions no longer pause the reading. It pauses only when the teacher says so. "Later" keeps the question waiting.
- Comments go only to the teacher, who can put chosen ones on screen for discussion. One Send button (no Ask/Comment split).
- Reactions are tallied for the teacher. No hand-up emoji. A tap highlights the button, starts a cooldown, and leaves the emoji at that spot in the student's own text. The teacher can switch on a view of where everyone reacted.
- Sketch: eraser, colours, fill, basic shapes, larger pad option. A sent sketch is saved as a picture under the pad; the student can start another or reopen a sent one.
- Track leaving the page or switching tabs or windows: how often and for how long.

Build order:
1. New layout; questions do not pause; Later. **BUILT** (the Discuss and Sketch tabs appear with their pieces; sent questions stay open until the teacher closes them or releases another chapter).
2. Discuss: Send box, teacher inbox, show for discussion. **BUILT** (`pb_hooks/discuss_lib.js`, `pb_public/discuss.js`; 500 letters, 40 per student per reading; the class page lists what was sent; the projector view now hides all teacher cards).
3. Reactions: cooldown, markers in the text, teacher tally and overlay (replaces the pulse check). **BUILT** (`pb_hooks/react_lib.js`, `pb_public/react.js`; love it, funny, surprised, sad, I wonder, confused; marks and tally cover the chapter being read).
4. Sketch pad and teacher gallery. **BUILT** (`pb_hooks/sketch_lib.js`, `pb_public/sketch.js`; 20 new sketches per student per reading; a sketch changed by its student comes off the screen until shown again; kept 60 days from last sent).
5. Away tracking. **BUILT** (`pb_hooks/away_lib.js`, `pb_public/away.js`; timed by the server; a closed tab counts until they return or the reading ends; kept 60 days).
6. Tablet as sketch pad. **BUILT** (`pb_hooks/pad_lib.js`, `pb_public/pad.html`, `pad.js`; typed four-character code, good once for 5 minutes, at `/pad`; no QR code yet).

Also decided:
- Discussion picks show on the projector and students' screens, without names. Each comment is tagged with the line being read when it was sent.
- Reactions: 30 second cooldown. They replace the pulse check, with a "confused" face added. The teacher's view shows names on hover and is never projected.
- Sketches: reopening updates the old picture; there is an undo button. Kept 60 days. The teacher can show one to the class without the name.
- Away tracking: only during live reading, gaps under 3 seconds ignored, and students are told it is tracked.
- Tablets are school tablets used with styluses.

## 12. Parked: ELL support (revisit after pilot)

Kept so nothing is lost. None of this is built until you say so.

- Languages: Arabic, Russian, Punjabi, Turkish. Many students cannot read their home language, so definitions must be **heard**, not just shown. No full-book translation.
- Per word: buttons for hear the word, hear the English definition, hear it in my language. Optional picture or emoji.
- Translations and audio **pre-generated per passage** for uncommon words, cached, no student identity sent anywhere. Teacher can review and mark a language as spot-checked.
- Kokoro has **no** Arabic, Russian, Punjabi or Turkish voices. Candidates: Meta MMS-TTS (local, functional quality), Piper (ar/ru/tr), Edge neural voices (online, more natural, vocab text only). Bake-off of ~20 words per language decides.
- Open questions then: Punjabi script (Gurmukhi vs Shahmukhi), a fluent speaker to spot-check, headphones.
- **Cheap prep now:** `users.home_language` stays as an optional field and word-lookup UI keeps room for extra buttons. Nothing else.
