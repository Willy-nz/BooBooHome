"use strict";
/* Opens iPhone photos (HEIC) away from the rest of the server, as it takes a second or so of hard work each. */
const { parentPort } = require("node:worker_threads");
const libheif = require("libheif-js/wasm-bundle");

const read = (image, width, height) => new Promise((done, fail) => image.display({ data: new Uint8ClampedArray(width * height * 4), width, height }, (r) => (r ? done(r.data) : fail(new Error("can't read it")))));
let last = Promise.resolve();
parentPort.on("message", ({ id, data }) => {
  last = last.then(async () => {
    try {
      const images = new libheif.HeifDecoder().decode(data);
      if (!images.length) throw new Error("no picture in it");
      const image = images.find((i) => i.is_primary && i.is_primary()) || images[0];
      const width = image.get_width();
      const height = image.get_height();
      if (width * height > 100e6) throw new Error("too big");
      const pixels = await read(image, width, height);
      for (const i of images) i.free();
      parentPort.postMessage({ id, width, height, data: pixels }, [pixels.buffer]);
    } catch (error) {
      parentPort.postMessage({ id, error: String(error.message || error) });
    }
  });
});
