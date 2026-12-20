/// <reference path="../pb_data/types.d.ts" />
// Phase 2b: the audiobook. Each recording is kept as a file with what the listener heard (words and times); a "map" gives, for each
// chapter (passage text of the book), which recordings read it and the second at which every word is spoken.
// Locked like every collection. Students reach audio only through the routes in pb_hooks/audio.pb.js, one released chapter at a time.
migrate((app) => {
  const books = app.findCollectionByNameOrId("books");
  const chapters = app.findCollectionByNameOrId("chapters");
  const make = (def) => {
    const collection = new Collection(Object.assign({ listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null }, def));
    collection.fields.add(new AutodateField({ name: "created", onCreate: true }));
    collection.fields.add(new AutodateField({ name: "updated", onCreate: true, onUpdate: true }));
    app.save(collection);
    return app.findCollectionByNameOrId(def.name);
  };
  const rel = (name, target) => ({ type: "relation", name, collectionId: target.id, maxSelect: 1, required: true, cascadeDelete: true });
  const files = make({
    type: "base", name: "audio_files",
    fields: [
      rel("book", books),
      { type: "number", name: "ord", onlyInt: true },
      { type: "text", name: "name", max: 200 },
      { type: "file", name: "file", maxSelect: 1, maxSize: 250 * 1024 * 1024, protected: true },
      { type: "number", name: "duration" },
      { type: "select", name: "status", maxSelect: 1, values: ["queued", "done", "failed"] },
      { type: "text", name: "message", max: 300 },
      { type: "json", name: "heard", maxSize: 3000000 },        // [[word, start, end], ...] from the listener
    ],
    indexes: ["CREATE INDEX idx_audio_files_book ON audio_files (book, ord)"],
  });
  make({
    type: "base", name: "audio_maps",
    fields: [
      rel("chapter", chapters), rel("book", books),
      { type: "json", name: "files", maxSize: 20000 },           // [{ id, duration, offset }] the recordings for this chapter, in order
      { type: "json", name: "times", maxSize: 2000000 },         // one second per word of the chapter, on the joined timeline
      { type: "number", name: "coverage" },
      { type: "text", name: "note", max: 500 },
    ],
    indexes: ["CREATE UNIQUE INDEX idx_audio_maps_chapter ON audio_maps (chapter)"],
  });
  const sessions = app.findCollectionByNameOrId("sessions");
  sessions.fields.add(new BoolField({ name: "audio" }));          // the clock follows the audiobook, not words a minute
  sessions.fields.add(new NumberField({ name: "rate", onlyInt: true }));   // playback speed in percent (100 = normal)
  sessions.fields.add(new NumberField({ name: "span" }));         // the end of the chapter on the clock: words, or seconds when audio is on
  app.save(sessions);
}, (app) => {
  const sessions = app.findCollectionByNameOrId("sessions");
  ["audio", "rate", "span"].forEach((n) => sessions.fields.removeByName(n));
  app.save(sessions);
  ["audio_maps", "audio_files"].forEach((n) => app.delete(app.findCollectionByNameOrId(n)));
});
