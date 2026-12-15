using System.Text.Json;
using System.Text.RegularExpressions;
using CUE4Parse.Encryption.Aes;
using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Assets;
using CUE4Parse.UE4.Assets.Exports.Component.Landscape;
using CUE4Parse.UE4.Assets.Exports.Texture;
using CUE4Parse.UE4.Objects.Core.Misc;
using CUE4Parse.UE4.Objects.UObject;
using CUE4Parse.UE4.Versions;
using Newtonsoft.Json.Linq;

if (args.Length != 3 || Path.GetFileName(args[0]) != "War-WindowsNoEditor.pak" ||
    !Regex.IsMatch(args[1], @"\A[A-Za-z][A-Za-z0-9]{0,49}\z"))
{
    Console.Error.WriteLine("Usage: MapTravelExtract <original PAK> <region> <unused output prefix>");
    return 2;
}
var pak = Path.GetFullPath(args[0]);
var region = args[1];
using var provider = new DefaultFileProvider(Path.GetDirectoryName(pak)!, SearchOption.TopDirectoryOnly,
    new VersionContainer(EGame.GAME_UE4_24), StringComparer.OrdinalIgnoreCase);
provider.RegisterVfs(pak);
provider.SubmitKey(new FGuid(), new FAesKey("0x" + new string('0', 64)));
provider.PostMount();
var file = provider.Files.Values.Single(f => f.Path.Equals($"War/Content/Maps/Master/{region}.umap", StringComparison.OrdinalIgnoreCase));
var package = (Package)provider.LoadPackage(file);
string Kind(FPackageIndex i) => i.IsImport ? package.ImportMap[-i.Index - 1].ObjectName.Text : i.IsExport ? package.ExportMap[i.Index - 1].ObjectName.Text : "";
int Ref(JToken? value)
{
    var path = value?["ObjectPath"]?.Value<string>();
    return path != null && path.StartsWith(file.Path[..^5] + ".", StringComparison.OrdinalIgnoreCase) &&
        int.TryParse(path[(path.LastIndexOf('.') + 1)..], out var i) && i >= 0 && i < package.ExportMap.Length ? i : -1;
}
var cached = new Dictionary<int, JToken>();
JToken Props(int index) => cached.TryGetValue(index, out var fields) ? fields :
    cached[index] = JObject.FromObject(((IPackage)package).GetExport(index)!)?["Properties"] ?? new JObject();
double[] Vec(JToken? v, double fallback = 0) => new[] { v?["X"]?.Value<double>() ?? fallback, v?["Y"]?.Value<double>() ?? fallback, v?["Z"]?.Value<double>() ?? fallback };
double Angle(JToken p, string key) => (p["RelativeRotation"]?[key]?.Value<double>() ?? 0) * Math.PI / 180;
bool YawOnly(JToken p) => Angle(p, "Pitch") == 0 && Angle(p, "Roll") == 0;
double Yaw(JToken p) => Angle(p, "Yaw");
double[] Rotation(JToken p)
{
    var (pitch, yaw, roll) = (Angle(p, "Pitch"), Yaw(p), Angle(p, "Roll"));
    var (sp, cp, sy, cy, sr, cr) = (Math.Sin(pitch), Math.Cos(pitch), Math.Sin(yaw), Math.Cos(yaw), Math.Sin(roll), Math.Cos(roll));
    // Unreal's rotator, as a world-row/local-column matrix acting on scaled coordinates.
    return [cp*cy, sr*sp*cy-cr*sy, -(cr*sp*cy+sr*sy), cp*sy, sr*sp*sy+cr*cy, sr*cy-cr*sp*sy, sp, -sr*cp, cr*cp];
}
double[] Place(double[] point, double[] s, double[] q, double a)
{
    var x = point[0] * s[0]; var y = point[1] * s[1];
    return new[] { q[0] + x * Math.Cos(a) - y * Math.Sin(a), q[1] + x * Math.Sin(a) + y * Math.Cos(a), q[2] + point[2] * s[2] };
}
double[] Transform(double[] point, JToken p) => Place(point, Vec(p["RelativeScale3D"], 1), Vec(p["RelativeLocation"]), Yaw(p));
double[] TiltTransform(double[] point, JToken p, double[] basis)
{
    var scaled = point.Zip(Vec(p["RelativeScale3D"], 1), (v, s) => v * s).ToArray();
    var origin = Vec(p["RelativeLocation"]);
    return Enumerable.Range(0, 3).Select(i => origin[i] + basis[3*i]*scaled[0] + basis[3*i+1]*scaled[1] + basis[3*i+2]*scaled[2]).ToArray();
}
JToken[]? WaterParents(int root)
{
    var chain = new List<JToken>();
    for (var index = root; index >= 0; index = Ref(Props(index)["AttachParent"]))
    {
        var p = Props(index);
        var scale = Vec(p["RelativeScale3D"], 1);
        if (chain.Count == 8 || !YawOnly(p) || scale.Any(v => v <= 0) ||
            new[] { "bAbsoluteLocation", "bAbsoluteRotation", "bAbsoluteScale" }.Any(k => p[k]?.Value<bool>() == true) ||
            (p["AttachParent"] != null && Ref(p["AttachParent"]) < 0)) return null;
        chain.Add(p);
    }
    return chain.Count == 0 ? null : chain.ToArray();
}
Func<double[], double[]> WaterPlacement(JToken[] chain)
{
    if (chain.Length == 1) return v => Transform(v, chain[0]);
    double[] scale = [1, 1, 1], origin = [0, 0, 0];
    double angle = 0;
    // Positive-scale FTransform composition: accumulate world TRS rather than shear the convex shape.
    foreach (var p in chain.Reverse())
    {
        origin = Place(Vec(p["RelativeLocation"]), scale, origin, angle);
        scale = scale.Zip(Vec(p["RelativeScale3D"], 1), (a, b) => a * b).ToArray();
        angle += Yaw(p);
    }
    return v => Place(v, scale, origin, angle);
}
var tiles = new List<object>(); var waterBrushes = new List<object>(); var waterMeshes = new List<object>();
var obstacles = new List<object>(); var storage = new List<object>(); var skipped = new Dictionary<string, int>();
var storageClasses = new Dictionary<string, (int icon, string path)> {
    ["BPStorageFacility_C"] = (33, "BPStorageFacility"), ["BPSeaport_C"] = (52, "BPSeaport"),
    ["BPAircraftDepot_C"] = (88, "Air/BPAircraftDepot")
};
var boxTemplates = new Dictionary<string, JToken>();
JToken UseBoxTemplate(string path)
{
    if (boxTemplates.TryGetValue(path, out var item)) return item;
    var f = provider.Files.Values.Single(f => f.Path.Equals($"War/Content/Blueprints/Structures/{path}.uasset", StringComparison.OrdinalIgnoreCase));
    var asset = (Package)provider.LoadPackage(f);
    var i = Enumerable.Range(0, asset.ExportMap.Length).Single(i => asset.ExportMap[i].ObjectName.Text == "UseAreaBox" &&
        asset.ExportMap[i].ClassIndex.IsImport && asset.ImportMap[-asset.ExportMap[i].ClassIndex.Index - 1].ObjectName.Text == "BoxComponent");
    return boxTemplates[path] = JObject.FromObject(((IPackage)asset).GetExport(i)!)?["Properties"] ?? new JObject();
}
void ReadStorage(int index, int icon, string path, string name)
{
    var actor = Props(index);
    var r = Ref(actor["RootComponent"]); var b = Ref(actor["UseAreaBox"]);
    if (r < 0 || b < 0 || Ref(Props(r)["AttachParent"]) >= 0 || Ref(Props(b)["AttachParent"]) != r ||
        Kind(package.ExportMap[r].ClassIndex) != "ArrowComponent" || Kind(package.ExportMap[b].ClassIndex) != "BoxComponent")
        return;
    var root = Props(r); var box = Props(b); var template = UseBoxTemplate(path);
    // UseAreaBox is directly attached. A positive uniform actor scale preserves the box orientation.
    var sc = Vec(root["RelativeScale3D"], 1); var bs = Vec(box["RelativeScale3D"] ?? template["RelativeScale3D"], 1);
    var extent = Vec(box["BoxExtent"] ?? template["BoxExtent"]);
    if (!YawOnly(root) || !YawOnly(box) || !YawOnly(template) || Yaw(box) != 0 || Yaw(template) != 0 ||
        sc[0] <= 0 || sc.Any(x => x != sc[0]) || bs.Any(x => x <= 0) || extent.Any(x => x <= 0) ||
        box["bAbsoluteLocation"]?.Value<bool>() == true || box["bAbsoluteRotation"]?.Value<bool>() == true ||
        box["bAbsoluteScale"]?.Value<bool>() == true) return;
    var center = Transform(Vec(box["RelativeLocation"] ?? template["RelativeLocation"]), root);
    storage.Add(new { name, icon, point = Vec(root["RelativeLocation"]), use = new {
        center, extent = extent.Zip(bs, (e, s) => e * s * sc[0]).ToArray(), angle = Yaw(root)
    }});
}
void Skip(string key) => skipped[key] = skipped.GetValueOrDefault(key) + 1;
if (File.Exists(args[2] + ".json") || File.Exists(args[2] + ".u16")) throw new IOException("Output prefix already exists");
using var heights = new BinaryWriter(new FileStream(args[2] + ".u16", FileMode.CreateNew));
var collisionKeys = new HashSet<(int parent, double x, double y, double z, int quads)>();
foreach (var (e, i) in package.ExportMap.Select((e, i) => (e, i)))
{
    if (Kind(e.ClassIndex) != "LandscapeHeightfieldCollisionComponent") continue;
    var p = Props(i); var v = Vec(p["RelativeLocation"]);
    collisionKeys.Add((Ref(p["AttachParent"]), v[0], v[1], v[2], p["CollisionSizeQuads"]?.Value<int>() ?? 0));
}
for (var index = 0; index < package.ExportMap.Length; index++)
{
    var entry = package.ExportMap[index]; var kind = Kind(entry.ClassIndex); var name = entry.ObjectName.Text;
    if (storageClasses.TryGetValue(kind, out var storageClass)) ReadStorage(index, storageClass.icon, storageClass.path, name);
    if (kind == "LandscapeComponent")
    {
        var lc = (ULandscapeComponent)((IPackage)package).GetExport(index)!;
        var p = Props(index); var parent = Ref(p["AttachParent"]); var loc = Vec(p["RelativeLocation"]);
        if (parent < 0 || !collisionKeys.Contains((parent, loc[0], loc[1], loc[2], lc.ComponentSizeQuads)) ||
            !YawOnly(p) || Yaw(p) != 0 || p["RelativeScale3D"] != null || Ref(Props(parent)["AttachParent"]) >= 0)
        { Skip("unsupported-height-component"); continue; }
        var root = Props(parent);
        const double maxTerrainTilt = .1 * Math.PI / 180;
        if (Math.Abs(Angle(root, "Pitch")) > maxTerrainTilt || Math.Abs(Angle(root, "Roll")) > maxTerrainTilt)
        { Skip("unsupported-height-tilt"); continue; }
        var basis = YawOnly(root) ? null : Rotation(root);
        var tex = lc.GetHeightmap(); var mip = tex?.GetMip(0); var bytes = mip?.BulkData?.Data;
        if (tex?.Format != EPixelFormat.PF_B8G8R8A8 || mip == null || bytes == null || bytes.Length != (long)mip.SizeX * mip.SizeY * 4 ||
            lc.NumSubsections <= 0 || lc.SubsectionSizeQuads <= 0 || lc.ComponentSizeQuads != lc.NumSubsections * lc.SubsectionSizeQuads)
        { Skip("unsupported-height-texture"); continue; }
        var ox = (int)Math.Round(mip.SizeX * lc.HeightmapScaleBias.Z); var oy = (int)Math.Round(mip.SizeY * lc.HeightmapScaleBias.W);
        var needed = (lc.SubsectionSizeQuads + 1) * lc.NumSubsections;
        if (ox < 0 || oy < 0 || ox + needed > mip.SizeX || oy + needed > mip.SizeY) throw new InvalidDataException("Invalid heightmap tile bounds");
        var q = lc.ComponentSizeQuads; var scale = Vec(root["RelativeScale3D"], 1); var offset = heights.BaseStream.Position;
        for (var y = 0; y <= q; y++) for (var x = 0; x <= q; x++)
        {
            var xx = x + Math.Min(lc.NumSubsections - 1, x / lc.SubsectionSizeQuads);
            var yy = y + Math.Min(lc.NumSubsections - 1, y / lc.SubsectionSizeQuads);
            var at = 4 * ((oy + yy) * mip.SizeX + ox + xx);
            heights.Write((ushort)((bytes[at + 2] << 8) | bytes[at + 1]));
        }
        var origin = basis == null ? Transform(loc, root) : TiltTransform(loc, root, basis);
        tiles.Add(new { parent, origin, yaw = Yaw(root), scale, q, offset, basis });
    }
    else if (kind == "SimPainCausingVolume" && Props(index)["bWaterVolume"]?.Value<bool>() == true)
    {
        var chain = WaterParents(Ref(Props(index)["RootComponent"]));
        if (chain == null) { Skip("water-transform"); continue; }
        var place = WaterPlacement(chain);
        var body = Ref(chain[0]["BrushBodySetup"]);
        if (body < 0 || Props(body)["AggGeom"]?["ConvexElems"] is not JArray convex) { Skip("water-convex"); continue; }
        foreach (var e in convex)
        {
            var transform = e["Transform"];
            if (transform == null || Vec(transform["Translation"]).Any(x => x != 0) || Vec(transform["Scale3D"]).Any(x => x != 1) ||
                Vec(transform["Rotation"]).Any(x => x != 0) || (transform["Rotation"]?["W"]?.Value<double>() ?? 0) != 1 ||
                e["VertexData"] is not JArray vertices || vertices.Count < 4) { Skip("water-convex-transform"); continue; }
            waterBrushes.Add(new { name, vertices = vertices.Select(v => place(Vec(v))).ToArray() });
        }
    }
    else if (kind == "WaterMeshActor")
    {
        var r = Ref(Props(index)["RootComponent"]);
        if (r < 0) continue;
        var mesh = Props(r);
        if (mesh["StaticMesh"]?["ObjectPath"]?.Value<string>() != "War/Content/Meshes/Environment/Water/WaterHexPlane.2") continue;
        waterMeshes.Add(new { name, origin = Vec(mesh["RelativeLocation"]),
            materials = mesh["OverrideMaterials"]?.Select(v => v["ObjectPath"]?.Value<string>()).ToArray() ?? [] });
    }
    else if (kind.Contains("bridge", StringComparison.OrdinalIgnoreCase) || kind == "BPSeaport_C" ||
        kind.Contains("shoreline", StringComparison.OrdinalIgnoreCase) || kind.Contains("shorline", StringComparison.OrdinalIgnoreCase))
    {
        var r = Ref(Props(index)["RootComponent"]);
        if (r >= 0 && Ref(Props(r)["AttachParent"]) < 0)
            obstacles.Add(new { name, kind, origin = Vec(Props(r)["RelativeLocation"]) });
    }
}
using var metadata = new FileStream(args[2] + ".json", FileMode.CreateNew);
JsonSerializer.Serialize(metadata, new { region, tiles, waterBrushes, waterMeshes, obstacles, storage, skipped });
return 0;
