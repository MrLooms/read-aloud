/// <reference path="../pb_data/types.d.ts" />
// Several questions can be waiting for students at once, so a new one does not take away one they have not answered yet.
migrate((app) => {
  const sessions = app.findCollectionByNameOrId("sessions");
  sessions.fields.add(new TextField({ name: "asked", max: 2000 }));   // JSON list of the questions open to students, oldest first
  app.save(sessions);
}, (app) => {
  const sessions = app.findCollectionByNameOrId("sessions");
  sessions.fields.removeByName("asked");
  app.save(sessions);
});
