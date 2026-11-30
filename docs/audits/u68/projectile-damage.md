# Why projectile damage can be lower than the ammo table

**U68 devbranch 1.68.12.0, Steam build 26978095.** The English wiki's [`damage_no_bug` documentation](https://foxhole.wiki.gg/wiki/Special:PermanentLink/129136) distinguishes configured damage from impact damage for physically simulated projectiles. All 16 pinned items with that field agree with this build's configured payload `Damage`; the wiki's [health table](https://foxhole.wiki.gg/wiki/Special:PermanentLink/132413) instead uses the smaller numbers. These wiki observations are cross-checks, not generator inputs or fresh U68 playtests.

**Public follow-up (1.68.13.0, build 26986104):** the installed executable (`a7f1ec8b2c0efb533a9b5e8390538a6057eee6306164a2a4e624e2a3a16a52a7`) matches the devbranch instruction windows after relocation for the default bump constructor (`0x140de9110`), contact path (`0x140dee620`), radial wrapper (`0x1409e3650`), nearest-hit/falloff, mitigation (`0x14091a110`, including jump-table targets), and integer structure and vehicle HP removal. Re-resolving the shipped Blueprint delivery paths produced the same twelve profiles, so the public catalog retains the ten automatic and two optional estimates. These are native and asset comparisons, not in-game measurements.

## Mechanism and scope

1. The caller obtains the fired projectile's payload and outer blast radius. On the traced `AWarProjectile` contact path, the game moves the explosion origin away from the impact point **along the impact normal**. The native `ExplosionImpactBumpDistance` is **8 cm** in this build; the generator follows inherited blueprint overrides. A downward impact probe (Mammon/White Ash) chooses a trace direction; it does not remove the bump.
2. The radial event uses the distance `d` from the **shifted origin** to the nearest component hit location. On this path the wrapper supplies a zero inner radius, zero minimum damage and linear falloff—even if the raw ammo table's `DamageInnerRadius` and `DamageFalloff` say otherwise. With configured base `B` and outer radius `R`, incoming damage is `B × max(0, 1 − d/R)`. The projectile’s weapon-to-target flight distance is not `d`.
3. For perpendicular contact on a flat target, `d ≈ bump`. A collision against a different component, an airburst, a timed explosion, or an attached explosive need not have this distance. For example, the sticky projectile timer reuses the recorded impact normal but takes its current attached position. Its 450 → 407 wiki pair does **not** establish a native 19 cm constant.
4. Normal HP mitigation subtracts the resisted portion from the **unrounded incoming damage** (single-precision arithmetic). For incoming damage ≥1 and resistance <100%, surviving damage is at least 1. The normal structure/vehicle HP update then removes whole HP **per hit**; remaining hits are rounded **up**. Do not first round the impact estimate to the integer printed by a wiki or infobox. This calculation assumes standard velocity, a penetrating hit and no other target modifiers. It does not simulate leaks, fire, repairing, subsystem rolls or a vehicle's real probability of destruction.

## Cross-checks

| Payload | Configured HP | Flat 8 cm contact, HP before resistance | Pinned wiki impact HP |
|---|---:|---:|---:|
| [Mammon](https://foxhole.wiki.gg/wiki/Special:PermanentLink/127045) | 240 | 229.029 | 229 |
| [RPG](https://foxhole.wiki.gg/wiki/Special:PermanentLink/133045) | 550 | 524.857 | 524 |
| [AP/RPG](https://foxhole.wiki.gg/wiki/Special:PermanentLink/133542) | 550 | 528 | 528 |
| [White Ash](https://foxhole.wiki.gg/wiki/Special:PermanentLink/136520) | 300 | 280.8 | 280 |
| [250 mm Purity](https://foxhole.wiki.gg/wiki/Special:PermanentLink/134665) | 800 | 787.2 | 787 |
| [Ignifist](https://foxhole.wiki.gg/wiki/Special:PermanentLink/137900) | 375 | 360 | 359 |
| [Sticky Bomb](https://foxhole.wiki.gg/wiki/Special:PermanentLink/133546) | 450 | **Not inferred** | 407 |

The remaining 1 HP difference for Ignifist is not rounded away to force agreement. On a 350 HP pipeline with 25% explosive resistance, the nominal Mammon calculation gives 180 HP/hit and **2 hits**. The contact model gives `floor(229.029 × 0.75) = 171` HP/hit and **3 hits**. This is a model comparison, not an in-game test.

## Implementation and evidence

The [generated payload index](../../../parser/data/damage-payloads.json) records the representative projectile package, native class, source of the bump and assumptions. Ten payloads have automatic flat-contact estimates; two air-bomb payloads have optional contact scenarios. Unverified delivery routes keep their nominal damage. In the app, **≈** marks default contact estimates. “Model a projectile impact” lets you compare a particular origin-to-hit distance, including 0 cm (blast center). No per-weapon wiki correction factors are used. Recheck the executable path before enabling automatic corrections for a different build.

Native evidence from `War-Win64-Shipping.exe`, SHA-256 `e4e69eea4bceebbf6f6bf29c8c46f3974e6651ca1138e474b6fa99900d17a27f` (PE image base `0x140000000`):

| Step | Build-specific witness (virtual addresses) |
|---|---|
| Reflection / default | `0x14381c5a0`: `ExplosionImpactBumpDistance` at `+0x27c`; constructor `0x140de8747` sets `8.0f`. |
| Shift origin, choose radial mode | `0x140ded907`–`0x140ded94d`: impact point + normal × bump; `0x140dedc6c` / `0x140dedc97`: false flag to radial wrapper. `0x140dfdd0b`: downward probe. |
| Distance and falloff | `0x1409e36b0`: zero minimum/inner; false branch exponent 1. `0x142300300`: nearest component-hit location to origin; `0x14255a120`: radial scale. The trace extension is not the projectile bump. |
| Sticky exception | `0x140a93760` saves hit data; `0x140a824b0` uses the actor’s current position on timeout. |
| Mitigation and HP | `0x14091a170` / `0x14091a233`–`0x14091a250`: resistance and conditional minimum. `0x140cd2d80`–`0x140cd2dba` (structures), `0x140d9cde0`–`0x140d9ce37` (vehicles): integer HP loss. |

Disassembly excerpts and revision snapshots for this investigation are in `tmp/damage-mechanics/`, `tmp/damage-target/`, `tmp/damage-attacker/` and `tmp/damage-bug/`.
