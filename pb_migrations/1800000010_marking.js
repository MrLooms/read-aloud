/// <reference path="../pb_data/types.d.ts" />
// Suggested answers, marks for written answers, and a short summary of each chapter (so questions can reach back to earlier chapters
// without sending the whole book to the AI).
migrate((app) => {
  const questions = app.findCollectionByNameOrId("checkpoints");
  questions.fields.add(new TextField({ name: "model", max: 1000 }));        // the suggested answer (written questions)
  app.save(questions);
  const responses = app.findCollectionByNameOrId("responses");
  responses.fields.add(new TextField({ name: "mark", max: 10 }));           // full | partial | none | '' (not marked)
  responses.fields.add(new TextField({ name: "note", max: 300 }));
  responses.fields.add(new TextField({ name: "markBy", max: 10 }));         // ai | teacher
  app.save(responses);
  const collection = new Collection({
    type: "base", name: "summaries", listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [
      { type: "relation", name: "book", collectionId: app.findCollectionByNameOrId("books").id, maxSelect: 1, required: true, cascadeDelete: true },
      { type: "relation", name: "chapter", collectionId: app.findCollectionByNameOrId("chapters").id, maxSelect: 1, required: true, cascadeDelete: true },
      { type: "text", name: "text", max: 2000, required: true },
      { type: "bool", name: "approved" },                                    // only approved ones are used
    ],
    indexes: ["CREATE UNIQUE INDEX idx_summaries_chapter ON summaries (chapter)"],
  });
  app.save(collection);
}, (app) => {
  app.delete(app.findCollectionByNameOrId("summaries"));
  const responses = app.findCollectionByNameOrId("responses");
  ["mark", "note", "markBy"].forEach((n) => responses.fields.removeByName(n));
  app.save(responses);
  const questions = app.findCollectionByNameOrId("checkpoints");
  questions.fields.removeByName("model");
  app.save(questions);
});
