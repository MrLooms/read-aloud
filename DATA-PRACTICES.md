# Read-Aloud: what it does with student information

Teacher: ______________________  School: ______________________  Date: ____________

## What it is

A web page students use on school devices to follow a class novel while their teacher reads it. It was built by the teacher and runs on the teacher's own computer at home, reached over an encrypted (HTTPS) connection that passes through Cloudflare. It is not a commercial product. There are no ads, no analytics and no tracking across other websites.

## Accounts

- Students have **no email address** in the app. The teacher creates each account from a name, and only the **first name and last initial** are kept.
- Each student gets a made-up username and chooses a password. Passwords are stored scrambled; nobody can read them.
- The teacher signs in with an email address and password.

## What is recorded about a student

| Information | Who sees it | How long it is kept |
|---|---|---|
| Answers to questions, and marks | The student's teacher (marks are not shown to students) | Until the student or class is deleted |
| Questions and comments sent during reading | Teacher, with name. The teacher can show one to the class **without the name** | Until deleted |
| Reactions (for example "confused") and where in the text | Teacher | Until deleted |
| Words looked up, and saved words | Teacher (lookups), the student (saved words) | Until deleted |
| Notes on characters and places | The student and teacher | Until deleted |
| Drawings, and photos of paper drawings | Teacher, with name. Can be shown to the class without the name | 60 days, or sooner if deleted |
| **Time away:** when a student leaves the reading page during a reading, and for how long | Teacher | 60 days |

Students are told on the reading page that their teacher can see if they leave it. The app cannot see what a student does elsewhere, only that the page was left.

## Camera and microphone

- **Camera:** only if a student presses **Photo** to send a drawing. The screen says "No faces. Just your drawing." This is an instruction, not something the app can check. No video is recorded or sent.
- **Microphone:** never used for students. The teacher can record their own reading.

## Who else receives information

- **Artificial intelligence (Anthropic's Claude):** used by the teacher to prepare material from the book's text (questions, word definitions, summaries, reading scanned pages). Student information is sent in one case only: when the teacher presses **Mark with AI**, the written answers to that one question are sent, numbered and without names, with email addresses, long numbers and classmates' names removed. An answer could still contain something personal that a student typed.
- **Cloudflare** carries the connection between school and the teacher's computer.
- **Reading a word aloud** uses the voice built into the browser. Depending on the voice, the browser may send that word or definition (not the student's name) to the browser's maker.
- **School login portal (only if the teacher uses it):** a Google Sheet that lists each student's logins for the class apps, so students can find them and reset a password.
- Nothing is sold or shared for any other purpose.

## Where it is stored, and protection

- On the teacher's home computer. Backups are made nightly; 14 are kept there.
- Extra copy of backups (where, if any): ______________________
- Each student can reach only their own work and the passage currently being read. A teacher reaches only their own classes.
- **Substitute teacher:** the teacher can make a one-time code, good for 24 hours, that lets a substitute run the class until that night. The substitute sees student names beside what is sent during that reading, and time away for it. They cannot delete, download, open reports or past records, or change accounts.
- **Tablet:** a student can link a school tablet with a short code. It can only send drawings.

## Deleting

The teacher can delete a single student, or a whole class, which removes their records from the app. Copies remain in backups until those are replaced (about two weeks, longer for any extra copy). A student who is only *removed* from a class keeps their account until deleted.

Planned practice: delete each class at the end of the school year.

## Questions

Ask the teacher named above. A parent can ask to see or delete their child's records.
