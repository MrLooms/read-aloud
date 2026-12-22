/// <reference path="../pb_data/types.d.ts" />
// Reactions replace the pulse check: each tap is kept with the word the student was on, so the teacher can see what drew a reaction and where.
// Locked like every collection: only pb_hooks/react_lib.js reads or writes it.
migrate((app) => {
  const rel = (name, target) => ({ type: "relation", name, collectionId: app.findCollectionByNameOrId(target).id, maxSelect: 1, required: true, cascadeDelete: true });
  const c = new Collection({
    type: "base", name: "reactions", listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [rel("class", "classes"), rel("student", "students"),
      { type: "text", name: "session", max: 30 }, { type: "text", name: "chapter", max: 30 },
      { type: "number", name: "word" },                         // -1 when the text had not started
      { type: "text", name: "kind", max: 12, required: true },
      { type: "number", name: "ts" }],
    indexes: ["CREATE INDEX idx_reactions_session ON reactions (session, student)"],
  });
  app.save(c);
  app.delete(app.findCollectionByNameOrId("pulses"));           // a pulse only ever counted for three minutes
  const sessions = app.findCollectionByNameOrId("sessions");
  sessions.fields.removeByName("pulseSince");
  app.save(sessions);
}, (app) => {
  app.delete(app.findCollectionByNameOrId("reactions"));
  const c = new Collection({
    type: "base", name: "pulses", listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [{ type: "relation", name: "class", collectionId: app.findCollectionByNameOrId("classes").id, maxSelect: 1, required: true, cascadeDelete: true },
      { type: "relation", name: "student", collectionId: app.findCollectionByNameOrId("students").id, maxSelect: 1, required: true, cascadeDelete: true },
      { type: "text", name: "kind", max: 12, required: true }, { type: "number", name: "ts" }],
    indexes: ["CREATE UNIQUE INDEX idx_pulses_student ON pulses (student)"],
  });
  app.save(c);
  const sessions = app.findCollectionByNameOrId("sessions");
  sessions.fields.add(new NumberField({ name: "pulseSince" }));
  app.save(sessions);
});
