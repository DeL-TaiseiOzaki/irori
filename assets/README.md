# irori icon

The mark is the owner's artwork of 2026-12-26 (2000 × 2000, transparent): folded paper around a flame, without the dark tile of the earlier icon. Every file below holds that artwork; only its size, margin and ground differ. No artwork was regenerated.

| File | Ground | Used by |
| --- | --- | --- |
| `irori-icon.png` (1641 × 1641) | transparent | the window, the READMEs and the VM viewer; the artwork's own pixels, cropped to the mark |
| `irori-icon-256.png` | transparent | the renderer, the website and the favicons |
| `irori-icon.ico` (16–256 px) | transparent | the Windows application and its Squirrel setup |
| `irori-icon-mac.png`, `irori-icon.icns` (1024 × 1024) | graphite tile | the macOS Dock and application, on Apple's 824-in-1024 grid |
| `../website/remote/app-icon.png` (512 × 512) | graphite, full square | the remote control page on a phone's home screen, which rounds the corners itself |

The rail's line drawing of the mark is the owner's too (2026-12-26), traced to a path in `../src/app/IroriLineMark.tsx`.

# irori mode icon

`irori-mode-icon.png` (2048 × 2048, RGBA) is the rail mark for irori mode, made from the user's `irori-agent-mode.png` (1254 × 1254). The artwork was upscaled with Real-ESRGAN (`RealESRGAN_x4plus`), and its ragged background-removal edge was replaced: the tile takes the earlier `irori-icon.png`'s silhouette and transparent surround, with the same top-lit falloff carried onto the white tile. `irori-mode-icon-256.png` is the size the renderer bundles.

# Routines icon

`irori-routines-icon.png` (1254 × 1254, RGBA) is the dedicated routines rail
mark, generated with GPT Image using the Home and irori mode icons as style
references: folded charcoal cycle arrows around an orange flame on an ivory
tile. `irori-routines-icon-256.png` is its resampled renderer asset, displayed
at 40 CSS pixels with a smooth rounded-square clip. The original artwork,
references and prompts are recorded in [the generation notes](irori-routines-icon-prompt.md).
