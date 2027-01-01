# Photos

The owner's choice (28 Dec 2026): all the family's photos on their server, not encrypted, as files in three folders.

| Folder | What | Who can open it |
|---|---|---|
| `Work` | Business photos and videos | People with a login. Tohyee, with a key an admin makes |
| `Personal` | Family | People with a login |
| `Frame` | Copies of the ones picked for the kitchen screen; the originals are in Personal or Work | The kitchen screen too |

**Family photos never go to an AI.** Only `Work` may ever be shared with Tohyee.

- **Tohyee and Work** (`src/work-share.js`): under More, an admin makes a key for Tohyee. With it Tohyee's server can list, show and play what's in `Work` (`/api/work/v1`, on the people's address only) and nothing else. It can't add, change or delete. One key at a time; only its SHA-256 is kept. The folder is checked on every request, so a photo moved to Personal stops showing at once. Tohyee's AI doesn't get them yet.
- **Choosing where:** in the server's window, Photos. `tools.ps1` makes `BooBooHome Photos` inside the picked folder, lets only the BooBooHome service, administrators and the person who picked it open it, and writes the choice in `%ProgramData%\BooBooHome\choices`, which the service can read but not change. Picking another place copies everything there, checks each file, then switches. The old folder is left for the owner to delete.
- **The folders are what's true** (`src/library.js`). The database only remembers what's in them, and looks again every five minutes, so photos copied in, moved or deleted with Windows are noticed. `.booboohome-photos` marks the right drive: without it nothing is taken for deleted.
- **From phones:** pieces of 2 MB, so a cut-off send carries on. New ones go in a folder for the month they were taken. The same photo is kept once in each folder.
- **Never lost:** BooBooHome never writes over a photo. It only deletes one from Personal or Work when a parent login set as admin asks and confirms, and then it waits 30 days in Recently deleted; the second copy, if there is one, keeps its own. Taking one off the frame first makes sure there's another copy.
- **Choosing and tidying:** select many by tapping or dragging, swipe through them full screen, tidy up or pick for the frame twenty at a time (nothing happens until the end), and make albums, which are ordinary folders.
- **The first look through** (0.13.0): the server finds things worth tidying by itself, one photo at a time in the background, and shows them under Tidy up. Nothing is sent anywhere and no AI service is used.
  - *Look-alikes*: a rough and a closer fingerprint of each photo (`previews.look`), set against photos taken within two minutes, and against any that look much the same. One is starred: on the frame, then kept or in an album, then the camera's own file, then the biggest. Alike isn't the same: two order cards can differ by one name. So only a photo that matches the starred one in every small part (`samePicture`) starts crossed out, and never one that's on the frame or already kept. The rest are for a person to choose.
  - *Live Photos*: a `.mov` with a photo of the same name beside it, and an iPhone's Live Photo mark inside it. An admin can delete all those short videos at once; each one's photo has to be there, whole.
- **Recently deleted** (0.13.0): whatever is deleted in BooBooHome waits in `.deleted`, on the same drive, for 30 days. An admin can put things back where they were, or empty it to get the room back. What's deleted with Windows doesn't go there.
- **Cropping for posts** (0.14.0): 4:5, 9:16 or square, one photo or up to 100. The server suggests a place for each (what stands out most, or the spot chosen for the frame), and a person checks. Each crop is a new JPEG at full size, in the album `Instagram 4x5`, `Stories 9x16` or `Square 1x1` beside where it came from; the original is never touched. Its colours are the original's, number for number, with the same colour profile (an iPhone's is wider than sRGB, and silver and gold have to look true), and where it was taken is left out. Cropping one again in the same shape puts the last try in Recently deleted. Crops aren't asked about when tidying up. Videos can't be cropped yet.
- **Second copy:** on another drive, every night after 2 am and when it's chosen. It adds, and never deletes or overwrites.
- **To look at:** smaller pictures are made once (`src/previews.js`) and kept in `data/previews`, without where the photo was taken. "Save" gives the original.

Not tried: real Live Photos copied from an iPhone (the test uses a made-up file with the mark in it), look-alikes on real photos (how close counts as alike may need tuning), a real iPhone's photo picker (it may turn HEIC into JPEG and leave out the moving part of a Live Photo), and folders with tens of thousands of photos on a slow drive.

**Videos on the frame** aren't built yet. First, the kitchen screen's Server page has "Can this screen play videos?" (0.9.1): three made-up clips in `public/try` (H.264 720p, H.264 1080p, HEVC 1080p, no sound) with how smoothly each played. What the real frame says decides how the server makes its copies. Take the button and clips out once that's done.
