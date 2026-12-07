import { useId } from "react"
import { useForm } from "@tanstack/react-form"
import { z } from "zod"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { ScrollArea } from "@/components/ui/scroll-area"
import { OptionSelect } from "@/components/option-select"
import { MeasurementInput } from "@/components/workspace/measurement-input"
import { TextSchema } from "@/domain/primitives"
import {
  AirAssistSchema,
  LASER_FILLS,
  LASER_PURPOSES,
  LaserMaterialFillSchema,
  LaserMaterialSchema,
  LaserPurposeSchema,
  libraryLasers,
  sourceLabel,
} from "@/domain/laser/laser-material"
import type { LaserMaterial } from "@/domain/laser/laser-material"
import type { Tool } from "@/domain/tools/tool"

/** A number field's text: a number from `min` to `max`, or blank where `optional`. */
const numberText = (min: number, max: number, optional = false) =>
  z.string().refine((text) => {
    if (!text.trim()) return optional
    const value = Number(text)
    return Number.isFinite(value) && value >= min && value <= max
  }, `Enter a number from ${min} to ${max}.`)

const DraftSchema = z.object({
  name: TextSchema,
  purpose: LaserPurposeSchema,
  /** A library laser's id, or "" for any laser. */
  laserId: z.string(),
  power: numberText(0.1, 100),
  speed: numberText(1, 20000),
  passes: numberText(1, 20).refine(
    (text) => Number.isInteger(Number(text)),
    "Enter a whole number of passes."
  ),
  spacing: numberText(0.01, 1, true),
  /** A fill, or "" where the source gives none. */
  fill: z.union([LaserMaterialFillSchema, z.literal("")]),
  airAssist: AirAssistSchema,
  focusOffset: numberText(-20, 20),
  notes: z.string().max(2000),
  verified: z.boolean(),
})
type Draft = z.infer<typeof DraftSchema>

const draftOf = (material: LaserMaterial): Draft => ({
  name: material.name,
  purpose: material.purpose,
  laserId: material.laserId ?? "",
  power: String(material.power),
  speed: String(material.speed),
  passes: String(material.passes),
  spacing: material.spacing === null ? "" : String(material.spacing),
  fill: material.fill ?? "",
  airAssist: material.airAssist,
  focusOffset: String(material.focusOffset),
  notes: material.notes,
  verified: material.verified,
})

function materialOf(material: LaserMaterial, draft: Draft): LaserMaterial {
  return LaserMaterialSchema.parse({
    ...material,
    name: draft.name.trim(),
    purpose: draft.purpose,
    laserId: draft.laserId || null,
    power: Number(draft.power),
    speed: Number(draft.speed),
    passes: Number(draft.passes),
    spacing: draft.spacing.trim() ? Number(draft.spacing) : null,
    fill: draft.fill || null,
    airAssist: draft.airAssist,
    focusOffset: Number(draft.focusOffset),
    notes: draft.notes,
    verified: draft.verified,
  })
}

const AIR_ASSIST = [
  { value: "unknown", label: "Unknown" },
  { value: "on", label: "On" },
  { value: "off", label: "Off" },
] as const

const FILLS = [{ value: "", label: "Not given" }, ...LASER_FILLS] as const

/** The first error of a field's, in the form FieldError shows. */
function errorsOf(errors: readonly unknown[]) {
  return errors.map((error) => {
    if (typeof error === "string") return { message: error }
    if (typeof error === "object" && error !== null && "message" in error)
      return { message: String(error.message) }
    return undefined
  })
}

/** The numbers of a material: where each is in the draft, its label and unit. */
const NUMBERS = [
  { key: "power", label: "Power", unit: "%" },
  { key: "speed", label: "Speed", unit: "mm/min" },
  { key: "passes", label: "Passes", unit: undefined },
  { key: "spacing", label: "Line spacing", unit: "mm" },
  { key: "focusOffset", label: "Focus offset", unit: "mm" },
] as const

/**
 * Edits a laser material: what it is, the laser it is for, its settings, notes and whether it is
 * verified. Its source stays as it is. `onSave` takes the material as saved.
 */
export function LaserMaterialDialog({
  title,
  material,
  tools,
  onSave,
  onCancel,
}: {
  title: string
  material: LaserMaterial
  tools: readonly Tool[]
  onSave: (material: LaserMaterial) => void
  onCancel: () => void
}) {
  const id = useId()
  const lasers = libraryLasers(tools)
  // A material for a laser no longer in the library keeps it until another is chosen.
  const missing =
    material.laserId !== null &&
    !lasers.some((laser) => laser.id === material.laserId)
  const laserOptions = [
    { value: "", label: "Any laser" },
    ...lasers.map((laser) => ({ value: laser.id, label: laser.name })),
    ...(missing && material.laserId
      ? [{ value: material.laserId, label: "Laser not in the library" }]
      : []),
  ]
  const form = useForm({
    defaultValues: draftOf(material),
    validators: { onSubmit: DraftSchema },
    onSubmit: ({ value }) => onSave(materialOf(material, value)),
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel()
      }}
    >
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-xl">
        <DialogHeader className="shrink-0">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{sourceLabel(material.source)}</DialogDescription>
        </DialogHeader>
        <ScrollArea
          className="min-h-0 min-w-0 flex-1"
          viewportClassName="max-h-[calc(85vh-9rem)] overflow-x-hidden"
        >
          <form
            id={`${id}-form`}
            className="p-px pr-3"
            onSubmit={(event) => {
              event.preventDefault()
              void form.handleSubmit()
            }}
          >
            <FieldGroup className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <form.Field name="name">
                {(field) => (
                  <Field
                    className="col-span-full"
                    data-invalid={!field.state.meta.isValid}
                  >
                    <FieldLabel htmlFor={`${id}-name`}>Material</FieldLabel>
                    <Input
                      id={`${id}-name`}
                      maxLength={200}
                      placeholder="e.g. Green UV solder mask on 1 oz copper"
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(event) =>
                        field.handleChange(event.target.value)
                      }
                    />
                    <FieldError errors={errorsOf(field.state.meta.errors)} />
                  </Field>
                )}
              </form.Field>
              <form.Field name="purpose">
                {(field) => (
                  <Field>
                    <FieldLabel htmlFor={`${id}-purpose`}>Purpose</FieldLabel>
                    <OptionSelect
                      id={`${id}-purpose`}
                      className="w-full"
                      options={LASER_PURPOSES}
                      value={field.state.value}
                      onValueChange={field.handleChange}
                    />
                  </Field>
                )}
              </form.Field>
              <form.Field name="laserId">
                {(field) => (
                  <Field>
                    <FieldLabel htmlFor={`${id}-laser`}>Laser</FieldLabel>
                    <OptionSelect
                      id={`${id}-laser`}
                      className="w-full"
                      options={laserOptions}
                      value={field.state.value}
                      onValueChange={field.handleChange}
                    />
                  </Field>
                )}
              </form.Field>
              {NUMBERS.map((number) => (
                <form.Field key={number.key} name={number.key}>
                  {(field) => (
                    <Field data-invalid={!field.state.meta.isValid}>
                      <FieldLabel htmlFor={`${id}-${number.key}`}>
                        {number.label}
                      </FieldLabel>
                      <MeasurementInput
                        id={`${id}-${number.key}`}
                        type="number"
                        unit={number.unit}
                        value={field.state.value}
                        onBlur={field.handleBlur}
                        onChange={(event) =>
                          field.handleChange(event.target.value)
                        }
                      />
                      <FieldError errors={errorsOf(field.state.meta.errors)} />
                    </Field>
                  )}
                </form.Field>
              ))}
              <form.Field name="fill">
                {(field) => (
                  <Field>
                    <FieldLabel htmlFor={`${id}-fill`}>Fill</FieldLabel>
                    <OptionSelect
                      id={`${id}-fill`}
                      className="w-full"
                      options={FILLS}
                      value={field.state.value}
                      onValueChange={field.handleChange}
                    />
                  </Field>
                )}
              </form.Field>
              <form.Field name="airAssist">
                {(field) => (
                  <Field>
                    <FieldLabel htmlFor={`${id}-air`}>Air assist</FieldLabel>
                    <OptionSelect
                      id={`${id}-air`}
                      className="w-full"
                      options={AIR_ASSIST}
                      value={field.state.value}
                      onValueChange={field.handleChange}
                    />
                  </Field>
                )}
              </form.Field>
              <form.Field name="notes">
                {(field) => (
                  <Field
                    className="col-span-full"
                    data-invalid={!field.state.meta.isValid}
                  >
                    <FieldLabel htmlFor={`${id}-notes`}>Notes</FieldLabel>
                    <Textarea
                      id={`${id}-notes`}
                      maxLength={2000}
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(event) =>
                        field.handleChange(event.target.value)
                      }
                    />
                    <FieldError errors={errorsOf(field.state.meta.errors)} />
                  </Field>
                )}
              </form.Field>
              <form.Field name="verified">
                {(field) => (
                  <Field orientation="horizontal" className="col-span-full">
                    <Checkbox
                      id={`${id}-verified`}
                      checked={field.state.value}
                      onCheckedChange={(checked) =>
                        field.handleChange(checked === true)
                      }
                    />
                    <FieldLabel htmlFor={`${id}-verified`}>
                      Verified on this machine
                    </FieldLabel>
                  </Field>
                )}
              </form.Field>
            </FieldGroup>
          </form>
        </ScrollArea>
        <DialogFooter className="shrink-0">
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" form={`${id}-form`}>
            Save material
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
