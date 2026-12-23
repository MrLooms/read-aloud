/// <reference path="../pb_data/types.d.ts" />
// Sub codes: a teacher makes one, a substitute types it once and can then run that teacher's classes until the end of the day.
// Only scrambled copies of the code and the key are kept. Locked like every collection: only pb_hooks/sub_lib.js reads or writes it.
migrate((app) => {
  app.save(new Collection({
    type: "base", name: "subcodes", listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [
      { type: "relation", name: "teacher", collectionId: app.findCollectionByNameOrId("teachers").id, maxSelect: 1, required: true, cascadeDelete: true },
      { type: "text", name: "code", max: 70 },          // sha256 of the code; emptied when used
      { type: "text", name: "token", max: 70 },         // sha256 of the key the sub's page holds
      { type: "number", name: "made" },
      { type: "number", name: "expires" },              // an unused code stops working then
      { type: "number", name: "used" },                 // 0 until someone signs in with it
      { type: "number", name: "ends" },                 // when the sub's sign-in stops
      { type: "bool", name: "cancelled" },
    ],
    indexes: ["CREATE INDEX idx_subcodes_teacher ON subcodes (teacher, made)", "CREATE INDEX idx_subcodes_token ON subcodes (token)"],
  }));
}, (app) => {
  app.delete(app.findCollectionByNameOrId("subcodes"));
});
