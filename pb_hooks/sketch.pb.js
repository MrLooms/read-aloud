/// <reference path="../pb_data/types.d.ts" />
// Sketches are deleted 60 days after they were last sent (their pictures go with them).
cronAdd("ra_sketch_cleanup", "43 3 * * *", () => {
  require(`${__hooks}/sketch_lib.js`).cleanUp($app, Date.now());
});
