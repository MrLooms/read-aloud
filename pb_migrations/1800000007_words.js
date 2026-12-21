/// <reference path="../pb_data/types.d.ts" />
// Phase 3: word tools. Teacher-approved definitions for a book (vocab), every word a student taps (lookups: the teacher's heatmap),
// and each student's own saved words (glossary). Locked like every collection: only pb_hooks/words_lib.js reads or writes them.
migrate((app) => {
  const books = app.findCollectionByNameOrId("books");
  const chapters = app.findCollectionByNameOrId("chapters");
  const classes = app.findCollectionByNameOrId("classes");
  const students = app.findCollectionByNameOrId("students");
  const make = (def) => {
    const collection = new Collection(Object.assign({ listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null }, def));
    collection.fields.add(new AutodateField({ name: "created", onCreate: true }));
    collection.fields.add(new AutodateField({ name: "updated", onCreate: true, onUpdate: true }));
    app.save(collection);
  };
  const rel = (name, target) => ({ type: "relation", name, collectionId: target.id, maxSelect: 1, required: true, cascadeDelete: true });
  make({
    type: "base", name: "vocab",
    fields: [rel("book", books), { type: "text", name: "word", max: 40, required: true }, { type: "text", name: "definition", max: 400, required: true }, { type: "text", name: "pos", max: 20 }],
    indexes: ["CREATE UNIQUE INDEX idx_vocab_word ON vocab (book, word)"],
  });
  make({
    type: "base", name: "lookups",
    fields: [rel("student", students), rel("class", classes), rel("chapter", chapters), { type: "text", name: "word", max: 40, required: true }],
    indexes: ["CREATE INDEX idx_lookups_class ON lookups (class, chapter)", "CREATE INDEX idx_lookups_student ON lookups (student, chapter, word)"],
  });
  make({
    type: "base", name: "glossary",
    fields: [rel("student", students), rel("book", books), { type: "text", name: "word", max: 40, required: true }, { type: "text", name: "definition", max: 400 }],
    indexes: ["CREATE UNIQUE INDEX idx_glossary_word ON glossary (student, book, word)"],
  });
}, (app) => {
  ["glossary", "lookups", "vocab"].forEach((n) => app.delete(app.findCollectionByNameOrId(n)));
});
