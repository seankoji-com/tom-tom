# Lane Cove River environment: sources and credits

The river around the course is built from free, open data. The game ships two baked files, `public/environment/lane-cove.json` (61 KB) and `public/environment/lane-cove.bin` (1.1 MB), and loads nothing from the network while it runs.

## Data sources

| Source | Used for | Licence | Credit |
|---|---|---|---|
| [OpenStreetMap](https://www.openstreetmap.org/copyright), through the Overpass API | River banks, building footprints, piers and pontoons, mooring fields, charted piles, parks and bushland, beaches, streets, the club and wharf outlines | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) | © OpenStreetMap contributors |
| [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/), terrarium encoding, from the Mapzen/Tilezen open elevation mosaic | Hill shapes on both banks and the far skyline | Open data, attribution required ([details](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)) | See below |

Required elevation credit: Mapzen. Australia terrain data © Commonwealth of Australia (Geoscience Australia) 2017. Global ETOPO1 terrain data U.S. National Oceanic and Atmospheric Administration. United States 3DEP (formerly NED) and global GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey. The tiles used here cover Sydney only, so the other regional credits in the Mapzen list do not apply.

The baked files contain data derived from OpenStreetMap. They are offered under ODbL 1.0. The game shows "© OpenStreetMap contributors" on screen.

## Snapshot

The bake recorded where each extract came from. The same record is in the manifest under `sources`.

| Extract | Overpass instance | Requested | OSM data timestamp |
|---|---|---|---|
| shore (piers, beaches, seamarks, walls) | overpass-api.de | pinned to 2026-12-11T00:00:00Z | 2026-12-11T11:45:35Z |
| water, cover, buildings, roads | overpass.openstreetmap.fr | current data | 2026-12-11T12:09:01Z |

The main Overpass server was at capacity on 11 December 2026 and answered only the first date-pinned query. The French mirror keeps no history, so the other four extracts are a live snapshot taken about twelve hours after the pinned date. Elevation tiles are zoom 14 for the 4.4 km by 3.6 km near field and zoom 12 for the 12.8 km far field.

## Place

The sim origin (course start) is at 33.83725° S, 151.16990° E, on the Lane Cove River about 150 m south-south-east of the Lane Cove 12ft Sailing Skiff Club at Longueville. Sim +x is true east and +z is true north, so the 085° course and the 030° breeze keep their compass meaning. The nearest bank is 126 m from the start, the line marks and the turning mark.

## What is mapped and what is made up

Real, from the data:

- Both banks, Tambourine Bay, Woodford Bay, the Hunters Hill and Woolwich peninsula, Cockatoo Island and the hills behind them.
- 823 building footprints, each drawn as its smallest enclosing rectangle with a roof.
- 314 piers and pontoons, 38 charted piles (including the Woolwich Baths enclosure), the Longueville Wharf deck and the clubhouse footprint.
- 34 mooring fields. The 360 yachts sit inside those mapped areas, 20 m to 125 m off the bank and at least 150 m from the course. Their exact positions are seeded.
- Parks, bushland, beaches, mangrove wetland and streets, which decide where trees grow and what the waterline looks like.

Made up, and flagged in the data where it matters:

- 1,891 houses. OpenStreetMap has few footprints on the Hunters Hill and Woolwich side, so the bake places houses along mapped residential streets and behind unmapped garden foreshore at a typical lot spacing. Each carries a "synthetic" flag in the building records. The street and land use are real; the house is not.
- 16,080 trees. Only 21 are mapped. The rest are a seeded scatter whose density and species mix follow the land cover: gums and she-oaks in bushland and on the foreshore, jacarandas in drifts through the gardens, with figs, palms, cypresses and Norfolk Island pines.
- Building heights, wall and roof colours, except where a footprint has a `building:levels` tag.
- Bank shape within about 60 m of the water. The elevation data is roughly 30 m and smeared across the shoreline, so banks rise from the mapped waterline at a set slope until they meet the measured hill.
- The clubhouse, its rigging deck and pontoon, and the Longueville Wharf shed. These are modelled by hand on the mapped footprints.

## Photo references

Looked at for modelling only. No pixels from them are in the game.

- The owner's photos from the club and from the water.
- [LC12ftSSC Clubhouse 01](https://commons.wikimedia.org/wiki/File:LC12ftSSC_Clubhouse_01.jpg) and [Longueville Wharf](https://commons.wikimedia.org/wiki/File:LonguevilleWharf.JPG) on Wikimedia Commons.

`public/lane-cove-river-view.jpg`, the far-bank plate from the 2D prototype, stays in the repository for history. The game no longer loads it.

## Rebuilding the assets

```sh
NODE_USE_ENV_PROXY=1 node tools/environment/fetch.mjs   # downloads to .artifacts/environment-raw/
node tools/environment/bake.mjs                         # writes public/environment/
```

`fetch.mjs` holds the Overpass queries and skips files it already has (`--force` refetches). `OSM_DATE=live` asks for current data and `OVERPASS_URL` picks another instance. The bake is deterministic: the same downloads give byte-identical files. It also writes a map of the result to `.artifacts/environment-raw/bake-preview.png` for checking by eye. `tools/environment/config.mjs` holds the origin, extents and grid sizes.
