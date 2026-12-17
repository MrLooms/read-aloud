// Read-Aloud server rules. The server decides who may see and change what.
// Phase 0: accounts only (teachers, classes, students, invites). Later phases add their functions to API below.
// (PocketBase hooks cannot see top-level variables, so this file is loaded inside each handler with require.)

const MAX_CLASSES = 20;
const MAX_STUDENTS = 45;
const INVITE_DAYS = 14;
const MAX_INVITES = 50;
const INVITE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   // no letters and numbers that look alike
// Small letters and numbers, leaving out ones that look alike on a printed card (0 and o, 1, l and i).
const PASSWORD_LETTERS = 'abcdefghjkmnpqrstuvwxyz';
const PASSWORD_DIGITS = '23456789';

// A mistake the person can act on. Its message is shown on the page.
function fail(message, status) {
  const err = new Error(message);
  err.userStatus = status || 400;
  throw err;
}

const text = v => String(v == null ? '' : v).trim();
const raw = v => String(v == null ? '' : v);

function find(db, collection, filter, params) {
  return db.findRecordsByFilter(collection, filter, '', 1, 0, params)[0] || null;
}
function list(db, collection, filter, params, sort) {
  return db.findRecordsByFilter(collection, filter, sort || '', 0, 0, params);
}
function create(db, collection, values) {
  const record = new Record(db.findCollectionByNameOrId(collection));
  Object.keys(values).forEach(k => record.set(k, values[k]));
  db.save(record);
  return record;
}

/* ---------- who is asking ---------- */

function requireTeacher(ctx) {
  if (ctx.auth.collection().name !== 'teachers') fail('Teachers only.', 403);
  return ctx.auth;
}

function requireOwner(ctx) {
  const teacher = requireTeacher(ctx);
  if (!teacher.getBool('owner')) fail('Only the owner can do that.', 403);
  return teacher;
}

function signedInStudent(ctx) {
  if (ctx.auth.collection().name !== 'students') fail('Students only.', 403);
  return ctx.db.findRecordById('students', ctx.auth.id);
}

// A student who may use the app: they have chosen their own password and they are in a class.
function currentStudent(ctx) {
  const me = signedInStudent(ctx);
  if (me.getBool('must_change_password')) fail('Choose your own password first.', 403);
  if (!me.getString('class')) fail('You are not in a class right now. Ask your teacher.', 403);
  const cls = ctx.db.findRecordById('classes', me.getString('class'));
  return { id: me.id, name: me.getString('name'), section: cls.id, className: cls.getString('name'), teacher: cls.getString('teacher') };
}

// A class that belongs to the signed-in teacher. Anything else looks like it does not exist.
function ownClass(ctx, id) {
  const teacher = requireTeacher(ctx);
  const cls = find(ctx.db, 'classes', 'id = {:id} && teacher = {:t}', { id: text(id), t: teacher.id });
  if (!cls) fail('No such class.', 404);
  return cls;
}

// A student in the signed-in teacher's classes, or one this teacher removed from a class.
function manageableStudent(ctx, id) {
  const teacher = requireTeacher(ctx);
  const record = find(ctx.db, 'students', 'id = {:id} && (class.teacher = {:t} || removedBy = {:t})', { id: text(id), t: teacher.id });
  if (!record) fail('No such student.', 404);
  return record;
}

/* ---------- names, passwords, codes ---------- */

const roll = chars => $security.randomStringWithAlphabet(chars, '0123456789');

// A random code that always has at least one letter and one number.
function randomCode(length) {
  for (;;) {
    const code = $security.randomStringWithAlphabet(length, PASSWORD_LETTERS + PASSWORD_DIGITS);
    if (/[a-z]/.test(code) && /[0-9]/.test(code)) return code;
  }
}
const newPassword = () => randomCode(8);

// "Alex Wahl", "Alex W", "alex w." and "Wahl, Alex" all become "Alex W.": only the first name and last initial are kept.
function shortName(line) {
  const up = w => w.charAt(0).toUpperCase() + w.slice(1);
  const source = text(line).replace(/\s+/g, ' ');
  let first = '', last = '';
  if (source.indexOf(',') >= 0) {
    const parts = source.split(',').map(p => text(p.replace(/\./g, ' ')));
    first = (parts[1] || '').split(/\s+/)[0] || '';
    last = (parts[0] || '').split(/\s+/).pop() || '';
  } else {
    const t = source.replace(/\./g, ' ').split(/\s+/).filter(Boolean);
    first = t[0] || '';
    last = t.length > 1 ? t[t.length - 1] : '';
  }
  if (!first) return '';
  return up(first).slice(0, 40) + (last ? ' ' + last.charAt(0).toUpperCase() + '.' : '');
}

const plain = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// The two initials of a short name like "Alex W.", or '' if either is missing.
function initialsOf(short) {
  const m = /^([a-z])[^ ]* ([a-z])/.exec(plain(short));
  return m ? m[1] + m[2] : '';
}

// The account name is the student's initials and 4 digits: Alex W. could be aw4821.
function newUsername(db, short) {
  const letters = initialsOf(short) || (plain(short).replace(/[^a-z]/g, '') + 'xx').slice(0, 2);
  for (let i = 0; i < 60; i++) {
    const candidate = letters + (1000 + Number(roll(6)) % 9000);
    if (!find(db, 'students', 'username = {:u}', { u: candidate })) return candidate;
  }
  fail('Could not make an account name. Please try again.');
}

// Gives a student a new one-time password. Their old password and any open sign in stop working.
function setOneTimePassword(db, record) {
  const password = newPassword();
  record.setPassword(password);
  record.set('must_change_password', true);
  db.save(record);
  $app.store().remove('login:students:' + record.getString('username'));
  return password;
}

function makeStudent(db, cls, name) {
  const record = new Record(db.findCollectionByNameOrId('students'));
  record.set('username', newUsername(db, name));
  record.set('name', name);
  record.set('class', cls.id);
  const password = newPassword();
  record.setPassword(password);
  record.set('must_change_password', true);
  db.save(record);
  return { name: name, username: record.getString('username'), password: password, className: cls.getString('name') };
}

function newJoinCode(db) {
  for (let i = 0; i < 40; i++) {
    const code = $security.randomStringWithAlphabet(6, INVITE_LETTERS);
    if (!find(db, 'classes', 'joinCode = {:c}', { c: code })) return code;
  }
  fail('Could not make a class code. Please try again.');
}
const cleanJoinCode = v => text(v).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);

// Invite codes are shown as XXXXX-XXXXX. Typing them in small letters, or without the dash, works too.
function cleanCode(value) {
  const c = text(value).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
  return c.length === 10 ? c.slice(0, 5) + '-' + c.slice(5) : c;
}

function passwordProblem(password) {
  if (password.length < 8) return 'Please choose a password with at least 8 characters.';
  if (password.length > 70) return 'Please choose a shorter password.';
  return '';
}

/* ---------- joining a class ---------- */

// A student can only move between classes of the same teacher. A code for anyone else's class looks exactly like a wrong code.
function joinTarget(ctx, me, code) {
  const teacherId = me.getString('class') ? ctx.db.findRecordById('classes', me.getString('class')).getString('teacher') : me.getString('removedBy');
  const key = 'join:' + me.id;
  const now = Date.now();
  const hit = $app.store().get(key);
  const fresh = hit && now - hit.since < 5 * 60 * 1000;
  if (fresh && hit.count >= 8) fail('Too many tries. Please wait a few minutes, or ask your teacher for the code.', 429);
  const cls = teacherId && cleanJoinCode(code) ? find(ctx.db, 'classes', 'joinCode = {:c} && teacher = {:t}', { c: cleanJoinCode(code), t: teacherId }) : null;
  if (!cls) {
    $app.store().set(key, { since: fresh ? hit.since : now, count: fresh ? hit.count + 1 : 1 });
    fail('That class code was not found. Please check it with your teacher.');
  }
  if (cls.id === me.getString('class')) fail('You are already in this class.');
  if (cls.getBool('joinLocked')) fail('This class is not accepting students by code right now. Please ask your teacher.');
  if (list(ctx.db, 'students', 'class = {:c}', { c: cls.id }).length >= MAX_STUDENTS) fail('This class is full. Please ask your teacher.');
  return cls;
}

/* ---------- views ---------- */

const rosterRow = r => ({ id: r.id, name: r.getString('name'), username: r.getString('username'), waiting: r.getBool('must_change_password') });
const classRow = (db, c) => ({ id: c.id, name: c.getString('name'), code: c.getString('joinCode'), locked: c.getBool('joinLocked'), count: list(db, 'students', 'class = {:c}', { c: c.id }).length });

function rosterFor(ctx, classId) {
  const cls = ownClass(ctx, classId);
  return {
    cls: classRow(ctx.db, cls),
    students: list(ctx.db, 'students', 'class = {:c}', { c: cls.id }, 'name').map(rosterRow),
    removed: list(ctx.db, 'students', "removedBy = {:t} && class = ''", { t: cls.getString('teacher') }, 'name').map(rosterRow),
  };
}

// The owner sees who has an account and how big it is, never another teacher's students.
function accounts(ctx) {
  requireOwner(ctx);
  const now = Date.now();
  const teachers = ctx.db.findAllRecords('teachers').map(t => ({
    id: t.id, name: t.getString('name'), email: t.email(), owner: t.getBool('owner'), created: t.getString('created').slice(0, 10),
    classes: list(ctx.db, 'classes', 'teacher = {:t}', { t: t.id }).length,
    students: list(ctx.db, 'students', 'class.teacher = {:t}', { t: t.id }).length,
  }));
  teachers.sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1));
  const invites = ctx.db.findAllRecords('invites')
    .map(r => ({ id: r.id, code: r.getString('code'), note: r.getString('note'), expires: r.getInt('expires') }))
    .filter(i => i.expires >= now);
  invites.sort((a, b) => a.expires - b.expires);
  return { teachers: teachers, invites: invites };
}

// Removes a teacher with everything that is theirs: students, classes.
function removeTeacher(db, record) {
  list(db, 'students', 'class.teacher = {:t} || removedBy = {:t}', { t: record.id }).forEach(r => db.delete(r));
  list(db, 'classes', 'teacher = {:t}', { t: record.id }).forEach(r => db.delete(r));
  db.delete(record);
}

/* ---------- the functions the page can call ---------- */

const API = {
  // Who am I: what the page needs right after signing in.
  apiMe: (ctx) => {
    if (ctx.auth.collection().name === 'teachers') {
      return { role: 'teacher', name: ctx.auth.getString('name'), owner: ctx.auth.getBool('owner') };
    }
    const me = signedInStudent(ctx);
    const cls = me.getString('class') ? ctx.db.findRecordById('classes', me.getString('class')) : null;
    return { role: 'student', name: me.getString('name'), username: me.getString('username'), mustChange: me.getBool('must_change_password'), className: cls ? cls.getString('name') : '' };
  },

  /* ----- teacher ----- */

  apiTeacherDash: (ctx) => {
    const teacher = requireTeacher(ctx);
    return { name: teacher.getString('name'), owner: teacher.getBool('owner'), classes: list(ctx.db, 'classes', 'teacher = {:t}', { t: teacher.id }, 'name').map(c => classRow(ctx.db, c)) };
  },

  apiTeacherAddClass: (ctx, name) => {
    const teacher = requireTeacher(ctx);
    const clean = text(name).replace(/\s+/g, ' ');
    if (clean.length < 1 || clean.length > 60) fail('Please type a class name.');
    if (list(ctx.db, 'classes', 'teacher = {:t}', { t: teacher.id }).length >= MAX_CLASSES) fail('That is the most classes one teacher can have.');
    if (find(ctx.db, 'classes', 'teacher = {:t} && name = {:n}', { t: teacher.id, n: clean })) fail('You already have a class with that name.');
    return classRow(ctx.db, create(ctx.db, 'classes', { name: clean, teacher: teacher.id, joinCode: newJoinCode(ctx.db), joinLocked: false }));
  },

  apiTeacherDeleteClass: (ctx, classId, confirmName) => {
    const cls = ownClass(ctx, classId);
    if (text(confirmName) !== cls.getString('name')) fail('Type the class name exactly to delete it.');
    list(ctx.db, 'students', 'class = {:c}', { c: cls.id }).forEach(r => ctx.db.delete(r));
    ctx.db.delete(cls);
    return true;
  },

  apiTeacherRoster: (ctx, classId) => rosterFor(ctx, classId),

  // One name per line. Returns the logins to print: the one-time passwords are shown only now.
  apiTeacherAddStudents: (ctx, classId, names) => {
    const cls = ownClass(ctx, classId);
    const lines = raw(names).split(/\r?\n/).map(shortName).filter(Boolean);
    if (!lines.length) fail('Type at least one name, one name on each line.');
    const have = list(ctx.db, 'students', 'class = {:c}', { c: cls.id }).length;
    if (have + lines.length > MAX_STUDENTS) fail('A class can have at most ' + MAX_STUDENTS + ' students.');
    return lines.map(name => makeStudent(ctx.db, cls, name));
  },

  apiTeacherResetPassword: (ctx, studentId) => {
    const s = manageableStudent(ctx, studentId);
    return { name: s.getString('name'), username: s.getString('username'), password: setOneTimePassword(ctx.db, s) };
  },

  // The student leaves the class but keeps their account, so they can be put back (or delete them for good).
  apiTeacherRemoveStudent: (ctx, studentId) => {
    const teacher = requireTeacher(ctx);
    const s = manageableStudent(ctx, studentId);
    s.set('class', '');
    s.set('removedBy', teacher.id);
    ctx.db.save(s);
    return true;
  },

  apiTeacherRestoreStudent: (ctx, studentId, classId) => {
    const cls = ownClass(ctx, classId);
    const s = manageableStudent(ctx, studentId);
    if (list(ctx.db, 'students', 'class = {:c}', { c: cls.id }).length >= MAX_STUDENTS) fail('That class is full.');
    s.set('class', cls.id);
    s.set('removedBy', '');
    ctx.db.save(s);
    return true;
  },

  apiTeacherDeleteStudent: (ctx, studentId) => {
    ctx.db.delete(manageableStudent(ctx, studentId));
    return true;
  },

  apiTeacherSetJoinLocked: (ctx, classId, locked) => {
    const cls = ownClass(ctx, classId);
    cls.set('joinLocked', locked === true);
    ctx.db.save(cls);
    return true;
  },

  apiTeacherNewJoinCode: (ctx, classId) => {
    const cls = ownClass(ctx, classId);
    cls.set('joinCode', newJoinCode(ctx.db));
    ctx.db.save(cls);
    return cls.getString('joinCode');
  },

  apiTeacherSetPassword: (ctx, current, next) => {
    const teacher = requireTeacher(ctx);
    if (!teacher.validatePassword(raw(current))) fail('Your current password is not right.');
    const wrong = passwordProblem(raw(next));
    if (wrong) fail(wrong);
    teacher.setPassword(raw(next));
    ctx.db.save(teacher);
    return true;
  },

  /* ----- owner ----- */

  apiOwnerAccounts: (ctx) => accounts(ctx),

  apiOwnerMakeInvite: (ctx, note) => {
    requireOwner(ctx);
    const now = Date.now();
    if (ctx.db.findAllRecords('invites').filter(r => r.getInt('expires') >= now).length >= MAX_INVITES) fail('There are already ' + MAX_INVITES + ' open invite codes. Delete some first.');
    const part = () => $security.randomStringWithAlphabet(5, INVITE_LETTERS);
    const code = part() + '-' + part();
    create(ctx.db, 'invites', { code: code, note: text(note).slice(0, 100), expires: now + INVITE_DAYS * 24 * 60 * 60 * 1000 });
    return accounts(ctx);
  },

  apiOwnerDeleteInvite: (ctx, id) => {
    requireOwner(ctx);
    const r = find(ctx.db, 'invites', 'id = {:id}', { id: text(id) });
    if (r) ctx.db.delete(r);
    return accounts(ctx);
  },

  // Removes another teacher with all of their classes and students. The owner must type the teacher's name to confirm.
  apiOwnerRemoveTeacher: (ctx, id, confirmName) => {
    const owner = requireOwner(ctx);
    const record = find(ctx.db, 'teachers', 'id = {:id}', { id: text(id) });
    if (!record) fail('No such teacher.', 404);
    if (record.id === owner.id) fail('You cannot remove your own account here.');
    if (text(confirmName) !== record.getString('name')) fail('Type the teacher\'s name exactly to remove them.');
    removeTeacher(ctx.db, record);
    return accounts(ctx);
  },

  /* ----- student ----- */

  apiStudentSetPassword: (ctx, next, current) => {
    const me = signedInStudent(ctx);
    const forced = me.getBool('must_change_password');
    if (!forced && !me.validatePassword(raw(current))) fail('Your current password is not right.');
    const password = raw(next);
    if (password.length < 4) fail('Please use at least 4 characters.');
    if (password.length > 70) fail('That password is too long.');
    if (me.validatePassword(password)) fail('Please choose a password that is different from the one you have now.');
    if (password.toLowerCase() === me.getString('username')) fail('Your password cannot be the same as your username.');
    me.setPassword(password);
    me.set('must_change_password', false);
    ctx.db.save(me);
    return true;
  },

  apiStudentFindClass: (ctx, code) => {
    const me = signedInStudent(ctx);
    if (me.getBool('must_change_password')) fail('Choose your own password first.', 403);
    return { name: joinTarget(ctx, me, code).getString('name') };
  },

  apiStudentJoinClass: (ctx, code) => {
    const me = signedInStudent(ctx);
    if (me.getBool('must_change_password')) fail('Choose your own password first.', 403);
    const cls = joinTarget(ctx, me, code);
    me.set('class', cls.id);
    me.set('removedBy', '');
    ctx.db.save(me);
    return { name: cls.getString('name') };
  },
};

// Functions that only read, so they skip the all-at-once database step.
const READ_ONLY = ['apiMe', 'apiTeacherDash', 'apiTeacherRoster', 'apiOwnerAccounts'];

function reply(e, name, err) {
  if (err && err.userStatus) return e.json(err.userStatus, { message: err.message });
  e.app.logger().error('request failed', 'name', name, 'error', String(err));
  return e.json(500, { message: 'Something went wrong on the server. Please try again.' });
}

function handle(e) {
  const name = String(e.request.pathValue('name'));
  if (!Object.prototype.hasOwnProperty.call(API, name)) return e.json(404, { message: 'Unknown request.' });
  const body = JSON.parse(JSON.stringify(e.requestInfo().body || {}));
  const args = Array.isArray(body.args) ? body.args : [];
  let result = null;
  let problem = null;
  const run = db => {
    try {
      result = API[name].apply(null, [{ db: db, auth: e.auth }].concat(args));
    } catch (err) {
      problem = err;
      throw err;
    }
  };
  try {
    // Anything that changes data happens all at once or not at all.
    if (READ_ONLY.indexOf(name) >= 0) run(e.app);
    else e.app.runInTransaction(run);
  } catch (err) {
    return reply(e, name, problem || err);
  }
  return e.json(200, { result: result });
}

module.exports = {
  handle: handle,
  setOneTimePassword: setOneTimePassword,
  find: find, list: list, create: create, fail: fail, text: text,
  currentStudent: currentStudent, requireTeacher: requireTeacher, ownClass: ownClass,
  cleanCode: cleanCode, passwordProblem: passwordProblem,
};
