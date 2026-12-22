/// <reference path="../pb_data/types.d.ts" />
// A tablet linked to a student's reading as a sketch pad. One per student. Only a hash of the tablet's key is kept.
// Locked like every collection: only pb_hooks/pad_lib.js reads or writes it.
migrate((app) => {
  const rel = (name, target) => ({ type: "relation", name, collectionId: app.findCollectionByNameOrId(target).id, maxSelect: 1, required: true, cascadeDelete: true });
  app.save(new Collection({
    type: "base", name: "pads", listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [rel("class", "classes"), rel("student", "students"),
      { type: "text", name: "session", max: 30 },
      { type: "text", name: "code", max: 12 },                  // emptied once used
      { type: "number", name: "expires" },
      { type: "text", name: "token", max: 80 },
      { type: "text", name: "sent", max: 2000 }],               // the sketches this tablet sent: the only ones it may change
    indexes: ["CREATE UNIQUE INDEX idx_pads_student ON pads (student)", "CREATE INDEX idx_pads_code ON pads (code)", "CREATE INDEX idx_pads_token ON pads (token)"],
  }));
}, (app) => {
  app.delete(app.findCollectionByNameOrId("pads"));
});
