# Perus POS Desktop

A folder with Node, the till's service and its screens. It needs no administrator, no Docker and no internet to sell.

## Make it

On Windows with Node 24, from the root:

```sh
npm install
npm run build -w @perus/pos
npm run package:pos -- --cloud https://api.example.com
```

`--cloud` is the address of the **API**. `--fullscreen` opens the till over the whole screen. The result is
`dist/PerusPOS-0.1.0-win-x64.zip` with its checksum.

**Sign it before handing it out.** Windows warns about unsigned programs, and the copy of Node inside has lost Node's signature,
because it is changed to run without a console window. Buy a code-signing certificate and run `signtool` on `Perus POS.exe`, then
zip the folder again.

## Install, update, remove

| | |
|---|---|
| Install | Unpack the zip, start *Install.cmd*. Then pair the till with the code from Perus Cloud under *Devices* |
| Update | The same with the new version. Sales, settings and pairing stay |
| Remove | `uninstall.ps1` in the program folder. Records stay, because they may not have reached the cloud, or must be kept for tax |

| Folder | Holds |
|---|---|
| `%LOCALAPPDATA%\Programs\Perus POS` | The program |
| `%LOCALAPPDATA%\PerusPOS` | The database and the key. **Never copy it to a second till**: both would use the same numbers |

Each Windows user has an installation of their own. Use one Windows account on a till.

The service starts with Windows, restarts after a crash, and keeps running when the window is closed.
`"Perus POS.exe" launcher.mjs --stop` stops it.

## Settings for special cases

| Variable | Default | |
|---|---|---|
| `PERUS_CLOUD_URL` | From the package | Address of the API |
| `PERUS_PORT` | 47800 | The till's own port, on this computer only |
| `PERUS_DATA` | `%LOCALAPPDATA%\PerusPOS` | Data folder |
| `PERUS_LAN_PORT`, `PERUS_LAN_DISCOVERY` | 47811, 47810 | Ports of the branch network |
| `PERUS_LAN_SEARCH` | Broadcast | Address of the host, when it is not found by itself |
| `PERUS_FDMS_URL` | – | A ZIMRA simulator on this computer, for tests |

There are no automatic updates yet.
