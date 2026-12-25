// Checks the estimates in the Design an Infinite Feed entry. Every input is a given of the exercise.
import assert from "node:assert/strict";

const posts = 500;
const elementsPerPost = 30;
const jsonKBPerPost = 2;
const imageShare = 0.7;
const imageFileKB = 100;
const pageSize = 20;
const viewport = { width: 390, height: 844, dpr: 3 };
const postHeight = 600;
const overscan = 5;

const side = viewport.width * viewport.dpr;
const decodedMB = (side * side * 4) / 1e6;
const images = posts * imageShare;

// A post can be cut at both edges of the screen, hence the extra one.
const visible = Math.ceil(viewport.height / postHeight) + 1;
const windowPosts = visible + 2 * overscan;
const windowImages = Math.ceil(windowPosts * imageShare);

// First screen: round trips of 150 ms and 200 KB/s (1.6 Mbit/s), no setup or script time.
const seconds = (trips: number, kb: number) => trips * 0.15 + kb / 200;
const serverHtml = seconds(2, 30 + 20 + 100); // HTML, then CSS and first image together
const clientOnly = seconds(4, 2 + 20 + 300 + 40 + 100); // HTML, CSS and script, data, image

const out = {
  requests: posts / pageSize,
  elements: posts * elementsPerPost,
  jsonMB: (posts * jsonKBPerPost) / 1000,
  decodedMBPerImage: decodedMB,
  decodedGBAll: (images * decodedMB) / 1000,
  downloadMB: (images * imageFileKB) / 1000,
  windowPosts,
  windowElements: windowPosts * elementsPerPost,
  windowImages,
  windowDecodedMB: windowImages * decodedMB,
  windowWorstDecodedMB: windowPosts * decodedMB,
  serverHtml,
  serverHtmlWithData: seconds(2, 30 + 20 + 100 + pageSize * jsonKBPerPost),
  clientOnly,
};
console.log(out);

assert.equal(out.requests, 25);
assert.equal(out.elements, 15_000);
assert.equal(out.decodedMBPerImage.toFixed(1), "5.5");
assert.equal(out.decodedGBAll.toFixed(1), "1.9");
assert.equal(out.windowPosts, 13);
assert.equal(out.windowElements, 390);
assert.equal(out.windowImages, 10);
assert.equal(Math.round(out.windowDecodedMB), 55);
assert.equal(Math.round(out.windowWorstDecodedMB), 71);
assert.equal(out.serverHtml.toFixed(2), "1.05");
assert.equal(out.serverHtmlWithData.toFixed(2), "1.25");
assert.equal(out.clientOnly.toFixed(2), "2.91");
