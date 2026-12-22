/// <reference path="../pb_data/types.d.ts" />
// Sketches students send during a reading. The picture is kept apart from the list, so listing them stays light.
// Locked like every collection: only pb_hooks/sketch_lib.js reads or writes them. pb_hooks/sketch.pb.js deletes them after 60 days.
migrate((app) => {
  const rel = (name, target) => ({ type: "relation", name, collectionId: app.findCollectionByNameOrId(target).id, maxSelect: 1, required: true, cascadeDelete: true });
  const locked = { listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null };
  app.save(new Collection(Object.assign({
    type: "base", name: "sketches",
    fields: [rel("class", "classes"), rel("student", "students"),
      { type: "text", name: "session", max: 30 },
      { type: "bool", name: "shown" },                          // on the projector and students' screens, without the name
      { type: "number", name: "ts" }],                          // last time it was sent
    indexes: ["CREATE INDEX idx_sketches_class ON sketches (class, ts)", "CREATE INDEX idx_sketches_student ON sketches (student, ts)"],
  }, locked)));
  app.save(new Collection(Object.assign({
    type: "base", name: "sketch_images",
    fields: [rel("sketch", "sketches"), { type: "text", name: "data", max: 700000, required: true }],
    indexes: ["CREATE UNIQUE INDEX idx_sketch_images ON sketch_images (sketch)"],
  }, locked)));
}, (app) => {
  app.delete(app.findCollectionByNameOrId("sketch_images"));
  app.delete(app.findCollectionByNameOrId("sketches"));
});
