/// <reference path="../pb_data/types.d.ts" />
// Phase 0: accounts. Teachers (email + password, made by invite code), classes, students (username + password, made by the
// teacher), and teacher invite codes.
// Every collection is locked: all rules are null, so only the server routes in pb_hooks can read or change records.
// Logging in (teachers by email, students by username) is the one thing the browser does with PocketBase directly.
migrate((app) => {
  // PocketBase ships with a "users" collection that anyone may sign up to. This app does not use it.
  try { app.delete(app.findCollectionByNameOrId("users")); } catch (err) { /* already gone */ }

  const make = (def) => {
    const collection = new Collection(Object.assign({ listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null }, def));
    collection.fields.add(new AutodateField({ name: "created", onCreate: true }));
    collection.fields.add(new AutodateField({ name: "updated", onCreate: true, onUpdate: true }));
    app.save(collection);
    return app.findCollectionByNameOrId(def.name);
  };
  const rel = (name, target, extra) => Object.assign({ type: "relation", name, collectionId: target.id, maxSelect: 1, required: true }, extra || {});
  const str = (name, max, extra) => Object.assign({ type: "text", name, max }, extra || {});

  const teachers = make({
    type: "auth", name: "teachers",
    fields: [str("name", 100, { required: true }), { type: "bool", name: "owner" }],
    passwordAuth: { enabled: true, identityFields: ["email"] },
  });

  const classes = make({
    type: "base", name: "classes",
    fields: [str("name", 60, { required: true }), rel("teacher", teachers, { cascadeDelete: true }), str("joinCode", 8), { type: "bool", name: "joinLocked" }],
    indexes: ["CREATE UNIQUE INDEX idx_classes_joinCode ON classes (joinCode) WHERE joinCode != ''"],
  });

  make({
    type: "auth", name: "students",
    fields: [
      str("username", 40, { required: true, min: 3, pattern: "^[a-z0-9-]+$" }),
      str("name", 60, { required: true }),
      // set only while the student is in a class
      rel("class", classes, { required: false }),
      // true while the password is one the app made: the student must choose their own before doing anything else
      { type: "bool", name: "must_change_password" },
      // set only while a student is in no class: the teacher who removed them, who can still put them back or delete them
      rel("removedBy", teachers, { required: false, cascadeDelete: true }),
      // kept for later (parked ELL support): nothing reads it yet
      str("home_language", 20),
    ],
    indexes: ["CREATE UNIQUE INDEX idx_students_username ON students (username)"],
    passwordAuth: { enabled: true, identityFields: ["username"] },
  });
  const students = app.findCollectionByNameOrId("students");
  students.fields.getByName("email").required = false;      // students never give an email
  students.fields.getByName("password").min = 4;
  students.authToken.duration = 12 * 60 * 60;               // one school day
  app.save(students);

  make({
    type: "base", name: "invites",
    fields: [str("code", 40, { required: true }), str("note", 100), { type: "number", name: "expires", onlyInt: true }],
    indexes: ["CREATE UNIQUE INDEX idx_invites_code ON invites (code)"],
  });
}, (app) => {
  ["invites", "students", "classes", "teachers"].forEach((name) => app.delete(app.findCollectionByNameOrId(name)));
});
