/// <reference path="../pb_data/types.d.ts" />
// A passage can now be a whole chapter, so its text may be much longer than the first 20,000 letters allowed.
migrate((app) => {
  const passages = app.findCollectionByNameOrId("passages");
  passages.fields.getByName("text").max = 200000;
  app.save(passages);
}, (app) => {
  const passages = app.findCollectionByNameOrId("passages");
  passages.fields.getByName("text").max = 20000;
  app.save(passages);
});
