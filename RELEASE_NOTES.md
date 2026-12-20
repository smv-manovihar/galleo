# Galleo v1.4.1

## Bug Fixes

* **HEIC photos could not be viewed:** iPhone photos (`.heic` / `.heif`) showed blank thumbnails and an empty preview. Galleo now decodes them itself, so they display in the grid, the preview and duplicate review.
* **HEIC photos skipped by analysis:** HEIC photos had no blur or brightness scores, were left out of similar-photo detection, and were re-analyzed on every scan. They are now fully analyzed, and existing HEIC photos are picked up on your next scan.

---

**Full Changelog**: [v1.4.0...v1.4.1](https://github.com/smv-manovihar/galleo/compare/v1.4.0...v1.4.1)
