/// <reference path="../pb_data/types.d.ts" />
// Time-away records are deleted after 60 days.
cronAdd("ra_away_cleanup", "51 3 * * *", () => {
  require(`${__hooks}/away_lib.js`).cleanUp($app, Date.now());
});
