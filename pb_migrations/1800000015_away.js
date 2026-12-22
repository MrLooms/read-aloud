/// <reference path="../pb_data/types.d.ts" />
// Time away: each time a student left the page or switched tab or window during a reading, and for how long.
// Locked like every collection: only pb_hooks/away_lib.js reads or writes it. pb_hooks/away.pb.js deletes rows after 60 days.
migrate((app) => {
  const rel = (name, target) => ({ type: "relation", name, collectionId: app.findCollectionByNameOrId(target).id, maxSelect: 1, required: true, cascadeDelete: true });
  app.save(new Collection({
    type: "base", name: "aways", listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [rel("class", "classes"), rel("student", "students"),
      { type: "text", name: "session", max: 30 },
      { type: "number", name: "start" },
      { type: "number", name: "end" }],                         // 0 while they are still away
    indexes: ["CREATE INDEX idx_aways_class ON aways (class, start)", "CREATE INDEX idx_aways_student ON aways (student, session)"],
  }));
}, (app) => {
  app.delete(app.findCollectionByNameOrId("aways"));
});
