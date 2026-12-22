/// <reference path="../pb_data/types.d.ts" />
// Character and place tracker: the notes a student keeps on a book, each tied to where they were in it.
// Locked like every collection: only pb_hooks/tracker_lib.js reads or writes it (report_lib.js reads it for the teacher).
migrate((app) => {
  const rel = (name, target) => ({ type: "relation", name, collectionId: app.findCollectionByNameOrId(target).id, maxSelect: 1, required: true, cascadeDelete: true });
  app.save(new Collection({
    type: "base", name: "tracker", listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [rel("class", "classes"), rel("student", "students"), rel("book", "books"),
      { type: "text", name: "kind", max: 10, required: true },      // character | place
      { type: "text", name: "name", max: 60, required: true },
      { type: "text", name: "note", max: 300 },
      { type: "text", name: "chapter", max: 120 },                  // the chapter's title, as it was
      { type: "text", name: "quote", max: 300 },                    // the words being read when it was noted
      { type: "number", name: "ts" }],
    indexes: ["CREATE INDEX idx_tracker_class ON tracker (class, ts)", "CREATE INDEX idx_tracker_student ON tracker (student, book)"],
  }));
}, (app) => {
  app.delete(app.findCollectionByNameOrId("tracker"));
});
