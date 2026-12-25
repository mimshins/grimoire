---
title: How the Browser Works
summary:
  What a browser does with HTML, CSS, and JavaScript. Covers rendering, the main
  thread, events, workers, and storage.
---

# How the Browser Works

What a browser does with HTML, CSS, and JavaScript. Every later section rests on
this one, because a framework can only ask the browser to do these same things.

## Entries

The entries are in reading order. The first two follow a page from bytes to
pixels. The next two cover the single thread that runs your code, and the events
that wake it. The last two cover work outside that thread, and data that
outlives the page.

- [From HTML to Pixels](./html-to-pixels.md)
- [Layout, Paint, and Compositing](./layout-paint-composite.md)
- [Tasks, Microtasks, and Frames](./tasks-microtasks-frames.md)
- [Events in the DOM](./dom-events.md)
- [Web Workers](./web-workers.md)
- [Browser Storage](./browser-storage.md)
