// Checks the Phase 1 book rules against a throwaway server.   node dev/test-books.mjs
import { startTestServer } from './test-lib.mjs';

const srv = await startTestServer(8196);
let failed = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (!ok && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
  if (!ok) failed++;
};
const call = (token, name, ...args) => srv.rpc(token, name, ...args);
const count = async (collection) => (await srv.admin('/api/collections/' + collection + '/records?perPage=1')).totalItems;

try {
  await srv.admin('/api/collections/teachers/records', { name: 'Owner T', email: 'owner@test.example', password: 'owner-pass-1', passwordConfirm: 'owner-pass-1', owner: true });
  await srv.admin('/api/collections/teachers/records', { name: 'Other T', email: 'other@test.example', password: 'other-pass-1', passwordConfirm: 'other-pass-1' });
  const t1 = await srv.signIn('teachers', 'owner@test.example', 'owner-pass-1');
  const t2 = await srv.signIn('teachers', 'other@test.example', 'other-pass-1');
  const cls = (await call(t1, 'apiTeacherAddClass', 'Period 1')).data.result;
  const logins = (await call(t1, 'apiTeacherAddStudents', cls.id, 'Alex Wahl')).data.result;
  const student = await srv.firstSignIn(logins[0]);

  const p = n => 'Paragraph one of passage ' + n + ' has some words in it.\n\nParagraph two of passage ' + n + ' has more words.';
  const chapters = [
    { title: 'Chapter 1: The Start', passages: [p(1), p(2)] },
    { title: '', passages: [p(3)] },
    { title: 'Empty one', passages: ['   ', ''] },
  ];

  // --- saving
  const saved = await call(t1, 'apiTeacherSaveBook', { title: ' The Test Book ', author: 'A. Writer', sourceNote: 'made up' }, chapters);
  const book = saved.data.result;
  check('book is saved', saved.status === 200 && book.title === 'The Test Book', saved);
  check('empty chapters are dropped, counts are right', book.chapters === 2 && book.passages === 3, book);
  check('word count adds up', book.words === 54, book);

  const open = (await call(t1, 'apiTeacherBook', book.id)).data.result;
  check('chapters come back in order with their passages', open.chapters.length === 2 && open.chapters[0].passages.length === 2 && open.chapters[1].passages.length === 1, open.chapters.map(c => c.passages.length));
  check('a chapter with no title is named for its number', open.chapters[1].title === 'Chapter 2', open.chapters.map(c => c.title));
  check('passages are numbered across the book', open.chapters.flatMap(c => c.passages.map(x => x.ord)).join() === '1,2,3');
  check('paragraph breaks are kept', open.chapters[0].passages[0].text.includes('\n\n'));
  const list = (await call(t1, 'apiTeacherBooks')).data.result;
  check('book list shows the book', list.length === 1 && list[0].id === book.id, list);

  // --- who may do what
  check('another teacher cannot open the book', (await call(t2, 'apiTeacherBook', book.id)).status === 404);
  check('another teacher does not see it in their list', (await call(t2, 'apiTeacherBooks')).data.result.length === 0);
  const pid = open.chapters[0].passages[0].id;
  check('another teacher cannot edit a passage', (await call(t2, 'apiTeacherUpdatePassage', pid, 'hacked')).status === 404);
  check('another teacher cannot rename a chapter', (await call(t2, 'apiTeacherRenameChapter', open.chapters[0].id, 'hacked')).status === 404);
  check('another teacher cannot change book details', (await call(t2, 'apiTeacherUpdateBook', book.id, { title: 'hacked' })).status === 404);
  check('another teacher cannot delete the book', (await call(t2, 'apiTeacherDeleteBook', book.id, 'The Test Book')).status === 404);
  for (const name of ['apiTeacherBooks', 'apiTeacherBook', 'apiTeacherSaveBook', 'apiTeacherUpdatePassage', 'apiTeacherDeleteBook']) {
    const r = await call(student, name, book.id, [], 'x');
    check('a student cannot call ' + name, r.status === 403, r.status);
  }
  for (const collection of ['books', 'chapters', 'passages']) {
    const r = await srv.rest(t1, '/api/collections/' + collection + '/records');
    check('the ' + collection + ' collection is locked to direct reads', r.status === 403 || r.status === 404, r.status);
    const s = await srv.rest(student, '/api/collections/' + collection + '/records');
    check('the ' + collection + ' collection is locked for students too', s.status === 403 || s.status === 404, s.status);
  }
  check('no signed-out access to book routes', (await call('', 'apiTeacherBook', book.id)).status === 401);

  // --- limits and bad input
  check('a book needs a title', (await call(t1, 'apiTeacherSaveBook', { title: '  ' }, chapters)).status === 400);
  check('a book needs some text', (await call(t1, 'apiTeacherSaveBook', { title: 'X' }, [{ title: 'a', passages: ['  '] }])).status === 400);
  check('chapters must be a list', (await call(t1, 'apiTeacherSaveBook', { title: 'X' }, 'nope')).status === 400);
  const huge = (await call(t1, 'apiTeacherSaveBook', { title: 'Huge' }, [{ title: 'a', passages: ['word '.repeat(31000)] }]));
  check('a passage over the length limit is refused', huge.status === 400 && /too long/.test(huge.data.message), huge.data);
  const whole = await call(t1, 'apiTeacherSaveBook', { title: 'Whole chapter' }, [{ title: 'a', passages: ['word '.repeat(15000)] }]);
  check('a whole long chapter (75,000 letters) can be one passage', whole.status === 200 && whole.data.result.words === 15000, whole.data);
  if (whole.status === 200) await call(t1, 'apiTeacherDeleteBook', whole.data.result.id, 'Whole chapter');
  const many = await call(t1, 'apiTeacherSaveBook', { title: 'Many' }, [{ title: 'a', passages: Array.from({ length: 3001 }, (_, i) => 'one two ' + i) }]);
  check('too many passages are refused', many.status === 400 && /too many passages/.test(many.data.message), many.data);
  check('nothing was saved by the refused books', (await call(t1, 'apiTeacherBooks')).data.result.length === 1);

  // --- editing
  const edit = await call(t1, 'apiTeacherUpdatePassage', pid, '  Fixed   text\r\n\r\n\r\nsecond   paragraph  ');
  check('a passage can be edited, spacing is tidied', edit.status === 200 && edit.data.result.text === 'Fixed text\n\nsecond paragraph' && edit.data.result.words === 4, edit.data);
  check('an empty passage is refused', (await call(t1, 'apiTeacherUpdatePassage', pid, '  \n ')).status === 400);
  const rename = await call(t1, 'apiTeacherRenameChapter', open.chapters[0].id, 'Chapter 1: Renamed');
  check('a chapter can be renamed', rename.status === 200 && (await call(t1, 'apiTeacherBook', book.id)).data.result.chapters[0].title === 'Chapter 1: Renamed');
  const info = await call(t1, 'apiTeacherUpdateBook', book.id, { title: 'Renamed Book', author: '', sourceNote: '' });
  check('book details can be changed', info.status === 200 && info.data.result.title === 'Renamed Book');
  check('the word count follows the edit', (await call(t1, 'apiTeacherBooks')).data.result[0].words === 40);

  // --- deleting
  const wrong = await call(t1, 'apiTeacherDeleteBook', book.id, 'not the title');
  check('deleting needs the exact title', wrong.status === 400);
  const before = [await count('books'), await count('chapters'), await count('passages')];
  const del = await call(t1, 'apiTeacherDeleteBook', book.id, 'Renamed Book');
  const after = [await count('books'), await count('chapters'), await count('passages')];
  check('deleting a book removes its chapters and passages', del.status === 200 && before.join() === '1,2,3' && after.join() === '0,0,0', [before, after]);

  // --- book limit
  let last;
  for (let i = 0; i < 31; i++) last = await call(t2, 'apiTeacherSaveBook', { title: 'Book ' + i }, [{ title: 'c', passages: ['some words here'] }]);
  check('a teacher can keep at most 30 books', last.status === 400 && /most books/.test(last.data.message), last.data);

  // --- removing a teacher removes their books
  await srv.admin('/api/collections/teachers/records', { name: 'Third T', email: 'third@test.example', password: 'third-pass-1', passwordConfirm: 'third-pass-1' });
  const t3 = await srv.signIn('teachers', 'third@test.example', 'third-pass-1');
  await call(t3, 'apiTeacherSaveBook', { title: 'Third' }, [{ title: 'c', passages: ['one more book'] }]);
  const booksBefore = await count('books');
  const third = (await srv.admin('/api/collections/teachers/records?filter=' + encodeURIComponent("email = 'third@test.example'"))).items[0];
  const gone = await call(t1, 'apiOwnerRemoveTeacher', third.id, 'Third T');
  const remaining = [await count('books'), await count('chapters'), await count('passages')];
  check('removing a teacher removes their books, chapters and passages', gone.status === 200 && remaining.every(n => n === booksBefore - 1), [booksBefore, remaining]);
} catch (e) {
  console.log('FAIL test crashed: ' + (e.stack || e));
  failed++;
} finally {
  srv.stop();
}
console.log(failed ? '\n' + failed + ' check(s) failed' : '\nAll checks passed');
process.exit(failed ? 1 : 0);
