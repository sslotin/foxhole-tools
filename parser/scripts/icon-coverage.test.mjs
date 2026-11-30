import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createCanvas } from 'canvas';
import { createIconCoverage, iconPackage, inspectPng } from './icon-coverage.mjs';

const temp = [];
afterEach(() => { for (const dir of temp.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

function fixture() {
  const tmp = path.resolve(import.meta.dirname, '../../tmp');
  fs.mkdirSync(tmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(tmp, 'u68-icons-test-'));
  temp.push(dir);
  const write = (name, contents) => {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
    return file;
  };
  const png = (name, color = 'red') => {
    const canvas = createCanvas(2, 2);
    if (color) {
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 2, 2);
    }
    return write(name, canvas.toBuffer('image/png'));
  };
  const bp = (name, properties, parent) => write(`raw/War/Content/Blueprints/${name}.json`, JSON.stringify([
    { Type: 'BlueprintGeneratedClass', Name: `${name}_C`, SuperStruct: parent && { ObjectPath: `/Game/Blueprints/${parent}.${parent}_C` } },
    { Name: `Default__${name}_C`, Properties: properties },
  ]));
  const init = () => createIconCoverage({ exportsRoot: path.join(dir, 'raw'), iconsDir: path.join(dir, 'out'), extraExportsRoots: [path.join(dir, 'targeted')] });
  return { write, png, bp, init };
}

const binding = asset => ({ ObjectPath: `/Game/Textures/UI/${asset}.${asset}` });

describe('icon coverage', () => {
  it('normalizes cooked references and rejects non-game or traversal paths', () => {
    expect(iconPackage('/Game/Textures/UI/Foo.Foo')).toBe('War/Content/Textures/UI/Foo');
    expect(iconPackage('War/Content/Textures/UI/Foo.2')).toBe('War/Content/Textures/UI/Foo');
    expect(iconPackage('/Script/War.Icon')).toBeNull();
    expect(iconPackage('/Game/../Other')).toBeNull();
  });

  it('uses exact and inherited blueprint bindings, source relationships and case-only aliases', async () => {
    const { bp, png, init } = fixture();
    bp('Base', { Icon: binding('Shell') });
    bp('Shell', { CodeName: 'ShellAmmo' }, 'Base');
    bp('Depot', { CodeName: 'Depot', Icon: binding('Depot') });
    // Recovered raw export uses canonical package casing from the archive.
    png('targeted/War/Content/Textures/UI/shell.png');
    png('raw/War/Content/Textures/UI/Depot.png');
    const icon = init();
    icon.register('Frame', { from: 'ShellAmmo' });
    const ammo = [{ code: 'ShellAmmo', hasIcon: false }, { code: 'NoAmmo', hasIcon: true }];
    const metadata = {
      ShellAmmo: { destruction: { ammo } },
      Frame: { armaments: [{ itemCodeName: 'Frame', ammoCodeNames: ['ShellAmmo'], secondaryAmmoCodeName: 'NoAmmo' }] },
      Family: { isFamily: true, familyMembers: ['Unavailable', 'Frame'] },
    };
    const recipes = { facilities: { Depot: { pseudo: true, baseRecipes: [{ inputs: [{ codeName: 'shellammo', quantity: 2 }] }] } } };
    const audit = await icon.finish({ metadata, recipes });
    expect(audit.coverage.metadata.covered).toBe(3);
    expect(audit.coverage.pseudoFacility.covered).toBe(1);
    expect(audit.coverage.facilityIO.covered).toBe(1);
    expect(audit.coverage.armamentItem.covered).toBe(1);
    expect(audit.coverage.armamentAmmo).toMatchObject({ total: 2, covered: 1 });
    expect(audit.resolved.shellammo.donor).toBe('ShellAmmo');
    expect(audit.resolved.Family.donor).toBe('Frame');
    expect(ammo.map(row => row.hasIcon)).toEqual([true, false]);
  });

  it('reports blank and corrupt output, repairs from verified raw and retains missing subtype evidence', async () => {
    const { png, write, init } = fixture();
    await expect(inspectPng(png('out/Blank.png', null))).resolves.toMatchObject({ state: 'blank' });
    await expect(inspectPng(write('out/Tier.png', 'not png'))).resolves.toMatchObject({ state: 'corrupt' });
    write('raw/War/Content/Textures/UI/Tier.png', 'corrupt raw');
    png('targeted/War/Content/Textures/UI/Tier.png');
    const icon = init();
    icon.register('Tier', { icon: binding('Tier').ObjectPath, subtype: binding('Subtype').ObjectPath });
    const metadata = { Tier: {} };
    const dry = await icon.finish({ metadata, write: false });
    expect(dry.resolved.Tier).toMatchObject({ state: 'ok', output: 'corrupt' });
    const after = await icon.finish({ metadata });
    expect(after.resolved.Tier).toMatchObject({ output: 'ok' });
    expect(after.sourceIssues).toContainEqual(expect.objectContaining({ code: 'Tier', role: 'subtype', state: 'missing' }));
  });

  it('uses an exact legacy asset binding only for a historical CSV-only code', async () => {
    const { bp, png, init } = fixture();
    bp('Current', { CodeName: 'NewCode', Icon: binding('OldCodeIcon') });
    png('raw/War/Content/Textures/UI/OldCodeIcon.png');
    const metadata = { NewCode: { displayName: 'Unchanged name' } };
    const historicalCsvNames = { OldCode: 'Unchanged name' };
    const extraGroups = { csvPosition: ['OldCode'] };
    const icon = init();
    const mismatch = await icon.finish({ metadata, extraGroups, historicalCsvNames: { OldCode: 'Other name' } });
    expect(mismatch.resolved.OldCode.output).toBe('missing');
    const nonCsv = await icon.finish({ metadata, extraGroups: { ...extraGroups, recipe: ['OldCode'] }, historicalCsvNames });
    expect(nonCsv.resolved.OldCode.output).toBe('missing');
    const historical = await icon.finish({ metadata, extraGroups, historicalCsvNames });
    expect(historical.resolved.OldCode).toMatchObject({ output: 'ok', donor: 'NewCode', provenance: 'historical-csv' });
  });

  it('does not guess ambiguous source identity, shared names, or near-match textures', async () => {
    const { bp, png, init } = fixture();
    for (const asset of ['One', 'Two', 'Unbound']) png(`raw/War/Content/Textures/UI/${asset}.png`);
    bp('One', { CodeName: 'Ambiguous', DisplayName: { SourceString: 'Town' }, Icon: binding('One') });
    bp('Two', { CodeName: 'Ambiguous', DisplayName: { SourceString: 'Town' }, Icon: binding('Two') });
    const icon = init();
    expect(icon.registerSharedName('TownAlias', 'Town')).toBe(false);
    expect(icon.registerSharedName('ScopedTownAlias', 'Town', { packagePrefix: 'War/Content/Blueprints/One' })).toBe(true);
    const report = await icon.finish({ metadata: { Ambiguous: {}, TownAlias: {}, ScopedTownAlias: {}, Unbound: {} } });
    expect(report.resolved.Ambiguous.state).toBe('ambiguous-source');
    expect(report.resolved.ScopedTownAlias.output).toBe('ok');
    expect(report.resolved.TownAlias.output).toBe('missing');
    expect(report.resolved.Unbound.output).toBe('missing');
  });
});
