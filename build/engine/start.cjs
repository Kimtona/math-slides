// The engine app inside of MathSlides.app, started by `mslides` for one job. Opened in any other way it has nothing to do and ends at once.
const path = require('node:path');
if (process.env.MSLIDES_JOB) require(path.join(process.resourcesPath, 'mslides/engine.cjs'));
else require('electron').app.exit(0);
