import * as THREE from "three"
import { SURFACE_FINISHES } from "@/domain/materials/surface-material"
import type { ScrewHead } from "@/domain/plate/stock-holders"

/** A low profile hex screw's head, stainless steel, flat with a chamfered edge and its hex socket, where it stands. */
export function screwHeadModel(head: ScrewHead): THREE.Group {
  const group = new THREE.Group()
  group.name = "Screw"
  // The viewer's metal finish, as its fixtures are drawn, in stainless steel's bright grey.
  const { metalness, roughness } = SURFACE_FINISHES.metal
  const steel = new THREE.MeshStandardMaterial({
    metalness,
    roughness: Math.min(roughness, 0.3),
    color: "#eef1f4",
  })
  const socket = new THREE.MeshStandardMaterial({ color: "#6b7078" })
  const radius = head.diameter / 2
  // Flat and low, its top edge chamfered: a profile turned about its axis.
  const chamfer = Math.min(0.4, head.height / 3)
  const half = head.height / 2
  const profile = [
    new THREE.Vector2(0, -half),
    new THREE.Vector2(radius, -half),
    new THREE.Vector2(radius, half - chamfer),
    new THREE.Vector2(radius - chamfer, half),
    new THREE.Vector2(0, half),
  ]
  const body = new THREE.Mesh(new THREE.LatheGeometry(profile, 32), steel)
  // Cylinders stand along Y; the bed is Z up.
  body.rotation.x = Math.PI / 2
  body.position.set(
    head.centre[0],
    head.centre[1],
    head.bottom + head.height / 2
  )
  const hex = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.3, radius * 0.3, 0.1, 6),
    socket
  )
  hex.rotation.x = Math.PI / 2
  hex.position.set(
    head.centre[0],
    head.centre[1],
    head.bottom + head.height + 0.01
  )
  group.add(body, hex)
  return group
}
