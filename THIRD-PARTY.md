# Work by others that BooBooHome builds on

- **Home Assistant** (https://github.com/home-assistant/core), Apache License 2.0. How `server/src/sonos.js` groups speakers, waits for them, and names what's playing follows its Sonos integration. Rewritten in JavaScript for BooBooHome.
- **SoCo** (https://github.com/SoCo/SoCo), MIT License, copyright (c) Rahim Sonawalla and individual contributors. How `server/src/sonos.js` finds speakers, what it says to them, and how it plays Spotify links and favourites follows SoCo, which Home Assistant uses. Rewritten in JavaScript.
- **python-plexapi** (https://github.com/pushingkarmaorg/python-plexapi), BSD 3-Clause License, copyright (c) Michael Shepanski and contributors. How `server/src/plex.js` signs in and reaches a Plex server follows it. Rewritten in JavaScript.
- **Tapo IR Hub** (https://github.com/Loadst0ne/tapo-ir-hub), MIT License, copyright (c) 2026 Loadst0ne. What `server/src/tapo.js` asks a Tapo H110 for follows it. Rewritten in JavaScript.
- **python-kasa** (https://github.com/python-kasa/python-kasa), GPL-3.0-or-later. No code from it is here. Its authors' published description of the hub's sign-in (KLAP) was used to write `server/src/tapo.js`, and the pretend hub in the tests was checked with it.
- **eufy-sdk** (https://github.com/mega-yfue/eufy-sdk), Apache License 2.0, with **mqtt** (MIT) and **protobufjs** (BSD 3-Clause). Used as it is, to reach Eufy cameras. Unofficial: not affiliated with Anker or eufy.
- **sharp** (https://github.com/lovell/sharp), Apache License 2.0, with **libvips** and the libraries in it (LGPL-3.0-or-later and others; the list is in `node_modules/@img/sharp-*/README.md`). Used as it is, to make smaller pictures of photos.
- **libheif-js** (https://github.com/catdad-experiments/libheif-js), LGPL-3.0, a build of **libheif** and **libde265**. Used as it is, to open iPhone photos. Its licence is in `node_modules/libheif-js`, and that folder can be swapped for another build.
- **qrcode-generator**, MIT License, copyright (c) Kazuhiko Arase. Used as it is.
- **Figtree** and **Fraunces** fonts, SIL Open Font License 1.1 (`server/public/fonts/LICENSES.txt`).

## MIT License (SoCo, Tapo IR Hub)

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## BSD 3-Clause License (python-plexapi)

Copyright (c) 2010, Michael Shepanski
All rights reserved.

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

    * Redistributions of source code must retain the above copyright notice,
      this list of conditions and the following disclaimer.
    * Redistributions in binary form must reproduce the above copyright notice,
      this list of conditions and the following disclaimer in the documentation
      and/or other materials provided with the distribution.
    * Neither the name python-plexapi nor the names of its contributors
      may be used to endorse or promote products derived from this software without
      specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
