# Recordly Windows Setup Notes

## Environment & Versions
- **OS:** Windows
- **Git:** `git version 2.56.1.windows.2`
- **Node version manager:** `fnm 1.39.0`
- **Node.js (active default):** `v22.24.0` (LTS; `v20.20.2` is also still installed in `fnm`)
- **npm:** `10.9.9`
- **Visual Studio Build Tools:** `18.13.2` (`C:\Program Files (x86)\Microsoft Visual Studio\18\BuildTools`)
  - Workload: **Desktop development with C++**
  - Compiler: `MSVC 19.52.37032.0` (VS 2026 default toolset)
  - Windows SDK: `10.0.28000.0`
  - CMake: bundled inside Build Tools (`Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe`)
- **Python:** Not installed (not needed for `uiohook-napi` during setup)

## Git Remotes
- `origin`: `https://github.com/Mehhedi7/recordly.git` (fetch & push — your fork)
- `upstream`: `https://github.com/webadderallorg/Recordly.git` (fetch only; push URL is set to `no_push` to prevent accidental pushes to the original project)

> **Security reminder:** Never commit, print, or store passwords or tokens in this repository.

## Before Running Commands in a New PowerShell Window
`fnm` is not yet configured in a PowerShell profile, so run this first in any new PowerShell window to activate Node `v22.24.0`:

```powershell
$env:PATH = "C:\Users\User\AppData\Roaming\fnm\aliases\default;" + $env:PATH
```

Also use **`npm.cmd`** instead of `npm` in PowerShell, because PowerShell's script execution policy on this PC blocks `npm.ps1`.

## Exact Commands

### Install dependencies
`README.md` does not document a dev install command; `package.json` uses `npm` with `package-lock.json` and runs `node scripts/postinstall.mjs` automatically.

```powershell
cd "C:\Users\User\Downloads\recordly-fork"
npm.cmd install
```

*(For reference, Recordly's GitHub Actions Windows build uses `npm ci --ignore-scripts`, builds FFmpeg from source, runs `npx electron-builder install-app-deps`, and runs `npm run build:platform-native-helpers`.)*

### Re-run postinstall / rebuild native helpers
```powershell
npm.cmd run postinstall
```

To rebuild only the platform native helpers without re-running `install:ffmpeg` or `rebuild:native`:

```powershell
npm.cmd run build:platform-native-helpers
```

### Run in development mode
```powershell
npm.cmd run dev
```

Vite serves the renderer at `http://127.0.0.1:5173/`, builds `dist-electron/preload.js` and `dist-electron/main.cjs`, and opens the `Recordly` Electron window.

### Build / package for Windows (not run during setup)
From `package.json`:

```powershell
npm.cmd run build:win
```

Other useful scripts defined in `package.json` (not run during setup):
- `npm.cmd run build` — build native helpers, TypeScript, Vite bundle, smoke check, and `electron-builder`
- `npm.cmd run typecheck` — `tsc --noEmit`
- `npm.cmd test` — `vitest --run`

## Problems Hit & How They Were Solved

1. **`node` and `npm` not recognized in a fresh PowerShell window**
   - **Cause:** Node.js is installed through `fnm`, and no PowerShell profile script exists to initialize `fnm` automatically (nor is `fnm`'s `default` alias folder in Windows `PATH`).
   - **Fix:** Add `C:\Users\User\AppData\Roaming\fnm\aliases\default` to `$env:PATH` in the current PowerShell session (or run `fnm env`).

2. **`npm install` warned `EBADENGINE` (Node `>=22.12.0` required)**
   - **Cause:** `fnm` originally defaulted to Node `v20.20.2`, while `electron@43.8.13`, `@electron/get@5.0.0`, `@electron/rebuild@4.2.0`, `node-abi@4.33.0`, `@supabase/*`, and `services/recordly-mcp` require Node `>=22.12.0` (CI also uses Node `22`).
   - **Fix:** Installed Node 22 LTS and set it as default using:
     ```powershell
     fnm install 22
     fnm default 22
     ```
     This installed `v22.24.0` with `npm 10.9.9`.

3. **`npm.ps1 cannot be loaded because running scripts is disabled`**
   - **Cause:** Windows PowerShell's script execution policy blocks `npm.ps1` (included with Node 22).
   - **Fix:** Use `npm.cmd` instead of `npm` in PowerShell so we did not have to alter the system execution policy.

4. **`build:windows-capture` failed with `source fingerprint mismatch` (and `build:cursor-monitor` warned)**
   - **Cause:** Recent commits changed C++ source files for `wgc-capture` and `cursor-monitor` after the committed prebuilt `.exe` binaries were generated, and CMake / Visual Studio Build Tools / Windows SDK were not yet installed.
   - **Fix:** Installed **Build Tools for Visual Studio** (`18.13.2`) with **Desktop development with C++**, **Windows SDK**, and **C++ CMake tools for Windows**, then ran `npm.cmd run postinstall`. During configuration, CMake tried `VS 2026 (v143)`, `VS 2022`, and `VS 2019` first (producing expected fallback errors like `MSB8020` for `v143`), then automatically succeeded with **VS 2026 (default toolset)** (`MSVC 19.52.37032.0`) and rebuilt `wgc-capture.exe`, `recordly-gpu-export.exe`, and `cursor-monitor.exe`, updating `helpers-manifest.json`.

5. **`build:nvidia-cuda-compositor` fell back to the bundled `.exe`**
   - **Cause:** Optional NVIDIA Video Codec SDK samples are not installed at `.tmp/video-sdk-samples`.
   - **Result:** Non-fatal; the script automatically used the bundled `electron/native/bin/win32-x64/recordly-nvidia-cuda-compositor.exe`.

6. **First launch of `npm.cmd run dev` waited on `Downloading Electron binary...`**
   - **Cause:** Electron `43.8.13` downloads its desktop binary into `node_modules/electron/dist/` on first run.
   - **Result:** Download finished and the `Recordly` Electron window opened.

## Current Status
### Working (verified)
- Fork cloned into `C:\Users\User\Downloads\recordly-fork` with `upstream` set to fetch-only (`no_push`).
- Node.js `v22.24.0` (LTS) installed and set as `fnm` default.
- `npm.cmd run postinstall` completed with exit code `0`:
  - `install:ffmpeg` verified `win32/x64` binary (`04e130799753`).
  - `rebuild:native` (`uiohook-napi`) succeeded without Python.
  - `build:mcp` succeeded.
  - `build:whisper-runtime` staged `whisper.cpp v1.8.4` for `win32-x64`.
  - `build:windows-capture`, `build:windows-gpu-export`, and `build:cursor-monitor` compiled from source and updated `electron/native/bin/win32-x64/helpers-manifest.json`.
  - `build:nvidia-cuda-compositor` used the bundled helper.
  - `build:native-helpers` (macOS) and `build:portal-cursor` (Linux) skipped automatically.
- `npm.cmd run dev` launched Vite (`http://127.0.0.1:5173/`), built `preload.js` and `main.cjs`, downloaded Electron, and opened the `Recordly` desktop window.

### Expected Modified Tracked Files (after native build)
- `electron/native/bin/win32-x64/cursor-monitor.exe`
- `electron/native/bin/win32-x64/helpers-manifest.json`
- `electron/native/bin/win32-x64/recordly-gpu-export.exe`
- `electron/native/bin/win32-x64/wgc-capture.exe`
- `package-lock.json`

### Pending / Not Tested Yet
- Recording a 5-second clip inside Recordly (needs manual confirmation on screen).
- Packaging build (`npm.cmd run build:win`), `npm.cmd run typecheck`, and `npm.cmd test`.
