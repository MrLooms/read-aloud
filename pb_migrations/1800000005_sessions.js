/// <reference path="../pb_data/types.d.ts" />
// Phase 2: live read sessions. One active session per class: which chapter is released and where the teacher is in it.
// Locked like every collection: only pb_hooks/live_lib.js reads or writes it.
migrate((app) => {
  const classes = app.findCollectionByNameOrId("classes");
  const books = app.findCollectionByNameOrId("books");
  const chapters = app.findCollectionByNameOrId("chapters");
  const rel = (name, target) => ({ type: "relation", name, collectionId: target.id, maxSelect: 1, required: true, cascadeDelete: true });
  const collection = new Collection({
    type: "base", name: "sessions", listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [
      rel("class", classes), rel("book", books), rel("chapter", chapters),
      { type: "bool", name: "active" },
      { type: "number", name: "startWord" },        // the word the clock counted from
      { type: "number", name: "startedAt" },        // server time (ms) when startWord was the current word
      { type: "number", name: "wpm", onlyInt: true },
      { type: "bool", name: "paused" },
      { type: "number", name: "wordCount", onlyInt: true },
      { type: "number", name: "rev", onlyInt: true },   // goes up with every change, so a page can tell when something changed
      { type: "json", name: "visible", maxSize: 20000 }, // earlier chapter ids the teacher keeps open for students
    ],
    indexes: [
      "CREATE INDEX idx_sessions_class ON sessions (class, active)",
      "CREATE UNIQUE INDEX idx_sessions_one_active ON sessions (class) WHERE active = 1",
    ],
  });
  collection.fields.add(new AutodateField({ name: "created", onCreate: true }));
  collection.fields.add(new AutodateField({ name: "updated", onCreate: true, onUpdate: true }));
  app.save(collection);
}, (app) => {
  app.delete(app.findCollectionByNameOrId("sessions"));
});
