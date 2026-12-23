# Read-Aloud: setup and use

Self-hosted **PocketBase** app with a plain HTML, CSS and JavaScript page, built the same way as Skyfray and Beau Monde!.
**Status: Phase 0 (accounts) only.** Teachers and students can sign in; the reading screens come in later phases (see `PLAN.md`).

| Thing | Value |
|---|---|
| Local port (server computer only) | `8094` (8090 to 8092 and 8787 are used by other apps; 8093 is reserved for the audio service) |
| Public address | `https://read.learningwithloomer.ca` (Cloudflare Tunnel to `http://127.0.0.1:8094`) |
| Windows task | `ReadAloudServer` (starts with the computer) |
| Data | `pb_data\` (never commit, never share: holds student names and logins) |

## Try it on this computer (throwaway data)

```powershell
node dev/demo-server.mjs
```

Open `http://127.0.0.1:8198/`. Teacher: `teacher@demo.example` / `demo-teacher-pass`. Student logins are printed in the window. Ctrl+C erases everything.

## Install on the server computer (once)

Do it outside class time. Before installing anything on this server, follow the health checks in `C:\shattered-sky-server\voice\README.md` (memory test, a fresh backup).

1. Get the files onto the server, in `C:\read-aloud`:

   ```powershell
   git clone https://github.com/MrLooms/read-aloud.git C:\read-aloud
   Copy-Item C:\shattered-sky-server\pocketbase.exe C:\read-aloud\pocketbase.exe
   ```

   `pocketbase.exe` is not in git (it is large), so copy it from the Skyfray folder. Later updates come with `git pull`, which `dev\update-server.ps1` runs for you. (No GitHub? Copy the whole folder by hand instead; `pocketbase.exe` must be in it.)
2. Make the first admin login (this is the PocketBase admin, not a teacher):

   ```powershell
   .\pocketbase.exe superuser upsert YOU@EXAMPLE.COM A-LONG-PASSWORD
   ```

   Save the email on line 1 and the password on line 2 of `dev\server-admin.txt`. It is never committed.
3. In PowerShell **as administrator**, in this folder:

   ```powershell
   powershell -ExecutionPolicy Bypass -File dev\install-server.ps1 -BackupFolder "E:\ReadAloudBackups"
   ```

   This starts Read-Aloud with the computer on port 8094. It does not touch any other app.
4. Add the hostname to the Cloudflare Tunnel: `read.learningwithloomer.ca` to `http://127.0.0.1:8094`.
5. Apply the server settings (nightly backups, rate limits, no visitor addresses in logs):

   ```powershell
   node dev/server-setup.mjs https://read.learningwithloomer.ca
   ```

6. **Make the first teacher account (the owner).** Open `http://127.0.0.1:8094/_/` on the server, sign in with the admin login, open the `teachers` collection, and add a record: your name, email and password. The first teacher is automatically the owner.
7. Sign in at `https://read.learningwithloomer.ca` (Teacher tab). Open **Accounts** to make invite codes for other teachers. Each code works once and runs out in 14 days.

## Day to day

- **Add a class:** teacher page, "Add a class". Each class gets a 6-letter class code.
- **Add students:** open the class, type one name per line. Only the first name and last initial are kept. Each student gets a username (initials and 4 digits, like `aw4821`) and a **one-time password**. They are shown **once**: print the cards or copy them. The student must choose their own password at first sign in.
- **Forgot password:** open the class, "New password" next to the student.
- **Remove a student:** keeps their account but takes them out of the class. They can be put back or deleted for good.
- **Class code:** students already in one of your classes can join another of your classes with its code. "Lock joining" turns that off.

## Student login portal (optional)

The Google Sheet portal in `C:\accounts` lists each student's logins per app. Add rows with App = `Read-Aloud` and the Login URL `https://read.learningwithloomer.ca`.

To let the portal reset passwords (only for the **owner's** students):

```powershell
node dev/make-portal-key.mjs
```

Then add `READALOUD_KEY` = the contents of `portal-key.txt` to the portal's Script Properties, and have it call `POST /api/portal/reset-password` with header `X-Portal-Key`. Without `portal-key.txt` the route is off. Never put the key in the Sheet or in git. (The portal's Apps Script needs a small addition for this app, like the ones for Beau Monde! and Skyfray. That is not done yet.)

- **Add a book:** teacher page, "My books", "Add a book". Choose a PDF or text file (or paste text). Every chapter becomes one passage (no word-count cutting). The page finds chapters by itself ("Chapter 1", "Part 1", "Part One", "Day 3" and so on, even when a scan misread a letter). If your book marks chapters in an unusual way, type how a heading starts (for example `Day`) and press "Find chapters again". The file is read in your browser. Check the chapters (untick title pages and thank-yous). Fix anything wrong with "Edit the text" (typos are underlined), "Join with the chapter above", or "New chapter starts here" between two paragraphs. Then press **Save book**. Scanned books (pictures of pages) are read by the server: see the next sections. Try it first with `node dev/make-sample-pdf.mjs sample.pdf` (an invented story).
- **Fix a saved book:** open it from "My books" to edit a passage, rename a chapter, change the details, or delete the book.

## Check everything is working

On the server: `powershell -ExecutionPolicy Bypass -File dev\check-server.ps1` lists what is running and which keys are in place, and changes nothing. Add `-TestAi` to also make one tiny real call to the AI (about a hundredth of a cent) and confirm the key works.

## Audiobook (lockstep audio and text)

Needs: an NVIDIA GPU (the RTX 3080 is fine) and an internet connection once. Python 3.14 as the default is fine: this makes its own Python 3.12 environment in `audio\.venv` and leaves everything else alone. ffmpeg is not needed. Run once, in a normal PowerShell window in the project folder: `powershell -ExecutionPolicy Bypass -File dev\install-audio.ps1` (about 3 GB). It ends by checking that the GPU is usable.

Try one chapter MP3 (nothing is uploaded anywhere):
```
audio\.venv\Scripts\python.exe audio\transcribe.py "C:\path\chapter01.mp3" audio\out.json
cd ocr
node align-check.mjs ..\audio\out.json "C:\path\book.pdf"
```
It prints how much of the chapter matched the book text and spot checks of time against words. `node dev/test-align.mjs` checks the matching code itself with made-up data.

**Make it a service (once, as administrator):** open PowerShell with "Run as administrator" in the project folder and run `powershell -ExecutionPolicy Bypass -File dev\install-audio-service.ps1`. It makes `audio-key.txt`, downloads the speech model into `audio\.cache` (about 1.5 GB), starts the listener as the Windows task `ReadAloudAudio` (port 8093, this computer only, never the tunnel) and restarts the app. Then run `dev\update-server.ps1` if you have not since the last update (it adds the audio tables).

**Using it:** open a saved book, find the **Audiobook** card. Choose the chapter MP3s (any number at once; they are sent in name order), press Send recordings, and wait while the server listens (a few minutes for a whole book on the 3080; you can leave the page). Press **Match recordings to the book**: your browser matches what was heard to the book's text and shows, for each chapter, how many recordings and what percent of the words were found, with warnings. Press **Save audio**. Recordings are matched to the book wherever they fall, so several MP3s per Part, or files given out of order, are fine; anything not in the book (an intro, credits) is ignored and named.

**In class:** in the console, tick **Read with the audiobook**. The clock now follows the recording: Play, Pause and clicking a line move the audio and the highlight together, and **Speed** changes the playback speed (70-130%). Each student sees **Join the audio (use headphones)** and taps it once (Chrome only allows sound after a tap); after that their sound follows the class clock and corrects itself if it drifts. Tick **Play the sound on this computer** only if you want the teacher's computer to play it too (the room would hear it). Releasing the next chapter keeps the audiobook on when that chapter has audio. Students can fetch only the recordings of the chapter that is released and has the audiobook switched on.

**If the highlight stops or jumps:** open the book, then **Match** and **Save** the chapter again (nothing is listened to twice). If it still happens, run this on the server computer with a few words from where it goes wrong, and keep the output:

```powershell
node dev/check-audio-map.mjs "Akira thought. Not"
```

**Recording it yourself:** on a saved book, in the Audiobook card, pick a chapter under **Read a chapter yourself** and press **Record**. The chapter's text is on screen: **Start recording**, read, **Pause** if interrupted, **Stop**, listen back, **Send this recording**. Allow the microphone when the browser asks. When the card says it has been listened to, press **Match recordings to the book** and **Save audio**. Your reading then plays for that chapter, even if the audiobook also covers it (your newest one wins). Files are about 2 MB a minute. Recording needs the audiobook listener (above) and a secure address (the https one, or on the server itself).

## A substitute teacher

On your main page, **Sub code** -> **Make a sub code**. The code is shown once. On the sign-in page the sub presses **Use a sub code** and types it. It works once, must be used within 24 hours, and lasts until midnight (server time) of the day it is used. You can make up to five, so leave a spare, and **Cancel** any of them; changing your password cancels them all.

The sub can: open your classes, start a reading, play, pause, move and change chapter, play the audiobook or your recording on their computer, open the Reading screen, ask your questions, and see and show the comments and sketches sent during that reading (with names), plus reactions and time away for it. They cannot delete, mark, add or change students, classes or books, see join codes, reports, past records or word lists, use the AI, or download.

The sub must keep the tab open all day: closing it signs them out and the code is spent. Leave your sub only the code, never your password, and do not put the code where students can read it. Check that your school allows a substitute to see student work.

## Turning things off

During a reading, **Settings** tab, **Students in this class can**: untick **Tap words for meanings** or **Sketch**. It applies to that class only and stays that way until you tick it again. Sketches already sent are kept.

## Reading together (live read)

On a class page, **Reading together** remembers where the class is: it preselects the chapter you did not finish, or the one after the last you did. Tick whether students can reread earlier chapters, then **Start reading**. A chapter you did not finish opens where you stopped (**To the start** goes back to its beginning). To read a different chapter, end the reading and start it from here. The console is your control window. Play/Pause (also the space bar), speed, the audiobook and **Reading screen** stay at the top, and a **Next chapter** button appears there when you reach the end of a chapter; below them are four tabs: **Text** (click a line to move the class there; where students reacted), **Responses** (questions, discussion, sketches, with a count of new ones), **Class** (reaction counts, time away, words looked up) and **Settings** (auto-ask, pause on a question, reading settings, **End the reading**).

**On the projector:** set Windows to **Extend** the screen (Windows key + P), not Duplicate. Press **Reading screen**, drag the new window to the projector and press **Full screen** (Esc leaves it). It shows only the text, the highlight, and any discussion pick or sketch you chose to show, and follows the control window, which must stay open. The sound plays from the control window. Text size and colours on the reading screen are set on that screen, before going full screen. If nothing opens, allow pop-ups for this site. Students' Chromebooks switch to the reading by themselves (they ask the server every 2 seconds) and highlight the line the class is on; scrolling away shows "Back to where the class is". Each person has their own Reading settings (size, font, spacing, colours, what the highlight follows: the whole line, word by word, or the line with the word picked out; highlight style; scrolling), saved on that device. Students receive only the released chapter, never the book. This needs the new `sessions` table: run `dev\update-server.ps1` as usual (migrations run on restart).

## Sketches

Students have a **Sketch** tab beside the text: pen, eraser, fill, line, box, circle, ten colours, three line sizes, undo, and **Bigger** to fill the screen. **Send** puts the picture under the pad; they can start another, or tap a sent one to change it and send it again (up to 20 new ones each reading). Your **Sketches** card in the reading console shows them with names (tap to enlarge). **Show to class** puts one on the projector and students' screens without the name; if its student changes it, it comes off until you show it again. The class page lists all of them. They are deleted 60 days after they were last sent, and none is sent to the AI.

### A tablet as the sketch pad

On the computer a student opens **Sketch** and presses **Use a tablet**. On the tablet they go to `read.learningwithloomer.ca/pad` (bookmark it or add it to the home screen) and type the four characters. The tablet becomes a drawing pad only: no sign in, no story text. What they send from it appears under the pad on their computer and in your gallery within a few seconds; strokes are not shown live. A code works once and lasts 5 minutes. The link ends when the reading ends, when the student disconnects or signs out, or when they ask for a new code. **Time away** does not watch the tablet.

**Photo of a paper drawing:** **📷 Photo** on the sketch pad (or the tablet) opens the camera. The student takes the picture, drags a box round the drawing and presses **Use this**; it lands on the pad, where they can draw over it before sending. The first time, the browser asks to allow the camera. If your school blocks camera use on the Chromebooks, the button says the camera is blocked: that is a setting for whoever manages the devices. Photos are stored and deleted like other sketches.

## Time away

During a reading the app notes when a student leaves the page (another tab or window, the screen closed, or the tab shut) and when they are back. Absences under 3 seconds are ignored, and students see a line saying you can tell. The **Time away** card in the reading console shows how many times and how long, and who is away now; the class page keeps past readings for 60 days. It cannot see where they went, and it also counts innocent things such as clicking the Chromebook's address bar or clock for more than 3 seconds. Time after a student signs out is not counted.

## Characters and places

During a reading students have a **Tracker** tab beside the text: choose Character or Place, type a name, write what they noticed, **Add**. Each note remembers the chapter and the words being read. Notes stay with the book from one class to the next, and only that student and you see them. On the class page, **Characters and places students noted** gathers everyone's notes by name, with who wrote each; you can delete any. They are counted in the class report too.

## Class report

On a class page, **Class report**: one line for each student over the last 7 days, 30 days, or everything kept. Press a name for that student's answers, comments, reactions and words looked up. **Spreadsheet: totals** and **Spreadsheet: every answer and comment** download CSV files (they open in Excel or Google Sheets); **Print or save as PDF** prints the page you are on. **Nothing sent** means no answers, comments, reactions or sketches in that time; the app does not record attendance, so check whether they were there. Time away and sketches are only kept for 60 days. The downloaded files hold student names and writing: keep them as you would marks.

## Word help (tap a word)

On a saved book, the **Word help** card holds the words students can look up. Add words by hand, or pick a chapter and press **Suggest words with AI** (only that chapter's text is sent; no student information). The AI's definitions are only suggestions: read them, change them, untick any you do not want, then add them. A student taps a word while reading and sees your definition, can hear the word and the definition (the computer's own voice), and can keep it in **My words**. Only nouns, verbs, adjectives and adverbs can be tapped: little words (the, and, to, is) and names are not, unless you add them to the word list. A word you have not defined shows a plain meaning from the bundled dictionary (Princeton WordNet, kept in `pb_hooks/dict`, no internet needed), marked "From the dictionary. It might not match this story." These meanings are not written for children and can pick the wrong sense, so define the words that matter; yours always win. Untick "Show a dictionary meaning" on the Word help card to turn the dictionary off for a book. To rebuild the dictionary: `npm i wordnet-db` somewhere, then `node dev/build-dictionary.mjs <that folder>/node_modules/wordnet-db/dict`. During a reading, the **Words students looked up** card in the console shows which words the most students tapped, with a button to define each one right there. Taps are kept per class and chapter; nothing about them leaves the server.

## Questions and reactions

On a saved book, the **Questions** card holds what you ask the class: multiple choice (one right answer), short answer, and **pause and infer** (tied to a paragraph). Write them by hand, or pick a chapter and press **Draft questions with AI** (only that chapter's text is sent; no student information), then untick any you do not want. During a reading, the console shows the chapter's questions with **Ask now**. The question appears on every student's screen; a multiple choice answer shows them right or wrong at once, a written answer can be changed until you close the question. You see the tally (or each written answer with the name) live. Any question can be given a spot (**Ask after paragraph**; the AI suggests one for each draft). With **Ask questions automatically at their spots** ticked in the console (on by default), the question opens when the class reaches the end of that paragraph; the reading carries on unless **Pause the reading when a question goes out** is ticked. This needs your control window open, and jumping ahead with a click does not fire it. Releasing another chapter closes any open question. Under the text, students have six **reaction** buttons (love it, funny, surprised, sad, I wonder, confused). A tap lights the button, puts the emoji over the word they were on (only on their own screen) and makes them wait 30 seconds before the next one. The **Reactions** card in the console counts them for the chapter being read (hover for names) and lists who was confused in the last 3 minutes. Tick **Show on the text where students reacted** to see the emojis over the words (hover for names); the reading screen never shows them. The class page has a **Question results** card for each book. Answers are removed with the question, and with the book.

### Suggested answers, summaries and marking

Short answer and pause-and-infer questions can carry a **suggested answer** (the AI drafts one; only you see it). Under **Chapter summaries** on the Questions card, draft a summary per chapter, check the wording and **Save and approve** (or approve all drafts). Drafted questions for a chapter then get the approved summaries of the chapters before it, never later ones. On a written question (in the console or **Question results**), **Mark with AI** marks the unmarked answers full, partial or none with a short note, ignoring spelling and grammar. Change any mark with the three buttons; your marks are never overwritten, and a student changing an answer clears its mark. Students do not see marks.

**What leaves the server when you press Mark with AI:** the question, your suggested answer, the chapter and earlier summaries, and the answers as a numbered list with no names or accounts. Emails, long numbers and classmates' first names are removed (a name that also appears in the story stays, and a nickname or surname a student types would not be caught). Check that this fits your school's privacy rules.

## Books with a contents list and no printed headings (text PDFs)

Some books print their Part and chapter titles as pictures, so the PDF's text has no headings at all. If the PDF has a contents list near the front (a run of short title lines, with "Part 1: ..." or "Epilogue" entries) and a **blank page before each Part**, the page uses those instead of searching for headings: the n-th contents entry for a Part is matched to the n-th blank divider page, and each chapter is matched to the pages that start lower down than usual (room for a title picture) when their count agrees with the contents list. The review screen says what it matched. "How to split the book" chooses **one passage for each Part** (default) or **for each chapter** (titles come from the contents list), or falls back to searching the text. Author's note, acknowledgements and similar are separate unticked pieces. This is tried first for any text PDF; if the book is not shaped this way it is skipped and the AI or built-in search is used. It uses no AI and sends nothing anywhere. It matched all 19 parts and 108 chapters of the first book it was tried on.

## AI finds the chapters and parts (works for any book)

With `ai-key.txt` in place, Add a book has a ticked box **"Find chapters and parts with AI"**. It works on any source (text PDF, .txt, pasted text, or a scan once read). The page sends the Claude AI (Haiku 5.5) one short line per paragraph (the paragraph number, its word count and its first few words, never the whole book). The AI says where each chapter or part starts and where its story text begins, and which pieces are not story (contents, copyright, about the author, which are unticked). The page checks the answer (numbers in range, in order) and builds one passage per chapter. If the book has chapters inside parts, the chapters are used with the part in the title. The review screen says how many the AI found and how many the built-in search finds; if the AI fails or finds nothing, the built-in search is used. "Find chapters again" repeats it, and the "Chapter headings start with" box is passed to the AI as a hint. Cost is a few cents for a novel. A text PDF made from a scan (searchable PDF) is read as text, so it skips scanning entirely.

## AI reads scanned pages by sight (best for scans, optional)

With `ai-key.txt` in place (see the next section) and the scanned-book reader set up, the Add a book screen offers **"AI reads the page pictures"** for scanned PDFs, with a choice of Haiku 5.5 (cheapest) or Sonnet 5.5 (more careful). Each page is drawn as a picture and sent to the Claude API, which returns the headings and paragraphs. This finds chapter and part pages that are only pictures ("PART I" in white letters on a textured page), keeps the commas and quotes, and ignores running headers and page numbers. When it finishes the page shows roughly what it cost (an estimate from the token counts; the real figure is on console.anthropic.com under Usage). My estimate before measuring: under a dollar for a novel with Haiku, a few dollars with Sonnet. Try 10 pages of your book with each model and keep the cheaper one that reads well. It copies the page as printed, so it can still slip: skim a few chapters against the book. A page that fails after retries is left as "[Page N could not be read]" in the text and named in the notice. "Plain letter reading (OCR)" is still there for when you do not want to send pages to the AI. Environment knobs for the reader: `VISION_PARALLEL` (pages at once, default 4), `VISION_EDGE` (picture size, default 2000). The reader never keeps the key: PocketBase passes it with each job.

## AI clean-up of scans (optional)

After a scan is read, the page can send the book text to the Claude AI (Haiku 5.5) to fix wrong letters and missing commas, with no approval step; you read the result on the review screen. Only the book text goes out, never anything about students. It costs about 10 cents for a long novel. To switch it on, put an Anthropic API key (from console.anthropic.com) in a file called `ai-key.txt` in the server folder (the folder with `pocketbase.exe`), on one line, then run `dev\restart-server.ps1`. Without the file the option simply does not appear. A paragraph the AI changes too much is ignored and the scan text is kept. There is a limit of about 2.5 million letters per teacher per day.

## Scanned books (one-time setup)

A scanned book is a PDF made of pictures of pages. The server reads the letters (OCR). Set it up once, on the server computer, as administrator:

```powershell
powershell -ExecutionPolicy Bypass -File dev\install-ocr.ps1
```

It needs Node.js (nodejs.org, LTS) and an internet connection for the first install (about 120 MB). It makes `ocr-key.txt` (a secret, never committed), installs the reader's packages, and makes a Windows task `ReadAloudOcr` that starts with the computer. The reader listens on port 8095 **on this computer only** and is never added to the Cloudflare tunnel.

- Poor scans make mistakes (wrong letters, missing commas). The reader straightens the page, evens out shading and drops words it is unsure of, which cuts the junk a lot, but it cannot invent detail that is not in the picture. Underlined words in the Edit box are the quick way to find the typos. A cleaner scan (or a text version of the book) always reads better.
- **Divider pages** (a picture page that just says "PART I", often white letters on a grey band): pages with almost no text are read a second time looking only for light letters. A caps line above ("THE SIERRA NEVADA, CALIFORNIA") becomes the part's title. If the number cannot be read, parts are numbered in order. If a divider is pure artwork with no readable words, use "Chapter headings start with" or "New chapter starts here". Switch the second look off with the environment variable `OCR_RESCUE=0`.
- A book of 300 pages takes roughly 5 to 15 minutes. The teacher keeps the page open and sees "Reading page X of Y".
- The PDF is deleted from the server as soon as the teacher's page collects the text (and after 6 hours at the latest, if it never does).
- Without this setup the upload screen says scanned books are not set up. Everything else works.
- Try it without a real book: `node dev/make-scanned-pdf.mjs scan.pdf` makes a scanned-looking PDF of an invented story.

## Update the server

Copy or pull the new files, then (as administrator):

```powershell
powershell -ExecutionPolicy Bypass -File dev\update-server.ps1
```

It makes a backup first, restarts only Read-Aloud, and checks it came back.

## Backups

The server makes a nightly backup at 3:00 AM into `pb_data\backups` (keeps 14). `install-server.ps1 -BackupFolder` also copies the newest one to another drive at 4:30 AM. Backups hold student data: keep them on a school drive.

## If something goes wrong

- **Page will not load:** on the server, `Invoke-WebRequest http://127.0.0.1:8094/api/health`. If that fails, run `dev\restart-server.ps1` as administrator. If it works but the public address does not, check the Cloudflare Tunnel.
- **"Cannot reach the server" only at school:** the district filter may be blocking the subdomain. Ask IT to allow `read.learningwithloomer.ca`.
- **Update broke something:** the backup is in `pb_data\backups\before-update-*.zip`. Restore it from the PocketBase admin screen (`/_/`, Settings, Backups).
- **"The scanned-book reader is not running":** open Task Scheduler and start `ReadAloudOcr`, or run `dev\restart-server.ps1`. Check `http://127.0.0.1:8095/health` on the server computer.
- **Port in use:** another app is on 8094. Nothing was installed. Pick another port in `install-server.ps1`, `restart-server.ps1`, `update-server.ps1` and `server-setup.mjs`.

## Checks for whoever changes the code

- `node dev/test-accounts.mjs` runs the account rules against a throwaway server (about 40 checks). Run it after every change to `pb_hooks` or `pb_migrations`.
- `node dev/test-checks.mjs` checks the questions, answers and results (pretend AI). `node dev/test-react.mjs` checks reactions. `node dev/test-words.mjs` checks the word tools: definitions, glossary privacy, the heatmap and the AI suggestions (pretend AI). `node dev/test-live.mjs` checks the live read: who may start it, what students may see, the clock, releasing chapters. `node dev/test-vision.mjs` checks reading pages by sight against a pretend AI. `node dev/test-ai.mjs` checks the AI clean-up against a pretend AI (no key or cost). `node dev/test-ocr.mjs` (after `cd ocr && npm install`) sends a scanned PDF through PocketBase and the reader and checks the chapters and wording that come out. About a minute.
- `node dev/test-books.mjs` runs the book rules (who may see and change a book, limits, deleting), and `node dev/test-ingest.mjs` checks chapter detection and passage splitting. Neither touches real data.
- `pb_public/vendor` holds pdf.js (Apache licence) so the PDF reader loads from this server, not an outside site. The files end in `.js` on purpose, so every web server sends them as JavaScript.
- Never commit `pb_data`, passwords, student lists, `portal-key.txt`, `ai-key.txt` or anything in `books/`.
