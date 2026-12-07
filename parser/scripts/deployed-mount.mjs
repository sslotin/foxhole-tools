// A carried tripod weapon and its deployed seat do not necessarily share a row
// key (ISGTC → DeployedISG → InfantrySupportGun). Only accept a verified CDO,
// its own construction-script seat, and an unambiguous linked weapon component.
export function deployedMount(code, resolveRef, collectProperties) {
  if (!code || code === 'None') return
  const pkg = `War/Content/Blueprints/Structures/BP${code}`
  const asset = resolveRef(`${pkg}.0`)
  if (!asset?.some(x => x.Name?.startsWith('Default__') && x.Properties?.CodeName === code)) return
  const seats = asset.filter(x => x.Type === 'SCS_Node').map(x => x.Properties?.ComponentTemplate)
    .map(ref => {
      const [owner, index] = ref?.ObjectPath?.split('.') ?? []
      if (owner !== pkg || !/^\d+$/.test(index)) return
      const seat = asset[Number(index)]
      return seat?.Name === ref.ObjectName?.split("'")[1]?.split(':').at(-1) ? seat : undefined
    })
    .filter(x => x?.Type === 'StructureSeatComponent' && x.Properties?.MountCodeName && x.Properties.MountComponent?.ObjectPath)
  if (seats.length !== 1) return
  const { MountCodeName: rowCodeName, MountComponent } = seats[0].Properties
  const mount = resolveRef(MountComponent.ObjectPath)
  if (!mount?.length || rowCodeName === 'None') return
  const { AmmoName, MultiAmmo } = collectProperties(mount, ['AmmoName', 'MultiAmmo'])
  const ammoCodeNames = [...new Set([AmmoName, ...(MultiAmmo?.CompatibleAmmoNames ?? [])].filter(k => typeof k === 'string' && k && k !== 'None'))]
  return { rowCodeName, ...(ammoCodeNames.length ? { ammoCodeNames } : {}) }
}
