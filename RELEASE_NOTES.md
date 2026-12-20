# Galleo v1.4.0

## What's New

* **Reworked organize view:** Settings are grouped into three clear steps (Folders, Folder Structure, Mode), and moving or copying files now asks for confirmation first, showing the file count, destination, pattern and total size.
* **Organize results:** After a run, a results card shows how many files were moved or copied, lists any failures with their reasons, and offers to open the destination folder.
* **Year folders by default:** New libraries organize into year folders (`YYYY/`), with a new "Year" preset alongside the existing ones.
* **Continue playback in the preview:** Opening a culling card's video in the preview picks up where you were, and closing the preview hands the position back to the card.
* **Scroll to change volume:** Scrolling over a video's volume control adjusts the volume in 5% steps.
* **Key badges for shortcuts:** Tooltips now show keyboard shortcuts as key badges instead of bracketed text.

## Improvements

* **Faster, lighter scanning:** Photos are decoded once for analysis instead of three times, image and video processing threads are capped, and scan concurrency adapts to available memory, so large scans no longer exhaust RAM on 8 GB machines.
* **Faster video indexing:** Videos are processed in parallel with photos instead of one at a time.
* **Faster duplicate detection:** Similar-photo grouping uses an index instead of comparing every pair, with identical results.
* **Faster trashing:** Files go to the Recycle Bin in batches.
* **Smoother video zoom:** Wheel zoom responds instantly instead of trailing behind the scroll.
* **New shortcuts:** Playback speed is now Shift+< / Shift+>, and rotation is R (right) / Shift+R (left).
* **Keyboard navigation on videos:** A/D and ←/→ move between items in the preview; ←/→ seek only while the video player is focused.
* **Snappier folder picker:** The organize source picker applies your selection once when it closes, instead of reloading on every checkbox.
* **Quicker preview opening:** Neighbouring photos preload only after the preview has finished opening.

## Bug Fixes

* **Trashing failed silently:** Files held open by the image processor could not be moved to the Recycle Bin, and failed files disappeared from view until the next refresh. Trash now works reliably, keeps failed files visible, and explains why they failed.
* **Different videos marked as duplicates:** Video durations and dimensions were never read, so unrelated recordings (such as separate playthroughs of the same game) could be grouped as duplicates. Durations are now read correctly, video fingerprints sample the whole video, and existing videos are re-analyzed on the next scan.
* **Organize could overwrite files:** Moves and copies now never replace an existing file, files already in place keep their names, and an outdated preview can no longer be applied.
* **Culling cards flickered with a broken image:** Video thumbnails broke after the data folder moved; thumbnail paths now follow the current folder.
* **Two players in the preview:** The culling card's video kept playing when the preview opened.
* **Empty library kept reloading:** An unscanned library no longer refetches media in a loop.
* **Disabling a folder hid others:** Disabling `C:\Photos` no longer hides `C:\Photos2`.
* **Date details overflowed:** Long date labels in the properties panel no longer truncate the dates.
* **Dashboard icons:** Quick-action icons are now centered on their items.

---

**Full Changelog**: [v1.3.0...v1.4.0](https://github.com/smv-manovihar/galleo/compare/v1.3.0...v1.4.0)
