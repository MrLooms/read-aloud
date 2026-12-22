/// <reference path="../pb_data/types.d.ts" />
// Phase 4: checkpoints. Questions the teacher writes (or the AI drafts and the teacher approves) for a chapter, what students answer,
// and the pulse check. Locked like every collection: only pb_hooks/check_lib.js reads or writes them.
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
    type: "base", name: "checkpoints",
    fields: [rel("book", books), rel("chapter", chapters),
      { type: "text", name: "kind", max: 10, required: true },            // mc | short | infer
      { type: "text", name: "prompt", max: 600, required: true },
      { type: "text", name: "options", max: 3000 },                        // JSON list of choices (mc)
      { type: "number", name: "answer", onlyInt: true },                   // index of the right choice (mc)
      { type: "number", name: "afterPara", onlyInt: true },                // 0 = not tied to a place; n = after paragraph n
      { type: "number", name: "afterWord", onlyInt: true },                // the word that ends that paragraph, -1 if none
      { type: "number", name: "ord", onlyInt: true }],
    indexes: ["CREATE INDEX idx_checkpoints_chapter ON checkpoints (chapter)"],
  });
  make({
    type: "base", name: "responses",
    fields: [rel("checkpoint", app.findCollectionByNameOrId("checkpoints")), rel("student", students), rel("class", classes),
      { type: "text", name: "answer", max: 2000 }, { type: "bool", name: "correct" }],
    indexes: ["CREATE UNIQUE INDEX idx_responses_one ON responses (checkpoint, student)", "CREATE INDEX idx_responses_class ON responses (class)"],
  });
  make({
    type: "base", name: "pulses",
    fields: [rel("student", students), rel("class", classes), { type: "text", name: "kind", max: 12, required: true }, { type: "number", name: "ts" }],
    indexes: ["CREATE UNIQUE INDEX idx_pulses_student ON pulses (student)"],
  });
  const sessions = app.findCollectionByNameOrId("sessions");
  sessions.fields.add(new TextField({ name: "checkpoint", max: 30 }));    // the question open to students right now ('' = none)
  sessions.fields.add(new NumberField({ name: "pulseSince" }));             // pulse votes older than this are ignored
  app.save(sessions);
}, (app) => {
  const sessions = app.findCollectionByNameOrId("sessions");
  ["checkpoint", "pulseSince"].forEach((n) => sessions.fields.removeByName(n));
  app.save(sessions);
  ["pulses", "responses", "checkpoints"].forEach((n) => app.delete(app.findCollectionByNameOrId(n)));
});
