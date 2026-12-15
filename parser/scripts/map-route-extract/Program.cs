using CUE4Parse.Encryption.Aes;
using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Assets;
using CUE4Parse.UE4.Assets.Exports.StaticMesh;
using CUE4Parse.UE4.Objects.Core.Misc;
using CUE4Parse.UE4.Objects.UObject;
using CUE4Parse.UE4.Versions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var survey = args.Length == 4 && args[3] == "--survey";
if ((!survey && args.Length != 3) || !Path.GetFileName(args[0]).Equals("War-WindowsNoEditor.pak", StringComparison.OrdinalIgnoreCase))
{
    Console.Error.WriteLine("Usage: MapRouteExtract <original PAK> <region> <new JSON output> [--survey]");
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
var values = new Dictionary<int, JToken>();
string? ClassName(FPackageIndex i) => i.IsImport ? package.ImportMap[-i.Index - 1].ObjectName.Text : i.IsExport ? package.ExportMap[i.Index - 1].ObjectName.Text : null;
JToken Props(int index)
{
    if (!values.TryGetValue(index, out var fields))
        values[index] = fields = JObject.FromObject(((IPackage)package).GetExport(index)!)?["Properties"] ?? new JObject();
    return fields;
}
int Ref(JToken? value)
{
    var path = value?["ObjectPath"]?.Value<string>();
    return path != null && path.StartsWith(file.Path[..^5] + ".", StringComparison.OrdinalIgnoreCase) &&
        int.TryParse(path[(path.LastIndexOf('.') + 1)..], out var i) && i >= 0 && i < package.ExportMap.Length ? i : -1;
}
(double x, double y, double z) Vector(JToken? value, double fallback = 0) =>
    (value?["X"]?.Value<double>() ?? fallback, value?["Y"]?.Value<double>() ?? fallback, value?["Z"]?.Value<double>() ?? fallback);
// Regional landscape splines currently have translation and scale only. Do not ignore a rotation or attachment chain.
bool Unrotated(JToken value) => value["RelativeRotation"] is not JObject rot || rot.Properties().All(p => Math.Abs(p.Value.Value<double>()) < 1e-6);
var roads = new List<object>();
// Only the supplemental terrain survey needs LOD0 geometry. Preserve the
// original centreline export (including ordering and indices) by default.
var sections = new Dictionary<string, object>();
void SaveSection(string path)
{
    if (sections.ContainsKey(path)) return;
    var dot = path.LastIndexOf('.');
    var asset = (Package)provider.LoadPackage(provider.Files[path[..dot] + ".uasset"]);
    var item = ((IPackage)asset).GetExport(int.Parse(path[(dot+1)..]));
    if (item is not UStaticMesh mesh || mesh.RenderData?.LODs?.FirstOrDefault() is not { } lod ||
        lod.PositionVertexBuffer?.Verts is not { Length: > 0 } vertices || lod.IndexBuffer?.Buffer is not { Length: > 0 } indices)
        throw new InvalidDataException($"Missing road section: {path}");
    sections.Add(path, new { vertices = vertices.Select(v => new[] { v.X, v.Y, v.Z }).ToArray(), indices });
}
var markers = new List<object>();
var storage = new Dictionary<string, (int icon, string path)>(StringComparer.OrdinalIgnoreCase) {
    ["BPStorageFacility_C"] = (33, "BPStorageFacility"), ["BPSeaport_C"] = (52, "BPSeaport"), ["BPAircraftDepot_C"] = (88, "Air/BPAircraftDepot")
};
var templates = new Dictionary<string, JToken>();
JToken UseTemplate(string path)
{
    if (templates.TryGetValue(path, out var item)) return item;
    var f = provider.Files.Values.Single(f => f.Path.Equals($"War/Content/Blueprints/Structures/{path}.uasset", StringComparison.OrdinalIgnoreCase));
    var asset = (Package)provider.LoadPackage(f);
    var i = Array.FindIndex(asset.ExportMap, e => e.ObjectName.Text == "UseAreaBox");
    return templates[path] = i < 0 ? new JObject() : JObject.FromObject(((IPackage)asset).GetExport(i)!)?["Properties"] ?? new JObject();
}
object? UseArea(JToken root, JToken box, JToken template)
{
    var rotation = root["RelativeRotation"];
    if (Math.Abs(rotation?["Pitch"]?.Value<double>() ?? 0) > 1e-5 || Math.Abs(rotation?["Roll"]?.Value<double>() ?? 0) > 1e-5 ||
        !Unrotated(box) || !Unrotated(template)) return null;
    var rootScale = Vector(root["RelativeScale3D"], 1);
    if (rootScale != (1d, 1d, 1d)) return null;
    var angle = (rotation?["Yaw"]?.Value<double>() ?? 0) * Math.PI / 180;
    var (rx, ry, rz) = Vector(root["RelativeLocation"]);
    var (x, y, z) = Vector(box["RelativeLocation"] ?? template["RelativeLocation"]);
    var (ex, ey, ez) = Vector(box["BoxExtent"] ?? template["BoxExtent"]);
    var (sx, sy, sz) = Vector(box["RelativeScale3D"] ?? template["RelativeScale3D"], 1);
    if (!(ex > 0 && ey > 0 && ez > 0 && sx > 0 && sy > 0 && sz > 0)) return null;
    return new { center = new[] { rx + x * Math.Cos(angle) - y * Math.Sin(angle), ry + x * Math.Sin(angle) + y * Math.Cos(angle), rz + z },
                 extent = new[] { ex * sx, ey * sy, ez * sz }, angle };
}
for (var index = 0; index < package.ExportMap.Length; index++)
{
    var kind = ClassName(package.ExportMap[index].ClassIndex);
    if (kind != null && storage.TryGetValue(kind, out var entry))
    {
        var actor = Props(index);
        var root = Ref(actor["RootComponent"]);
        if (root < 0 || Ref(Props(root)["AttachParent"]) >= 0) continue;
        var pos = Vector(Props(root)["RelativeLocation"]);
        var box = Ref(actor["UseAreaBox"]);
        var use = box >= 0 && Ref(Props(box)["AttachParent"]) == root ? UseArea(Props(root), Props(box), UseTemplate(entry.path)) : null;
        markers.Add(new { entry.icon, point = new[] { pos.x, pos.y, pos.z }, use });
    }
    if (kind != "LandscapeSplinesComponent") continue;
    var component = Props(index);
    var parent = Ref(component["AttachParent"]);
    if (parent < 0 || !Unrotated(component)) continue;
    var rootFields = Props(parent);
    if (!Unrotated(rootFields) || Ref(rootFields["AttachParent"]) >= 0) continue;
    var (rx, ry, rz) = Vector(rootFields["RelativeLocation"]);
    var (rsx, rsy, rsz) = Vector(rootFields["RelativeScale3D"], 1);
    var (cx, cy, cz) = Vector(component["RelativeLocation"]);
    var (csx, csy, csz) = Vector(component["RelativeScale3D"], 1);
    foreach (var segmentRef in component["Segments"] as JArray ?? new JArray())
    {
        var id = Ref(segmentRef);
        if (id < 0) continue;
        var segment = Props(id);
        var from = Ref(segment["Connections"]?["ControlPoint"]);
        var to = Ref(segment["Connections[1]"]?["ControlPoint"]);
        if (from < 0 || to < 0 || from == to || segment["Points"] is not JArray points || points.Count < 2) continue;
        var meshes = segment["LocalMeshComponents"]?.Select(Ref).Where(i => i >= 0)
            .Select(i => Props(i)["StaticMesh"]?["ObjectPath"]?.Value<string>() ?? "").ToArray() ?? [];
        // A landscape spline also authors cliffs/walls and other obstructions. Require road meshes on the segment.
        if (meshes.Length == 0 || meshes.Any(mesh => !mesh.StartsWith("War/Content/Meshes/Environment/Roads/Road", StringComparison.OrdinalIgnoreCase))) continue;
        var coords = points.Select(p => Vector(p["Center"])).Select(p => new[] {
            rx + rsx * (cx + csx * p.x), ry + rsy * (cy + csy * p.y), rz + rsz * (cz + csz * p.z)
        }).ToArray();
        if (!survey) { roads.Add(new { from, to, points = coords }); continue; }
        var parts = segment["LocalMeshComponents"]!.Select(Ref).ToArray();
        object? End(int i, string side)
        {
            var m = Props(i);
            var p = m["SplineParams"];
            var mesh = m["StaticMesh"]!["ObjectPath"]!.Value<string>()!;
            if (p == null || Ref(m["AttachParent"]) != index || !Unrotated(m) ||
                Vector(m["RelativeScale3D"], 1) != (1d, 1d, 1d) || m["ForwardAxis"]?.Value<string>() != "ESplineMeshAxis::Y" ||
                m["BodyInstance"]?["CollisionProfileName"]?.Value<string>() != "BlockAll" ||
                m["SplineUpDir"] != null || m["SplineBoundaryMin"] != null || m["SplineBoundaryMax"] != null ||
                new[] { m, component, rootFields }.Any(t => new[] { "bAbsoluteLocation", "bAbsoluteRotation", "bAbsoluteScale" }
                    .Any(k => t[k]?.Value<bool>() == true))) return null;
            SaveSection(mesh);
            var (mx, my, mz) = Vector(m["RelativeLocation"]);
            var (x, y, z) = Vector(p[side+"Pos"]);
            var position = new[] { rx+rsx*(cx+csx*(mx+x)), ry+rsy*(cy+csy*(my+y)), rz+rsz*(cz+csz*(mz+z)) };
            return new { mesh, position, tangent = p[side+"Tangent"], roll = p[side+"Roll"],
                scale = p[side+"Scale"], offset = p[side+"Offset"], basis = new[] { rsx*csx, rsy*csy, rsz*csz } };
        }
        if (parts.Length == meshes.Length)
            roads.Add(new { points = coords, ends = new[] { End(parts[0], "Start"), End(parts[^1], "End") } });
    }
}
using var output = new StreamWriter(new FileStream(args[2], FileMode.CreateNew));
output.Write(survey ? JsonConvert.SerializeObject(new { region, roads, sections }) :
    JsonConvert.SerializeObject(new { region, roads, markers }));
return 0;
