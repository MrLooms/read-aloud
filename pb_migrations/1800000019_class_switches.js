/// <reference path="../pb_data/types.d.ts" />
// Things a teacher can turn off for a class. Stored as "off" so every class that already exists has them on.
migrate((app) => {
  const classes = app.findCollectionByNameOrId("classes");
  classes.fields.add(new BoolField({ name: "noSketch" }));
  classes.fields.add(new BoolField({ name: "noWords" }));
  app.save(classes);
}, (app) => {
  const classes = app.findCollectionByNameOrId("classes");
  classes.fields.removeByName("noSketch");
  classes.fields.removeByName("noWords");
  app.save(classes);
});
