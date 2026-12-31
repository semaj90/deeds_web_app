# PureMetal tech demo: comic ink

A small town square with a fountain, a cart, a cat and a clock tower, drawn as a comic while it moves: black ink round every shape, flat
colors, dots in the half shade, hatching in the dark. The Nintendo 64's RSP finds the lines in the depth of the finished picture
and prints the dots, at the picture's full size.

Edges from depth are the idea of Takafumi Saito and Tokiichiro Takahashi, "Comprehensible Rendering of 3-D Shapes", 1990; cartoon
rendering of 3D scenes that of Philippe Decaudin, "Cartoon-Looking Rendering of 3D-Scenes", 1996. This program is an independent
implementation in PureMetal, written by Claude, Anthropic's AI model. The font is Lato.

## Earlier work

Cel shading and outlines on the N64 came before: James Lambert, 2022; Tiny3D by HailToDodongo, 2024; F3DEX3 by Sauraen.

## What it shows

It runs in 4 MB. It shows 20 pictures a second.

A title card of two pages opens it, six seconds a page; any button turns the page. Then a tour of ten shots takes 51 seconds, and the
next begins without a break. Two of the shots are pages of three panels, each a view of the same living town from a camera of its own.

| Control | |
|---|---|
| Stick or cross | walk and turn |
| C up, C down | look up and down |
| C left, C right | step aside |
| L, R | a thinner, a thicker line (three weights) |
| A or Z | the next view |
| Start | the tour from its start |

After ten seconds without a hand on it the tour begins again. The views, which the tour also goes through:

| View | |
|---|---|
| The comic | ink, flat colors, dots and hatching |
| The plain picture | the same drawing in eight even steps of light, without ink or print |
| The outlines alone | the ink on paper |
| Comic, plain | the left half as a comic, the right half plain |

The lines on the screen: the view, pictures a second as measured, the pictures that came late; the times of the RSP's ink and of the
triangles, the CPU's, and the whole picture's. They are those of a picture before, so just after a cut they still tell of the last shot.

## How it works

1. **The light picture.** The RDP draws the town once, with a Z buffer. Red is not a color here but the number of a surface's ink, green the
   light on it.
2. **The ink and the print** (`ci_ink.n64rsp`), on the RSP, eight pixels at a time. From the Z buffer comes a number that changes evenly
   across a flat face. Where it jumps, one thing stands before another; where its slope bends by more than 50 degrees, two faces
   meet: both are ink. For every other pixel the light goes into three steps, flat, dots and hatching, and the pattern is fixed to
   the screen like print on paper. The result is one byte a pixel, a place in a palette.
3. **The colors.** The RDP turns the bytes into the picture through a palette, one each for day, dusk and night, and draws the
   gutters, captions and figures.

**A page redraws one panel a picture.** The bytes of the other two are still there, so the whole page is always painted. The large panel
moves ten times a second, each small one five times.

**What is drawn.** Things outside the view are not sent, a house far off has its windows as flat pieces, and the town has no face that no
eye can see. The tour is always drawn with all its detail. By hand a load controller may leave out the fine marks of far houses.

## Building

    .\build.ps1 [-Out <folder>] [-Forge <PureMetalForge.exe>] [-FontTool <pmfont.py>]

It needs Python with Pillow and numpy, and PureMetal Forge with its `tools` folder. The cartridge is `ComicInk.z64` in the output
folder; the built one is in [`../cartridges`](../cartridges). The town, its inks and the fonts are made on the way; nothing is
downloaded, and nothing of another demo is used. The build lays out every text and stops if one does not fit.

## Files

| File | |
|---|---|
| `comic_ink.n64` | the program: the town's life, cameras, tour, controller, text, the memory map, the result words |
| `ci_ink.n64rsp` | the ink and the print, and the plain picture, on the RSP |
| `ci_prog.n64rsp` | the RSP program: the 3D pipeline of LibPureMetal64 and the ink |
| `ci_ids.pmi` | the numbers both processors use |
| `ci_assets.py` | the town's meshes, the palettes, the print, the clock's word; the check of texts and sizes |
| `Lato-Regular.ttf`, `OFL.txt` | the font Lato and its license, the SIL Open Font License |
| `build.ps1` | the build |

## Times

These are the emulator's: one round of the tour, 1,020 pictures. In a page's picture one of its three panels is redrawn.

| Milliseconds | single pictures (780): average | most | pages (240): average | most |
|---|---|---|---|---|
| The whole picture (three fields are 50.05) | 37.1 | 43.0 | 26.1 | 33.9 |
| The triangles, on the RSP | 22.4 | 27.9 | 17.4 | 24.1 |
| The light picture, until the RDP has drawn it | 23.4 | 28.0 | 17.7 | 24.2 |
| The ink, or the plain picture | 10.7 | 11.9 | 4.3 | 5.6 |
| The colors and what lies over them, on the RDP | 2.5 | 2.7 | 3.5 | 3.6 |
| The CPU's own work, most of it beside the others' | 9.0 | 9.9 | 9.0 | 13.0 |

No picture was late, and none was drawn with less than all its detail. The town has 9,404 triangles. The triangles of a picture fill at most
213,872 of a buffer's 260,096 bytes; a view that shows much of the square has two such buffers, 403,656 bytes together at most. The time of the
triangles moves by up to two milliseconds from one build of the program to the next, for a reason not found.

On a console the tour holds 20 pictures a second with none late. The whole picture takes 36 to 42 ms there for a single picture and
20 to 24 ms for a page, and the ink 12 ms.

## What is not done

The lines come from depth alone: two surfaces that meet without a step or a sharp bend get no ink between them. Many small shapes close together
run into black, most of all with the thick line. A line is made of whole pixels and has no soft edge. Nearer than two units no line is
found; the tour's cameras keep away, a hand on the controller may not. The dots stay where they are on the screen while things move under
them, as print would.

**The controller** has been tried little: one press of four buttons together, in the emulator. A changed the view, L made the line
thinner, the cross walked and C right stepped aside; ten seconds after the hand was off the tour began again. Not tried: the stick, R,
Z, Start, the other directions of the cross and of C, and a button that turns the title card's page.
