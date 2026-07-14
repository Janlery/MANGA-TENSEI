# Manga Tensei 漫画转生

[中文](README.md) | **English**

**Convert data-sync backup files between manga reader apps — move across systems and apps without losing your library, and keep your backups worry-free.**

Switching phones, platforms, or manga apps shouldn't mean starting your shelf from scratch. Drop the backup exported from your old app into the web page, pick a target format, hit convert — and your library reincarnates into the new app with categories, chapters and reading progress intact. Past-life memories included.

**Use it online → https://janlery.github.io/MANGA-TENSEI/**

## Screenshots

| Initial UI | Backup loaded | Conversion done |
| :---: | :---: | :---: |
| ![Initial UI](docs/screenshots/screenshot-initial.png) | ![Backup loaded](docs/screenshots/screenshot-loaded.png) | ![Conversion done](docs/screenshots/screenshot-converted.png) |

> English UI preview: ![English UI](docs/screenshots/screenshot-english.png)

## What it does

Manga apps don't speak each other's backup language: Mihon on Android uses protobuf, Aidoku on iOS uses property lists, Tachimanga ships a SQLite database inside a zip… This manga backup converter translates between them.

**Preserved in conversion:** library · categories · chapter lists · read state · reading progress · history · source info

Whether you want to convert a Tachimanga backup to Aidoku, move an Aidoku backup back to Mihon, or migrate between Tachiyomi forks, it's a single drag-and-drop. Paperback (`.pas4`) and Mangayomi (`.backup`) backups can be imported too and converted to any writable format above — your whole manga library migration in one page.

## How to use (three steps)

1. **Export a backup** — from your old app's settings
2. **Drop it in** — open [Manga Tensei](https://janlery.github.io/manga-tensei/) and drop the file into the speech bubble; the format is auto-detected and you'll see manga/chapter/progress stats
3. **Convert & download** — pick the target format, hit Convert, and import the downloaded file into your new app

The interface has a Chinese/English toggle and works fine in mobile browsers.

## FAQ

**Will the new app still update manga online after conversion?**
Cross-family conversion (e.g. Mihon → Aidoku) keeps the original source names and manga URLs — as long as the new app has a plugin/extension for the same source, online updates keep working. Without a matching source, your library and history are still fully preserved.

**Is my backup file safe?**
Yes. This is a purely static web page with no backend — parsing and conversion happen entirely in your browser. Once the page has loaded, it even works offline.

**Do Tachiyomi forks lose data between each other?**
Fork-to-fork conversion (Mihon ↔ SY ↔ J2K ↔ Yokai ↔ Neko) passes protobuf objects straight through: all shared fields survive, including tracking services and reading history. Only fork-specific extras (SY's metadata, Neko's merged manga, etc.) are dropped.

## Under the hood

Pure front-end TypeScript — no framework, no backend:

- [protobufjs](https://github.com/protobufjs/protobuf.js) parses the five Tachiyomi-family `.proto` schemas at runtime
- [sql.js](https://github.com/sql-js/sql.js) (SQLite compiled to WASM, lazy-loaded) reads and writes the Tachimanga database; 64-bit source ids round-trip through text CAST with no precision loss
- [fflate](https://github.com/101arrowz/fflate) handles the gzip / zip containers
- The UI is black-and-white manga style: panel frames, interactive speech bubbles, halftone and speed lines

## Development

```bash
npm install
npm run dev       # dev server
npm run build     # build to dist/
npm run preview   # preview the build
```

Pushes to `main` are built and published to GitHub Pages automatically (first time: set Settings → Pages → Source to GitHub Actions).

## Acknowledgements

This project references [getBoolean/manga_backup_converter](https://github.com/getBoolean/manga_backup_converter).

## License

[MIT](LICENSE)
