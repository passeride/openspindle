# Laser

Spinnvill runs the Makera Z1 Laser Module (5 W, 450 nm) in three kinds of operation: a PCB mask layer burnt off the pads, a PCB silkscreen marked into the cured mask, and a power and speed test grid. Each runs in the machine's laser mode with the laser module as the program's tool. Nothing here has been run on a real Z1 yet: the moves follow the source of Makera's Z1 firmware and the simulator.

## Safety

A 450 nm laser at 5 W blinds in an instant, by direct or reflected light, and burns skin. Copper reflects it. Wear goggles rated for 450 nm (OD 4 or better) whenever the laser can fire, keep the Z1's enclosure closed, and keep everyone else out of the room or behind the enclosure. Burning solder mask and laminate gives off fumes: run extraction. Never leave a laser job unattended. Stop is not an emergency stop.

## The module

The module mounts in the spindle's collet like a tool and never turns. Its cable plugs into the 3-pin socket at the top right of the spindle housing, and its air tube onto the air assist. The tool library's **Makera Z1 Laser Module** (`public/tool-libraries/makera-laser.json`) is a tool of type **Laser**, with its power (W) and wavelength (nm). Its **Spot size** is its diameter: Makera does not publish one, so enter yours (measure a single burnt line at focus) before generating PCB laser operations, which take their spot size from it.

The laser is always the program's tool, never a numbered tool: a laser operation binds the plate's implicit tool, and the Add operation and PCB editors assign it there. A numbered entry holding a laser is an error (`tool-laser-numbered`, [design rules](design-rules.md)), since a tool change there would take it as a cutter.

## Laser mode

The machine's kit says how it takes the laser (`MachineLaser`, `src/domain/fixtures/makera-z1/laser.ts`). On the Z1:

- `M321` enters laser mode. The firmware changes to the module as tool `T8888` (`M6 T8888`): it stops and waits for you to fit the module, then measures it on the tool setter, as for any manual tool change. It then applies the module's laser offset, which by default puts the focus 7 mm below its tip at work Z0 (`laser_module_offset_z`, -7.0 in the default configuration).
- In laser mode `M3` arms the laser and `M5` switches it off. `S` on a `G1` is the share of full power, 0 to 1, and stays set for the moves after it. The laser fires only on `G1`, `G2` and `G3`; a rapid (`G0`) never fires it.
- `M322` leaves laser mode with the laser off and clears the offset.
- A Stop or a halt leaves laser mode and switches the laser off.

Every laser operation's program is its machine-neutral moves wrapped in these: `M5`, `M321`, then the moves, then `M5`, `M322`. The moves start with `G21 G90 G17`, go to the travel height, travel to the first burn and come down to the focus height, then `M3 S0`; each burn is a `G1` with its `S` and `F`, each travel between burns a `G0`; they end with `M5` and a lift to the travel height. Run and the design rules read laser mode as the Z1 does: `M321` and `M322` are accepted only alone in their blocks, in laser operations, with the spindle stopped, and their subcodes (`M321.2`, `M322.2`, which skip the change and the offset) are refused. A machine without a laser refuses laser operations (`laser-unsupported`), and a laser operation whose tool is not a laser does not resolve (`laser-tool`, with a fix to assign one).

The firmware scales power with the move's speed against its programmed feed (so a feed override or slow corners burn less) and by its laser power scale (`M325`). Laser operations remove no material in the removal preview and do not count where the plate is machined.

## PCB solder mask and silkscreen

The workflow: mill and drill the board on a dowel-pinned blank ([PCB](pcb.md)), coat it with UV solder mask and cure it fully (no film), put it back on the pins, then burn the mask off the pads and mark the silkscreen at low power. Green mask absorbs 450 nm; the copper under it reflects it.

- **Front mask (laser)** and **Back mask (laser)** burn the mask off what a mask Gerber opens. A mask file imports as the milled **Front mask** or **Back mask**; choose the laser one in its **Operation** field.
- **Front silkscreen (laser)** and **Back silkscreen (laser)** mark what a silkscreen Gerber draws. KiCad's `F_Silkscreen.gbr` / `B_Silkscreen.gbr` (or `F.Silkscreen`, `F_SilkS`), `.gto` / `.gbo`, and Gerber X2 legend metadata identify them. A silkscreen file dropped with other layers is ignored; import it on its own once the board is masked.

pcb2gcode, given the layer inverted with a hairline tool, outlines the inside of each shape; Spinnvill shrinks each shape by half the spot (and for the mask by the **Pad inset**, so the mask keeps covering the copper's edge), traces round it, then fills it with lines **Line spacing** apart, back and forth, along X on the first pass and along Y on the second, alternating (`electron/main/pcb/laser-paths.mjs`, `src/domain/laser/laser-body.mjs`). A shape narrower than that is burnt along its middle. Shapes are burnt nearest first. Back layers mirror about the same flip axis as Back copper. A laser layer converts on its own, never with other layers.

| Setting      | Mask default | Silkscreen default | What it does                                                         |
| ------------ | ------------ | ------------------ | -------------------------------------------------------------------- |
| Spot size    | 0.1 mm       | 0.1 mm             | The burnt line's width; from the tool's diameter                     |
| Power        | 50%          | 15%                | Share of full power; yours, from the test grid, never from a preset  |
| Speed        | 600 mm/min   | 1500 mm/min        | Burning speed; a preset's feed rate supplies it                      |
| Pad inset    | 0.05 mm      | —                  | How far inside each mask opening the burn stays                      |
| Line spacing | 0.05 mm      | 0.05 mm            | Between fill lines                                                   |
| Passes       | 2            | 1                  | Times round and over each shape                                      |
| Focus height | 0 mm         | 0 mm               | The work Z it burns at; 0 puts the focus on the work surface         |

Set the work Z origin on the board's surface. The defaults are starting points only: burn a test grid on an offcut with the same mask first.

## Test grid

**Laser test grid** (Add operation) burns a grid of squares at every pairing of a range of powers and a range of speeds. Rows go from the front at power rising backward, columns from the left at speed rising rightward; the program's first lines say which is which. Its settings are its front-left corner (work X and Y), the square size and gap, the lowest and highest power and the number of rows, the lowest and highest speed and the number of columns, the line spacing, passes, focus height and travel clearance. It starts as 5 by 5 squares of 5 mm, 10–100% and 300–3,000 mm/min. Pick the fastest square that clears the mask to bare, bright copper without darkening it, and the faintest that marks the silkscreen legibly.

## Not yet verified on a real Z1

- That the Z1 measures the module on the tool setter after `M321`, as its firmware source says, and where the focus lands with the default -7 mm offset.
- Spot size, and the powers and speeds that clear and mark cured UV mask.
- Air assist: the firmware turns on its power fan in laser mode; how the module's air is switched is unknown.
- If the machine dropped a played `G0` line, the next `G1` would burn a line to where that travel should have gone.
