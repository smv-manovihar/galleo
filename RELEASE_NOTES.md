# Galleo v1.5.0

> **Upgrading:** The first start updates how file paths are stored, and saves a copy of your database as `galleo.db.before-v8.bak` first. Your library and review marks are kept. The backup is not deleted automatically; once your library looks right, you can delete it from the data folder (`%APPDATA%\galleo` on Windows). Your next scan scores existing videos again, so it takes longer than usual once.

## What's New

* **Choose where removed files go:** System trash (default), a folder of your choice, or permanent delete, which asks for confirmation every time.
* **Name conflicts when organizing:** When a file already exists, keep both, skip it, or replace it. Replacing moves the existing file to the system trash first.
* **Scan rules:** Set a folder depth and a minimum or maximum file size, and choose whether subfolders are scanned.
* **Culling order:** Review similar shots together, lowest quality first, oldest, newest, or in random order.
* **Cancel an update download:** Downloads can be stopped while they run.
* **Updates without the wizard (Windows):** From this version on, "Install & Restart" updates Galleo in its current folder and opens it again. Updating to 1.5.0 itself still shows the setup wizard.

## Improvements

* **Smaller app:** Tools for other operating systems are no longer included. On Windows the download shrinks from 367 MB to 308 MB, and the installed app from 1.4 GB to 0.9 GB.
* **Easier on a full system drive (Windows):** Installing Galleo on another drive no longer unpacks all of it on the system drive first.
* **Faster duplicate grouping:** Grouping runs in the background and no longer blocks the app. Large libraries load in smaller parts.
* **Verified updates:** Installers are only accepted from this project's GitHub releases, and are checked against their SHA-256 digest when downloaded and again before they run.
* **Stricter file access:** Opening, moving and deleting is limited to your chosen folders and the files in your library.
* **Safer exact copies:** Large files are compared in full before they are treated as exact copies.

## Bug Fixes

* **Unplugged drives emptied the library:** Scanning while a drive or folder could not be read removed its files and review marks from the library. They now stay, and Galleo tells you which folder could not be read.
* **Sharp videos marked as blurry or dark:** Videos were judged on a single frame, so a fade or a loading screen could decide. Galleo now looks at four frames across the video.
* **Space did nothing while culling:** Space, M, F, R and the speed keys now work on the culling card's video. Holding Space counts as one press.
* **Video player tooltips got stuck:** The first tooltip stayed open and blocked the next one.
* **Organized files could appear twice:** A moved file could be listed again and offered as its own duplicate. On macOS and Linux, organizing could also write wrong paths.
* **Settings without effect:** Several scan, trash and review settings were saved but never used. They work now, and start at values that keep your library as it was. If you had set a subfolder or minimum size limit, check it under Scan Rules.
* **Excluded names hid whole libraries:** A library stored below a folder such as `Temp` is no longer skipped.
* **Quality settings left old scores:** Changing a threshold now updates the scores as well as the flags.
* **Install folder with other files in it (Windows):** Setup could install straight into a folder such as `Galleo Photos`, and a later update or uninstall would have deleted everything in it. New installations always get their own `Galleo` subfolder.
* **Special characters:** Files with `#` or `%` in their name display correctly.

---

**Full Changelog**: [v1.4.1...v1.5.0](https://github.com/smv-manovihar/galleo/compare/v1.4.1...v1.5.0)
