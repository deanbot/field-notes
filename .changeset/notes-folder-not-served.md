---
'@deanbot/field-notes': patch
---

The Vite plugin and `fieldNotesMiddleware()` answer 404 for request paths under the notes folder, in every form: with a query such as `?raw` or `?import`, through Vite's `/@fs/`, percent-encoded, or with `.`, `..` or doubled slashes. The middleware does this before a static file handler mounted after it.
