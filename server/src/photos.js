"use strict";
const { Problem } = require("./util");

/** A JPEG without its hidden details (where and when it was taken, the camera). Throws if it isn't a JPEG. */
function cleanJpeg(data) {
  const bad = new Problem(400, "That file isn't a photo BooBooHome can read.");
  if (data.length < 100 || data[0] !== 0xff || data[1] !== 0xd8) throw bad;
  const keep = [data.subarray(0, 2)];
  let at = 2;
  while (at + 4 <= data.length) {
    if (data[at] !== 0xff) throw bad;
    const marker = data[at + 1];
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xda) {
      keep.push(data.subarray(at));
      return Buffer.concat(keep);
    }
    const size = data.readUInt16BE(at + 2) + 2;
    if (size < 4 || at + size > data.length) throw bad;
    // APP1 to APP15 and comments hold the hidden details; APP2 (colour) and APP14 (Adobe) are needed to draw it.
    const hidden = marker === 0xfe || (marker >= 0xe1 && marker <= 0xef && marker !== 0xe2 && marker !== 0xee);
    if (!hidden) keep.push(data.subarray(at, at + size));
    at += size;
  }
  throw bad;
}

module.exports = { cleanJpeg };
