# Changelog

## 3.0.0
- HadiEditor is now a Windows desktop app (Electron) instead of a local web site.
- Settings: site folder picker (works with Google Drive for Desktop), backup / output / data folders, number of kept backups, automatic site-version step, built-in preview server (port, phone access).
- Releases list and an in-app update popup (GitHub Releases).
- The editor itself is only reachable from the app window (secret token, loopback only).

### Before (web version 1.0 – 2.0)
Visual editor served by a small Node.js server, started with `start.bat`.
