/// <reference path="../pb_data/types.d.ts" />
// Phase 1: books. A teacher's uploaded novel is stored as chapters, and each chapter as passages (the pieces students read).
// Every collection is locked like the others: only the server routes in pb_hooks can read or change records.
// Students never get a route to these: they only ever receive the passage the teacher has released (later phases).
migrate((app) => {
  const make = (def) => {
    const collection = new Collection(Object.assign({ listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null }, def));
    collection.fields.add(new AutodateField({ name: "created", onCreate: true }));
    collection.fields.add(new AutodateField({ name: "updated", onCreate: true, onUpdate: true }));
    app.save(collection);
    return app.findCollectionByNameOrId(def.name);
  };
  const rel = (name, target) => ({ type: "relation", name, collectionId: target.id, maxSelect: 1, required: true, cascadeDelete: true });
  const str = (name, max, extra) => Object.assign({ type: "text", name, max }, extra || {});
  const num = (name) => ({ type: "number", name, onlyInt: true });
  const teachers = app.findCollectionByNameOrId("teachers");

  const books = make({
    type: "base", name: "books",
    fields: [rel("teacher", teachers), str("title", 120, { required: true }), str("author", 100), str("sourceNote", 200)],
  });
  const chapters = make({
    type: "base", name: "chapters",
    fields: [rel("book", books), num("ord"), str("title", 120)],
    indexes: ["CREATE INDEX idx_chapters_book ON chapters (book, ord)"],
  });
  make({
    type: "base", name: "passages",
    // ord counts from 1 across the whole book. text holds paragraphs separated by a blank line.
    fields: [rel("chapter", chapters), rel("book", books), num("ord"), str("text", 20000, { required: true }), num("wordCount")],
    indexes: ["CREATE INDEX idx_passages_chapter ON passages (chapter, ord)", "CREATE INDEX idx_passages_book ON passages (book, ord)"],
  });
}, (app) => {
  ["passages", "chapters", "books"].forEach((name) => app.delete(app.findCollectionByNameOrId(name)));
});
