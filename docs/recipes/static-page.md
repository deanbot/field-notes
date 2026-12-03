# Notes on a page with no dev server

Some pages have no dev server to mount the sink on: a generated HTML report, a docs build, a page exported from another tool. Serve the page from a loopback static server, run `field-notes serve` beside it, and add the script tag `serve` provides.

## Run the sink

In a project with `@deanbot/field-notes` installed:

```sh
npx --no field-notes serve --port 4747 --dir <notes>
```

Outside a project, run `serve` from the pinned install in the [README](../../README.md#install): `<dir>/node_modules/.bin/field-notes serve --port 4747 --dir <notes>`.

`<notes>` is where notes and their screenshots go. Keep it outside `<site>`, the folder the static server below serves, so the notes aren't served with the page. For a page whose data shouldn't be committed, keep `<notes>` outside any repository too. Without `--dir`, notes land in `.field-notes/` in the directory `serve` runs from.

## Add the script tag

Put the tag in the page's `<head>`, or in the template that generates it:

```html
<script src="http://127.0.0.1:4747/widget.js"></script>
```

That's the address `serve` prints when it starts. It takes the same `data-*` attributes as any script-tag install, such as `data-position="bottom-left"`. For a page that's also published, add the tag only in the build you review.

## Serve the page from loopback

Opened straight from disk (`file://`), the page's origin is `null`, which the sink refuses: the widget opens, but notes stay in the browser. Serve the page's folder from loopback instead. Python's built-in server is enough:

```sh
python3 -m http.server 8765 --bind 127.0.0.1 --directory <site>
```

Then open `http://127.0.0.1:8765/report.html`, where `<site>` is the folder with the page in it. Any static server works if it listens on `127.0.0.1` or `localhost`, since the sink takes notes from loopback pages on any port.

## Then

List the notes with the same `field-notes` that ran `serve`, and the same `--dir`:

```sh
npx --no field-notes list --dir <notes>                  # in a project
<dir>/node_modules/.bin/field-notes list --dir <notes>   # from the pinned install
```

Then work through them with the [batch triage recipe](batch-triage.md) or a [digest for a ticket](digest-to-an-issue.md). Run their commands the same way: with `--dir <notes>`, and outside a project with `<dir>/node_modules/.bin/field-notes` in place of `npx --no field-notes`.
