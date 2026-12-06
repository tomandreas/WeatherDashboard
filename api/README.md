# Vessel photo API – for partner servers

The vessel photo collection used by WeatherDashboard and the ForeFlight AIS layer.
This note has **no secrets**. Your personal upload code is sent to you separately; keep it in a
server-side config file or environment variable only (never in a browser, an app bundle or a repo).

## Reading photos (no code needed)

| What | URL |
|---|---|
| Photo index | `https://tomandreas.github.io/ais-photos/photos.json` |
| Image | `https://tomandreas.github.io/ais-photos/<file>` |
| Vessel names | `https://tomandreas.github.io/ais-photos/vessels.json` |

`photos.json` is keyed by MMSI: `{ "257000001": [ { "file": "257000001-1.jpg", "credit": "Photo: …" } ] }`.
The first photo in a list is the preferred one. `vessels.json` is `[ { "name": "…", "mmsi": "…" | null } ]`.
Files are cached for up to 10 minutes; re-reading every 10–15 minutes is plenty.

**Always show the `credit` text with the photo.** Only approved photos are in these files.

## Uploading a photo (personal code)

`POST https://wxdashboard.vercel.app/api/vessel-photo`, `Content-Type: application/json`, from your **server**
(the API does not accept calls from other websites' browsers).

```json
{
  "code": "<your personal upload code>",
  "name": "VESSEL NAME AS IN AIS",
  "mmsi": "257000001",
  "photographer": "Airlift (Losinger)",
  "consent": true,
  "image": "<base64 of the JPEG, no data: prefix>"
}
```

- `image`: JPEG, at most 1.5 MB before base64 (1280 px long side is ideal). Strip EXIF/GPS before sending.
- `photographer` becomes the credit `Photo: <photographer>` (max 80 characters).
- `consent: true` confirms you have the photographer's permission to share the photo.
- `mmsi`: 9 digits starting with 2–7. May be left out only for a vessel already in `vessels.json` with an MMSI.
- `name` is upper-cased; it must match the vessel's AIS name.

**Success** – `200 { "ok": true, "pending": true, "id": "…", "mmsi": "…", "name": "…", "credit": "…" }`.
The photo now **waits for approval**. Nothing is published yet. Once approved it gets the next free file name
(`<MMSI>-<n>.jpg`) and appears in `photos.json`, usually within a day. A rejected photo is deleted; you get no reply
either way, so just watch `photos.json`.

**Checks you must handle** – `409 { "error": "…", "code": "…" }`:

| `code` | Meaning | What to do |
|---|---|---|
| `mmsi_required` | Vessel not in the list and no MMSI sent | Send `mmsi` |
| `name_mismatch` | The MMSI belongs to another name in AIS (`aisName` in the reply) | Fix `name` (use `aisName`) or the MMSI |
| `not_in_ais` | MMSI not in current AIS data | Check the number; if it is right, resend with `"force": true` |
| `name_exists` | Another vessel with the same name but a different MMSI is listed (`existing` in the reply) | Use the existing MMSI, or resend with `"separate": true` if it really is a different vessel |

**Other errors** – `400 { "error": "…" }` (bad image, bad MMSI, missing photographer or consent; the upload queue
temporarily unreachable – try again later), `403` wrong code. Do not retry a 4xx automatically except "try again" cases.

## Finding an MMSI (no code needed)

`GET https://wxdashboard.vercel.app/api/vessel-photo?find=<NAME>` → `{ "candidates": [ { "mmsi", "name", "type", "lastSeen" } ] }`
from current AIS data (exact name first, else up to 10 partial matches).

## Please do not

- write to the `ais-photos` GitHub repo directly (all changes go through this API and the approval step);
- send more than a few uploads per minute;
- share the upload code with anyone else. If it leaks, tell Tom A. Østrem and he will issue a new one.
