import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = 'War/Content/Blueprints/'
const pkg = ref => (typeof ref === 'string' ? ref : ref?.ObjectPath)?.split('.')[0]
const refName = ref => ref?.ObjectName?.split("'")[1]?.split(':').at(-1)
const lower = value => typeof value === 'string' && value.toLowerCase() !== 'none' ? value.toLowerCase() : ''
const props = entry => entry?.Properties ?? {}
const list = value => Array.isArray(value) ? value : []
const entries = (value, key) => Object.keys(value).filter(k => k === key || k.startsWith(`${key}[`)).flatMap(k => [].concat(value[k] ?? []))
const DEFAULT_BUMP_CM = 8 // AWarProjectile native constructor

/** Cooked evidence for a standard contact explosion, not for fuse/airburst damage. */
export function buildImpactProfiles({ blueprintsRoot, resolveRef }) {
  const read = file => {
    try { return JSON.parse(readFileSync(join(blueprintsRoot, file), 'utf8')) }
    catch (err) { if (err.code !== 'ENOENT') throw err; return null }
  }
  const cache = new Map()
  const load = ref => {
    const path = pkg(ref)
    if (!path?.startsWith(ROOT)) return null
    if (!cache.has(path)) cache.set(path, resolveRef?.(ref?.ObjectPath ?? ref) ?? read(`${path.slice(ROOT.length)}.json`))
    return cache.get(path)
  }
  const table = name => {
    const data = load(`${ROOT}Data/BP${name}DynamicData`)
    const rows = data?.find(e => e.Rows)?.Rows ?? load(props(data?.find(e => e.Name?.startsWith('Default__'))).DataTable)?.find(e => e.Rows)?.Rows
    return new Map(Object.entries(rows ?? {}).map(([code, row]) => [lower(code), { code, row }]))
  }
  const ammo = table('Ammo'), vehicles = table('Vehicle'), structures = table('Structure'), mounts = table('Mount')
  const blueprints = new Map()
  function blueprint(ref, visited = new Set()) {
    const path = pkg(ref)
    if (!path || visited.has(path)) return null
    if (blueprints.has(path)) return blueprints.get(path)
    const data = load(ref)
    const cls = data?.find(e => e.Type === 'BlueprintGeneratedClass' && (!refName(ref) || e.Name === refName(ref)))
    if (!cls) return null
    const cdo = data.find(e => e.Name === `Default__${cls.Name}`)
    if (!cdo) return null
    const parentRef = cls.SuperStruct ?? cls.Super
    visited.add(path)
    const parent = blueprint(parentRef, visited)
    const native = pkg(parentRef) === '/Script/War' ? refName(parentRef) : parent?.native
    const own = props(cdo)
    const bp = { path, native, data, parent, own, combined: { ...parent?.combined, ...own },
      // No own executable Blueprint behavior may alter the contact path.
      scripted: parent?.scripted || data.some(e => e.Type === 'Function'),
      bumpSource: Object.hasOwn(own, 'ExplosionImpactBumpDistance') ? path : parent?.bumpSource }
    blueprints.set(path, bp)
    return bp
  }
  const observed = new Map(), deployed = new Set(), pending = []
  function remember(code, profile) {
    if (!ammo.has(code)) return
    if (!observed.has(code)) observed.set(code, [])
    observed.get(code).push(profile)
  }
  function delivery(p) {
    const refs = ['ProjectileClass', 'ProjectileClasses', 'GrenadeClass', 'GrenadeClasses', 'BombProjectileClass', 'ExplosiveClass']
      .flatMap(key => entries(p, key).map(ref => ({ key, ref })))
    const consumed = [p.CompatibleAmmoCodeName, p.AmmoName, p.AmmoCodeName, ...list(p.MultiAmmo?.CompatibleAmmoNames), ...list(p.CompatibleAmmoNames)].map(lower).filter(Boolean)
    const resolved = new Set()
    for (const { key, ref } of refs) {
      const bp = blueprint(ref), v = bp?.combined
      const code = lower(v?.ExplosiveCodeName)
      if (!code) continue
      resolved.add(code)
      const row = ammo.get(code)?.row
      const bumpCm = v.ExplosionImpactBumpDistance ?? DEFAULT_BUMP_CM
      const direct = bp.native === 'WarProjectile' && key !== 'BombProjectileClass' && key !== 'ExplosiveClass'
      const bombContact = bp.native === 'AirBombProjectile' && ['BombProjectileClass', 'ProjectileClass'].includes(key)
      // The verified contact wrapper explicitly uses zero minimum, zero inner radius and linear falloff,
      // even when the raw payload row has nonzero DamageInnerRadius or DamageFalloff.
      if (!(direct || bombContact) || bp.scripted || v.FuseTimer > 0 ||
          !Number.isFinite(bumpCm) || bumpCm <= 0 || !(row?.Damage > 0) || !(row.ExplosionRadius > bumpCm)) {
        remember(code, null)
        continue
      }
      remember(code, { bumpCm, root: bp.native, path: bp.path, source: bp.bumpSource ?? 'AWarProjectile native constructor', automatic: direct,
        assumptions: ['Flat physical contact with a nonzero hit normal before timeout; not fuse or airburst.', 'Native contact wrapper uses zero minimum damage, zero inner radius and linear falloff.',
          ...(bombContact ? ['Optional ground contact only; not an estimate for bomb delivery in general.'] : []),
          ...(v.bProjectImpactDownward ? ['Uses downward impact projection.'] : [])] })
    }
    // An equipped direct-fire path (or missing fired class) is not evidence for this payload's contact rule.
    for (const code of consumed) if (!resolved.has(code)) remember(code, null)
  }
  function visit(ref, mountCode) {
    const mount = mounts.get(lower(mountCode))?.row
    if (mount?.MaxAmmo === 0) return
    const p = blueprint(ref)?.combined
    if (!p) return
    if (lower(p.DeployCodeName)) deployed.add(lower(p.DeployCodeName))
    else delivery(p)
    // The secondary mode has no proven projectile binding in the mount row.
    if (lower(mount?.SecondaryAmmoCodeName)) remember(lower(mount.SecondaryAmmoCodeName), null)
  }
  function scan(dir, visitActor) {
    for (const ent of readdirSync(join(blueprintsRoot, dir), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = `${dir}/${ent.name}`
      if (ent.isDirectory()) { scan(file, visitActor); continue }
      if (!ent.name.endsWith('.json') || ent.name.includes('VehicleProxy')) continue
      const bp = blueprint(`${ROOT}${file.slice(0, -5)}`), code = lower(bp?.own.CodeName)
      if (code) visitActor(bp, code)
    }
  }
  scan('ItemPickups', bp => {
    const p = bp.combined
    if (p.DisplayName?.SourceString && p.Icon?.ObjectPath && p.Description?.SourceString) visit(p.ItemComponentClass)
  })
  scan('Vehicles', (bp, code) => { if (vehicles.has(code)) pending.push(bp) })
  scan('Structures', (bp, code) => { if (structures.has(code) || deployed.has(code)) pending.push(bp) })
  for (const bp of pending) {
    const seats = new Map()
    function collect(layer) {
      if (layer.parent) collect(layer.parent)
      for (const e of layer.data) if (e.Type === 'VehicleSeatComponent') seats.set(e.Name, { ...seats.get(e.Name), ...props(e) })
    }
    collect(bp)
    for (const p of seats.values()) if (p.bIsEnabled !== false) {
      visit(p.MountComponent, p.MountCodeName)
      for (const option of list(p.ModularMounts?.Entries)) visit(option.Component, option.CodeName)
    }
    for (const w of list(bp.combined.WeaponConfigs)) delivery(w)
    if (bp.combined.BombProjectileClass) delivery({ BombProjectileClass: bp.combined.BombProjectileClass })
  }
  const result = {}
  for (const [code, profiles] of observed) {
    const first = profiles[0]
    if (!first || !profiles.every(p => p && p.bumpCm === first.bumpCm && p.root === first.root && p.automatic === first.automatic)) continue
    result[ammo.get(code).code] = first
  }
  return result
}
