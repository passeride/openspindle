# Laser

Spinnvill runs the Makera Z1 Laser Module (5 W, 450 nm) in three kinds of operation: a PCB mask layer burnt off the pads, a PCB silkscreen marked into the cured mask, and a power and speed test grid. Each runs in the machine's laser mode with the laser module as the program's tool. The moves follow the source of Makera's Z1 firmware and the simulator; the mask has been burnt on one real Z1 Pro (below), and what remains unverified is listed at the end.

## Safety

A 450 nm laser at 5 W blinds in an instant, by direct or reflected light, and burns skin. Copper reflects it. Wear goggles rated for 450 nm (OD 4 or better) whenever the laser can fire, keep the Z1's enclosure closed, and keep everyone else out of the room or behind the enclosure. Burning solder mask and laminate gives off fumes: run extraction. Never leave a laser job unattended. Stop is not an emergency stop.

## The module

The module mounts in the spindle's collet like a tool and never turns. Its cable plugs into the 3-pin socket at the top right of the spindle housing, and its air tube onto the air assist. The tool library's **Makera Z1 Laser Module** (`public/tool-libraries/makera-laser.json`) is a tool of type **Laser**, with its power (W) and wavelength (nm). Its **Spot size** is its diameter: Makera does not publish one, so enter yours (measure a single burnt line at focus) before generating PCB laser operations, which take their spot size from it.

The laser is always the program's tool, never a numbered tool: a laser operation binds the plate's implicit tool, and the Add operation and PCB editors assign it there. A numbered entry holding a laser is an error (`tool-laser-numbered`, [design rules](design-rules.md)), since a tool change there would take it as a cutter.

The Device page's **Tool** list offers the module, when the machine's kit has a laser and the library holds a laser tool, under the number the kit takes it as (`T8888` on the Z1) with its name: the selected plate's laser, else the library's first. **Set** records it as the tool in the spindle; **Change** runs the machine's tool change to it (`M6 T8888`), which measures it but, unlike `M321`, does not enter laser mode or apply its offset.

## Laser mode

The machine's kit says how it takes the laser (`MachineLaser`, `src/domain/fixtures/makera-z1/laser.ts`). On the Z1:

- `M321` enters laser mode. The firmware changes to the module as tool `T8888` (`M6 T8888`): it stops and waits for you to fit the module, then measures it on the tool setter, as for any manual tool change. It then applies the module's laser offset, which by default puts the focus 7 mm below its tip at work Z0 (`laser_module_offset_z`, -7.0 in the default configuration).
  The Job tab knows this change: a laser operation's step names the change to the module (`T8888 · ` and the laser's name), and while the machine waits for `T8888` it asks you to install the plate's laser, with no warning about a tool missing from the tool table, though the laser has no number there. The kit's laser tool number says which request it is, not a number written into the program.
- In laser mode `M3` arms the laser and `M5` switches it off. `S` on a `G1` is the share of full power, 0 to 1, and stays set for the moves after it. The laser fires only on `G1`, `G2` and `G3`; a rapid (`G0`) never fires it.
- `M322` leaves laser mode with the laser off and clears the offset.
- A Stop or a halt leaves laser mode and switches the laser off.

Every laser operation's program is its machine-neutral moves wrapped in these: `M5`, `M321`, then the moves, then `M5`, `M322`. The moves start with `G21 G90 G17`, go to the travel height, travel to the first burn and come down to the focus height, then `M3 S0`; each burn is a `G1` with its `S` and `F`, each travel between burns a `G0`; they end with `M5` and a lift to the travel height. Run and the design rules read laser mode as the Z1 does: `M321` and `M322` are accepted only alone in their blocks, in laser operations, with the spindle stopped, and their subcodes (`M321.2`, `M322.2`, which skip the change and the offset) are refused. A machine without a laser refuses laser operations (`laser-unsupported`), and a laser operation whose tool is not a laser does not resolve (`laser-tool`, with a fix to assign one).

The firmware scales power with the move's speed against its programmed feed (so a feed override or slow corners burn less) and by its laser power scale (`M325`). Laser operations remove no material in the removal preview and do not count where the plate is machined.

## PCB solder mask and silkscreen

The workflow: mill and drill the board on a dowel-pinned blank ([PCB](pcb.md)), coat it with UV solder mask and cure it fully (no film), put it back on the pins, then burn the mask off the pads and mark the silkscreen at low power. Green mask absorbs 450 nm; the copper under it reflects it.

- **Front mask (laser)** and **Back mask (laser)** burn the mask off what a mask Gerber opens. A mask file imports as the milled **Front mask** or **Back mask**; choose the laser one in its **Operation** field.
- **Front silkscreen (laser)** and **Back silkscreen (laser)** mark what a silkscreen Gerber draws. KiCad's `F_Silkscreen.gbr` / `B_Silkscreen.gbr` (or `F.Silkscreen`, `F_SilkS`), `.gto` / `.gbo`, and Gerber X2 legend metadata identify them. A silkscreen file dropped with other layers is ignored; import it on its own once the board is masked.

pcb2gcode, given the layer inverted with a hairline tool, outlines the inside of each shape; Spinnvill shrinks each shape by half the spot (and for the mask by the **Pad inset**, so the mask keeps covering the copper's edge), then burns the shapes as the layer's **Fill** says (`electron/main/pcb/laser-paths.mjs`, `src/domain/laser/laser-body.mjs`):

- **Raster** (the mask's default) scans the whole layer: lines **Line spacing** apart across the bounding box of all its shapes, back and forth, each firing (`G1` with `S`) only over the stretches of the line inside a shape and travelling (`G0`, laser off) across the gaps between them. Each line's travel starts 1 mm before its first stretch and runs on 1 mm past its last, along the line, so the machine is already at the burning speed where a burn starts and still at it where one ends; that travel never fires. There is no trace round the edges. Neighbouring shapes, such as a header's pads, each take one line at a time while the laser works across the board, so none of them is burnt from edge to edge while the one beside it is still hot. The outermost lines are at most half a spacing inside a shape's edge, so an opening can come out up to that much smaller on one side; a shape no scan line crosses gets lines of its own after the raster.
- **Each shape** (the silkscreen's default) burns the shapes one after another, nearest first: round each shape's edge, then filled with lines **Line spacing** apart, back and forth. A shape gets all its passes before the next one starts.

Either way, passes alternate the line direction: along X on the first pass, along Y on the second, and so on, so repeated passes cross. A shape too narrow to shrink is burnt along its middle. Back layers mirror about the same flip axis as Back copper. A laser layer converts on its own, never with other layers.

| Setting      | Mask default | Silkscreen default | What it does                                                         |
| ------------ | ------------ | ------------------ | -------------------------------------------------------------------- |
| Fill         | Raster       | Each shape         | The whole layer scanned together, or each shape traced and filled    |
| Spot size    | 0.1 mm       | 0.1 mm             | The burnt line's width; from the tool's diameter                     |
| Power        | 50%          | 15%                | Share of full power; yours, from the test grid, never from a preset  |
| Speed        | 600 mm/min   | 1500 mm/min        | Burning speed; a preset's feed rate supplies it                      |
| Pad inset    | 0.05 mm      | —                  | How far inside each mask opening the burn stays                      |
| Line spacing | 0.05 mm      | 0.05 mm            | Between fill or scan lines                                           |
| Passes       | 2            | 1                  | Times over each shape (each shape) or over the layer (raster)        |
| Focus height | 0 mm         | 0 mm               | The work Z it burns at; 0 puts the focus on the work surface         |

Set the work Z origin on the board's surface. A focus height above it is deliberate: the design rules' check that an operation cuts only above the stock reports a laser operation only when it burns more than 20 mm over the stock top, the top of the Focus height range. The defaults are starting points only, set low for isolated pads: calibrate on pads first (below).

### Copper pour against isolated pads

Copper conducts heat away from where the laser burns, and how much depends on how much copper surrounds it. On a Z1 Pro with cured green UV mask over 1 oz copper, a test grid of 5 mm squares on a full copper pour cleared the mask to clean copper at 100% power, 760 mm/min, one pass, 0.1 mm spacing; 100% at 200 mm/min lifted the copper, 46% at 200 mm/min left clean pink copper, and 10% at 760 mm/min whitened the mask (a silkscreen mark). The same 100% / 760 mm/min on a real single-sided board, with each shape traced and filled in turn, burnt the copper off the annular rings of most of its 1.7–1.9 mm header pads: the pads were islands left by isolation milling, with little copper to take the heat away, and the burn went round each pad's edge at full power, filled it, then moved straight on to the pad beside it.

So a grid on a pour overstates what pads tolerate. Raster spreads the heat across the board, and the lower power and second pass of the mask's defaults leave room; still calibrate on copper like the board's own:

1. Isolate a few rows of pads on scrap of the same copper and mask (or use pads on the board itself that you can spare), cure the mask, and set the work Z origin on its surface.
2. Burn a test grid with **Pattern** Pads, **Fill** Raster, pads of your board's size and pitch, over the cleared pads' area, from about 20% to 60% power at 400–1,000 mm/min, with the passes and spacing you mean to use.
3. Pick the fastest cell whose pads are bare and bright with their rings intact; take its power and speed down a step for margin, and use the same fill, spacing and passes for the mask layer.
4. Burn the silkscreen grid on cured mask over a pour or bare laminate: a mark does not reach the copper, so the pour does not matter there.

## Test grid

**Laser test grid** (Add operation) burns a grid of cells at every pairing of a range of powers and a range of speeds. Rows go from the front at power rising backward, columns from the left at speed rising rightward; the program's first lines say which is which and what the cells are. Its settings are its front-left corner (work X and Y); its **Pattern**, **Squares** or **Pads**; its **Fill**, **Each shape** or **Raster**, as for the PCB laser layers; the square size, or the pad diameter, pitch and count; the gap between cells; the lowest and highest power and the number of rows, the lowest and highest speed and the number of columns; the line spacing, passes, focus height and travel clearance.

With **Squares**, each cell is a square. With **Pads**, each cell is a row of round pads (by default four of 1.8 mm at a 2.54 mm pitch, like a header), so the calibration burns what a mask layer does; rastered, each scan line crosses every pad in the row. A pad's diameter is the area the spot's centre fills, as a mask opening is after its shrink: for a pad of diameter D, enter D less twice the pad inset and less the spot size to match a mask burn. Burn pads on isolated copper islands (pads isolation-milled on scrap first, or the board's own pads), never on a copper pour, which sinks the heat and makes a power look safe that burns isolated pads.

It starts as 5 by 5 squares of 5 mm, rastered, at 10–100% and 300–3,000 mm/min. Pick the fastest cell that clears the mask to bare, bright copper without darkening it or lifting it, and the faintest that marks the silkscreen legibly.

## Not yet verified on a real Z1

- That the Z1 measures the module on the tool setter after `M321`, as its firmware source says, and where the focus lands with the default -7 mm offset.
- Spot size. The powers and speeds above come from one board and mask; the raster fill and the mask's defaults have not yet been burnt on isolated pads.
- Air assist: the firmware turns on its power fan in laser mode; how the module's air is switched is unknown.
- If the machine dropped a played `G0` line, the next `G1` would burn a line to where that travel should have gone.
