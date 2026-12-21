/// <reference path="../pb_data/types.d.ts" />
// A book can switch the bundled dictionary off (words the teacher has not defined then show no help).
migrate((app) => {
  const books = app.findCollectionByNameOrId("books");
  books.fields.add(new BoolField({ name: "noDictionary" }));
  app.save(books);
}, (app) => {
  const books = app.findCollectionByNameOrId("books");
  books.fields.removeByName("noDictionary");
  app.save(books);
});
