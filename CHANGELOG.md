# OpenHiggsfield changelog

This is a selection of changes from [the commit history](https://github.com/imagine-art/OpenHiggsfield/commits/main/). For packaged downloads, use [GitHub Releases](https://github.com/imagine-art/OpenHiggsfield/releases).

## Unreleased

[Changes since 1.0.0](https://github.com/imagine-art/OpenHiggsfield/compare/v1.0.0...main)

### New pictures and clips

Film stills replace the drawn 3D scenes on every cover, and six new clips loop on the home page and in Community. We made them with ImagineArt and Happy Wan from our own prompts, which are in [the record](browser-studio/docs/preview-media.json). The pictures are AVIF files, checked to look the same as the originals, and the README header is a smooth animation at a fraction of its earlier size.

### Fixes

- Two tabs on the same Episodes series, guided movie, storyboard, Camera Moves draft or film still no longer erase each other's work. Each tab shows what the other saved and keeps its own open episode, scene or panel. Comics, series and motion designs already worked this way.

## [1.0.0](https://github.com/imagine-art/OpenHiggsfield/releases/tag/v1.0.0) · 29 December 2026

The first stable release of the browser studio. OpenHiggsfield is free and open source under Apache 2.0.

### Create and edit

- **Rates** compares provider prices by billing unit, with ImagineArt first, and estimates the cost of a batch.
- The multitrack editor saves a project archive with its media. Existing linked timelines still open in the original editor.
- Generate pixel art and English speech in the browser. Record or mix dialogue, cue a voiceover, and lower the original soundtrack while speech plays.
- Edit selected areas of a picture, remove a background locally, and exchange layered projects as OpenRaster files.
- Keep alternate takes when moving shots between Storyboard and Cinema. Export timed voice tracks with an animatic.
- Move editable Cinema and Editing Room projects between devices with their source media. Compare versions and recover deleted media in Library.

### New: Storyboard app

[`apps/storyboard`](apps/storyboard/README.md) turns a written scene into a shot list, directs each camera, keeps characters consistent, compares takes and exports the storyboard as a video. ([#1](https://github.com/imagine-art/OpenHiggsfield/pull/1) to [#10](https://github.com/imagine-art/OpenHiggsfield/pull/10), [#12](https://github.com/imagine-art/OpenHiggsfield/pull/12), [#14](https://github.com/imagine-art/OpenHiggsfield/pull/14))

### New: the full studio, as a developer preview

[`studio/`](studio/README.md) holds the full self-hosted studio with its server, library and workflows. It needs more setup than the browser studio and is not part of the stable downloads.

### Models and desktop launcher

- Added verified Z-Image Turbo downloads and a choice of standard or compact Wan video packs on compatible ComfyUI setups.
- Added **Start with provider** for a session with fal, Replicate, or ImagineArt. Review a text-to-image request before sending it. The key stays in the launcher.

### Fixes

- A paid result that does not fit in the browser can be collected again without paying twice. ([#17](https://github.com/imagine-art/OpenHiggsfield/pull/17))
- Open tabs no longer overwrite each other's comic, series and motion drafts. ([#19](https://github.com/imagine-art/OpenHiggsfield/pull/19))
- Deleting a canvas frees its files. ([#21](https://github.com/imagine-art/OpenHiggsfield/pull/21))
- Aligned timeline playback, subtitles, and exported frames. Preserved stacked effects through undo and export.
- Fixed keyboard, touch, and Back navigation in menus and search.
- The repository now includes a [tool manual](docs/README.md), [editable example projects](examples/README.md) and a [Docker Compose setup](docs/self-hosting.md).

[Everything since the last release](https://github.com/imagine-art/OpenHiggsfield/compare/studio-2026.12.29...v1.0.0)

## [studio-2026.12.29](https://github.com/imagine-art/OpenHiggsfield/releases/tag/studio-2026.12.29) · 29 December 2026

- Shipped the browser studio and portable launchers for macOS, Windows, and Linux, with a local runner and model setup guide.
- Added storyboard soundtracks and timed effects in Editing Room, with editable timeline and MP4 export.
- Added shared Canvas rooms, mobile navigation, and a local profile for recent projects.
- Added a searchable guide with desktop and phone views.

[Source at this release](https://github.com/imagine-art/OpenHiggsfield/tree/0dfcd6d09e641eb0295c5d98d5239d2ad29a6b0e)
