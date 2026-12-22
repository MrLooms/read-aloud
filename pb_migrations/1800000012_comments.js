/// <reference path="../pb_data/types.d.ts" />
// Discuss: what students write during a reading (only their teacher reads it) and which ones the teacher puts on screen.
// Locked like every collection: only pb_hooks/discuss_lib.js reads or writes it.
migrate((app) => {
  const rel = (name, target) => ({ type: "relation", name, collectionId: app.findCollectionByNameOrId(target).id, maxSelect: 1, required: true, cascadeDelete: true });
  const c = new Collection({
    type: "base", name: "comments", listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [rel("class", "classes"), rel("student", "students"),
      { type: "text", name: "session", max: 30 }, { type: "text", name: "body", max: 500, required: true },
      { type: "text", name: "quote", max: 300 },               // the words being read when it was sent
      { type: "bool", name: "shown" },                          // on the projector and students' screens, without the name
      { type: "number", name: "ts" }],
    indexes: ["CREATE INDEX idx_comments_class ON comments (class, ts)", "CREATE INDEX idx_comments_student ON comments (student, session)"],
  });
  app.save(c);
}, (app) => {
  app.delete(app.findCollectionByNameOrId("comments"));
});
