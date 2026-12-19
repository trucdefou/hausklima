# To do

## 1. Turn the floor plan into a library

Move the floor plan out of the dashboard into a library of its own, which hausklima then uses for this feature.

- Today it is `panel/static/js/floorplan.js` (drawing, editing, zoom, live values) and `panel/floorplan.py`
  (validation of the plan, and the summary for the MCP server).
- The library: the geometry (rectangles, L shapes, polygons, walls, areas, volumes, locked sides, north), the drawing,
  the view (zoom, pan, pinch) and the editor. A plain ES module with no build step, like the rest of the project.
- It must work without hausklima: texts (es, en, de) that can be replaced, CSS with its own variables, a demo page,
  and hooks for the app (custom markers, a room decorator for the text and colour of each room, change and selection
  events).
- hausklima keeps an adapter: the side panel, saving to `/api/floorplan`, the three spaces (climate, plants,
  electricity) and their markers with live values.
- Keep the JSON format of the plan, so the plan already saved keeps working.
- The folder of the library must be ready to become a git repository of its own (README, LICENSE, CHANGELOG, tests).
  Decide with the user: a folder in this repository first, or a new repository from the start (they can create it
  empty and clone it).

## 2. Heat map of the best places for a plant: possible next steps

The first version is done (`panel/static/js/floorplan-light.js`, "Best places" in the plants space of the floor plan):
sun of today's date per window by the way it faces, light falling with distance and angle inside each room, penalty
near radiators, scored against the light range of a chosen species, a star on the best place of each room.

- Calibrate the estimate with the lux of the Mi Flora sensors placed on the plan (their median of bright hours).
- Count the cold near windows in winter, and the temperature and humidity of each room, against the species ranges.
- Let the user pick another date (summer vs winter), since the sun changes a lot over the year.
- Shade from neighbouring buildings (the OpenStreetMap outlines around the house have their heights only sometimes).
