# Sailor model: sources and licence

`public/sailor.glb` is built by the scripts in this directory. See `docs/sailor-pipeline.md` for how.

## MakeHuman (CC0 1.0)

The body surface, joint centres and skin weights come from MakeHuman's data files, which its authors
released under CC0 1.0 Universal (public domain dedication). No MakeHuman program code is run or shipped.

- Repository: https://github.com/makehumancommunity/makehuman
- Commit: `a8bc2d54ff0ac92e78ff71431b1023eda42bf482`
- Licence texts at that commit: `LICENSE.md` (the asset statement) and `LICENSE.ASSETS.md` (the CC0 text)

The build reads exactly these files, fetched from that commit into `art/sailor/inputs/` (not committed), and
stops if any of them differs from its pinned SHA-256:

| File (upstream path) | Used for | SHA-256 |
| --- | --- | --- |
| `makehuman/data/3dobjs/base.obj` | Body surface, eyes, joint markers | `8e761e6624b8f54536409135d1636da63b32486a90d4897f84e121d144f6fb4c` |
| `makehuman/data/rigs/default.mhskel` | Which markers give each joint centre | `99f179bce0aa850b45d4191a1d0d234c5851f881c057439470ded3bddf729a24` |
| `makehuman/data/rigs/default_weights.mhw` | Skin weights, regrouped onto the sailor's 27 joints | `0f3641d651ae3d00ad6b4ccee43142edb109d3bd909d27d9e4139ef1beed8625` |
| `makehuman/data/targets/macrodetails/caucasian-male-child.target` | Child body shape (one third) | `401b9b0349c88dc7aacb81e71f67daf747fecde0f7fd7f3f6e10fb2ce5586d1e` |
| `makehuman/data/targets/macrodetails/african-male-child.target` | Child body shape (one third) | `5b89c85ed7ba9984b5e57a5844b10eb74ab7fcfa79f77a5a3ec697dd860969ed` |
| `makehuman/data/targets/macrodetails/asian-male-child.target` | Child body shape (one third) | `c1b56e9cc549cd7c463f407557d7adceaa217b528c600d34c19df98bc3d6472e` |
| `makehuman/data/targets/macrodetails/universal-male-child-averagemuscle-averageweight.target` | Build (half) | `4ba5396ddabda448ece15650a566fbebfbb10239256ccb201e8f883429e12249` |
| `makehuman/data/targets/macrodetails/universal-male-child-averagemuscle-minweight.target` | Slim build (half) | `03a9c12855ea7bea9b07191f1d02b6f1e887f118864854e61b8c14bcc110db3c` |
| `LICENSE.md` | Licence record | `edd99571ca62698f78c943fd4fffb159a413c315fa0d4819d3cec5cadaf8b4f1` |
| `LICENSE.ASSETS.md` | Licence record (CC0 text) | `f6089cba01cb570a24712b41ab8a586ccd3cc5ef53dc266ca50b95c288956d2c` |

The pins live in `mh_source.py`; `python3 art/sailor/mh_source.py` re-checks them.

## Authored in this repository

Everything else was written for Tom Tom and is part of this project:

- the rest of the rig (joint list, hand grip measures), the life jacket, shorts and hair shaping, the cap,
  the booties, the UV layout and the kit regions (`body.py`, `layout.py`);
- the texture, painted with numpy (`atlas.py`): no photograph, font, logo or brand mark is used;
- the GLB writer (`export_glb.py`) and the runtime that poses the sailor (`src/render/sabot/sailor-*.ts`).

Blender is used as a tool only: its Decimate modifier reduces the triangle count (`decimate_blender.py`),
and Cycles renders optional inspection images (`render_sheet.py`). No Blender asset enters the model.

## Reference photos

The owner's photos of Toby sailing Tom Tom were looked at to choose the kit colours, the baseball cap and
the hair colour. No pixel of any photo is in the texture or the model, and the photos are not in this
repository.
