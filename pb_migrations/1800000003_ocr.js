/// <reference path="../pb_data/types.d.ts" />
// Server-side reading of scanned books. The teacher's PDF waits here only while the OCR service reads it, then it is deleted
// (when the teacher collects the result, or after 6 hours at the latest). Locked like every other collection.
migrate((app) => {
  const teachers = app.findCollectionByNameOrId("teachers");
  const collection = new Collection({
    type: "base", name: "ocr_jobs",
    listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [
      { type: "relation", name: "teacher", collectionId: teachers.id, maxSelect: 1, required: true, cascadeDelete: true },
      { type: "text", name: "filename", max: 120 },
      { type: "file", name: "file", maxSelect: 1, maxSize: 100 * 1024 * 1024, mimeTypes: ["application/pdf"], protected: true },
    ],
  });
  collection.fields.add(new AutodateField({ name: "created", onCreate: true }));
  collection.fields.add(new AutodateField({ name: "updated", onCreate: true, onUpdate: true }));
  app.save(collection);
}, (app) => {
  app.delete(app.findCollectionByNameOrId("ocr_jobs"));
});
