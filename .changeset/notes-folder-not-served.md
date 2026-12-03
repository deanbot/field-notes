---
'@deanbot/field-notes': patch
---

The Vite plugin and `fieldNotesMiddleware()` answer 404 for request paths under the notes folder, in every form: with a query such as `?raw` or `?import`, through Vite's `/@fs/` or `/@id/`, from Vite's public folder, percent-encoded, or with `.`, `..` or doubled slashes. The middleware does this before a static file handler mounted after it. The Vite plugin also refuses to load modules from the notes folder.
