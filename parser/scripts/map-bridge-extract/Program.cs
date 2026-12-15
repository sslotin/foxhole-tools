using CUE4Parse.Encryption.Aes;
using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Assets;
using CUE4Parse.UE4.Assets.Exports.SkeletalMesh;
using CUE4Parse.UE4.Assets.Exports.StaticMesh;
using CUE4Parse.UE4.Objects.Core.Math;
using CUE4Parse.UE4.Objects.Core.Misc;
using CUE4Parse.UE4.Objects.UObject;
using CUE4Parse.UE4.Versions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var rail = args.Length == 4 && args[3] == "--rail";
var supports = args.Length == 4 && args[3] == "--supports";
if ((!rail && !supports && args.Length != 3) || Path.GetFileName(args[0]) != "War-WindowsNoEditor.pak" || Directory.Exists(args[2]))
{
    Console.Error.WriteLine("Usage: MapBridgeExtract <original PAK> <atlas.json> <new directory> [--rail|--supports]");
    return 2;
}
var pak = Path.GetFullPath(args[0]);
var atlas = JObject.Parse(File.ReadAllText(args[1]));
Directory.CreateDirectory(args[2]);
using var provider = new DefaultFileProvider(Path.GetDirectoryName(pak)!, SearchOption.TopDirectoryOnly,
    new VersionContainer(EGame.GAME_UE4_24), StringComparer.OrdinalIgnoreCase);
provider.RegisterVfs(pak);
provider.SubmitKey(new FGuid(), new FAesKey("0x" + new string('0', 64)));
provider.PostMount();
const string structures = "War/Content/Blueprints/Structures/";
string? Mesh(JToken p) => (p["StaticMesh"] ?? p["SkeletalMesh"])?["ObjectPath"]?.Value<string>();
JToken Props(Package p, int i) => JObject.FromObject(((IPackage)p).GetExport(i)!)?["Properties"] ?? new JObject();
string Kind(Package p, FPackageIndex i) => i.IsImport ? p.ImportMap[-i.Index - 1].ObjectName.Text :
    i.IsExport ? p.ExportMap[i.Index - 1].ObjectName.Text : "";
double[] Vec(JToken? v, double fallback = 0) => [v?["X"]?.Value<double>() ?? fallback, v?["Y"]?.Value<double>() ?? fallback, v?["Z"]?.Value<double>() ?? fallback];
object Transform(JToken p, JToken? template = null) {
    JToken? Field(string key) => p[key] ?? template?[key];
    if (new[] { "bAbsoluteLocation", "bAbsoluteRotation", "bAbsoluteScale" }.Any(k => Field(k)?.Value<bool>() == true) ||
        !string.IsNullOrEmpty(Field("AttachSocketName")?.Value<string>()) && Field("AttachSocketName")?.Value<string>() != "None")
        throw new InvalidDataException("Absolute/socket transform not supported");
    var r = Field("RelativeRotation");
    return new { t = Vec(Field("RelativeLocation")), s = Vec(Field("RelativeScale3D"), 1),
        r = new[] { r?["Pitch"]?.Value<double>() ?? 0, r?["Yaw"]?.Value<double>() ?? 0, r?["Roll"]?.Value<double>() ?? 0 } };
}
var templates = new Dictionary<string, Dictionary<string, JToken>>();
Dictionary<string, JToken> Template(string path, string[] components) {
    if (templates.TryGetValue(path, out var cached)) return cached;
    var package = (Package)provider.LoadPackage(provider.Files[path + ".uasset"]);
    var result = new Dictionary<string, JToken>();
    var railway = false;
    for (var i = 0; i < package.ExportMap.Length; i++) {
        var name = package.ExportMap[i].ObjectName.Text;
        if (rail && name == $"Default__{Path.GetFileName(path)}_C")
            railway = Props(package, i)["bIsRailBridge"]?.Value<bool>() == true;
        var kind = Kind(package, package.ExportMap[i].ClassIndex);
        if (kind is not ("StaticMeshComponent" or "SkeletalMeshComponent" or "PersistentProxyComponent") && !(supports && kind == "BoxComponent")) continue;
        if (components.Contains(name)) result.Add(name, Props(package, i));
        else if (name.EndsWith("_GEN_VARIABLE") && components.Contains(name[..^13])) result.Add(name[..^13], Props(package, i));
    }
    if (rail && !railway) throw new InvalidDataException($"Expected a railway bridge: {path}");
    return templates[path] = result;
}
var meshes = new Dictionary<string, object?>();
void SaveMesh(string path) {
    if (meshes.ContainsKey(path)) return;
    var split = path.LastIndexOf('.');
    var package = (Package)provider.LoadPackage(provider.Files[path[..split] + ".uasset"]);
    var item = ((IPackage)package).GetExport(int.Parse(path[(split+1)..]));
    FVector[]? vertices = null; uint[]? indices = null;
    if (item is UStaticMesh sm && sm.RenderData?.LODs?.FirstOrDefault() is { } lod) {
        vertices = lod.PositionVertexBuffer?.Verts; indices = lod.IndexBuffer?.Buffer;
    }
    if (item is USkeletalMesh sk && sk.LODModels?.FirstOrDefault() is { } model) {
        var buf = model.VertexBufferGPUSkin;
        vertices = buf?.VertsFloat?.Select(v => v.Pos).ToArray() ?? buf?.VertsHalf?.Select(v => v.Pos).ToArray();
        indices = model.Indices?.Buffer;
    }
    if (vertices == null || indices == null || vertices.Length < 3 || indices.Length % 3 != 0 || indices.Any(i => i >= vertices.Length)) {
        Console.Error.WriteLine($"Unsupported mesh {path}"); meshes[path] = null; return;
    }
    // Record LOD0 deck geometry so the compiler can sample the actual surface, not a bounding box.
    meshes[path] = new { vertices = vertices.Select(v => new[] { v.X, v.Y, v.Z }).ToArray(), indices };
}
string[] DrawSides = ["SideAMesh", "SideBMesh"];
var supported = new Dictionary<string, (string path, string[] components)> {
    ["BPConcreteBridge_C"] = (structures + "BPConcreteBridge", ["BridgeMesh"]),
    ["BPConcreteBridgeNoBlocker_C"] = (structures + "BPConcreteBridge", ["BridgeMesh"]),
    ["BPDrawbridgeA_C"] = (structures + "BPDrawbridgeA", [..DrawSides, "SideAProxy", "SideBProxy"]),
    ["BPDrawbridgeB_C"] = (structures + "BPDrawbridgeB", DrawSides),
    ["BPDrawbridgeC_C"] = (structures + "BPDrawbridgeC", [..DrawSides, "SideAProxy", "SideBProxy"])
};
if (supports) {
    // These platforms use a separate collision slab, not the decorative mesh.
    supported["BPPlatformBridge_C"] = ("War/Content/Meshes/Environment/Base/BPPlatformBridge", ["Box", "Box1", "Box2"]);
    supported["BridgeStoneRamp_C"] = ("War/Content/Meshes/Structures/BridgeStoneRamp", ["BridgeStoneStepRamp02"]);
}
if (rail) {
    supported.Clear();
    string[] railBase = [..DrawSides, "SideAColumn", "SideBColumn"];
    supported["BPTrainBridgeA_C"] = (structures + "BPTrainBridgeA", railBase);
    supported["BPTrainBridgeC_C"] = (structures + "BPTrainBridgeC", [..railBase, "TrainBridgeSectionSideA", "TrainBridgeSectionSideB"]);
}
var inventory = new Dictionary<string, int>();
foreach (var cell in atlas["regions"]!) {
    var region = cell["id"]!.Value<string>()!;
    var file = provider.Files[$"War/Content/Maps/Master/{region}.umap"];
    var package = (Package)provider.LoadPackage(file);
    int Ref(JToken? value) {
        var path = value?["ObjectPath"]?.Value<string>();
        return path != null && path.StartsWith(file.Path[..^5] + ".", StringComparison.OrdinalIgnoreCase) &&
            int.TryParse(path[(path.LastIndexOf('.') + 1)..], out var i) && i >= 0 && i < package.ExportMap.Length ? i : -1;
    }
    var actors = new List<object>();
    var splines = new List<object>();
    for (var i = 0; i < package.ExportMap.Length; i++) {
        var e = package.ExportMap[i]; var kind = Kind(package, e.ClassIndex); var name = e.ObjectName.Text;
        if (rail && !supported.ContainsKey(kind)) {
            if (kind is "BPNoVisRailTrackSpline_C" or "BPPreplacedRailTrackSplineBiarc_C") {
                var actor = Props(package, i);
                var arrow = Ref(actor["RootComponent"]);
                if (arrow < 0 || Ref(Props(package, arrow)["AttachParent"]) >= 0) continue;
                int backIndex = Ref(actor["BackSocket"]), frontIndex = Ref(actor["FrontSocket"]);
                if (backIndex < 0 || frontIndex < 0) continue;
                var back = Props(package, backIndex);
                var front = Props(package, frontIndex);
                if (Ref(back["AttachParent"]) != arrow || Ref(front["AttachParent"]) != arrow || front["RelativeLocation"] == null) continue;
                splines.Add(new { name, kind, transform = Transform(Props(package, arrow)), back = Transform(back), front = Transform(front) });
            }
            continue;
        }
        if (kind != "StaticMeshActor" && !kind.Contains("bridge", StringComparison.OrdinalIgnoreCase)) continue;
        if (kind != "StaticMeshActor" && !supported.ContainsKey(kind)) {
            inventory[kind] = inventory.GetValueOrDefault(kind) + 1;
            continue;
        }
        var p = Props(package, i); var root = Ref(p["RootComponent"]);
        if (root < 0 && kind == "StaticMeshActor") root = Ref(p["StaticMeshComponent"]);
        if (root < 0) continue;
        var rp = Props(package, root);
        if (Ref(rp["AttachParent"]) >= 0) continue;
        var parts = new List<object>();
        if (kind == "StaticMeshActor") {
            var mesh = Mesh(rp);
            if (mesh == null || (!Path.GetFileName(mesh).Contains("bridge", StringComparison.OrdinalIgnoreCase) &&
                !(supports && Path.GetFileName(mesh).StartsWith("DamWall", StringComparison.Ordinal)))) continue;
            SaveMesh(mesh);
            parts.Add(new { mesh, transform = Transform(new JObject()) });
        } else {
            var (path, components) = supported[kind];
            var defaults = Template(path, components);
            foreach (var part in components) {
                var index = Ref(p[part]);
                if (index < 0 || !defaults.TryGetValue(part, out var fallback)) continue;
                var fields = Props(package, index);
                var mesh = Mesh(fields) ?? Mesh(fallback);
                if (supports && index == root && mesh != null) {
                    SaveMesh(mesh);
                    parts.Add(new { mesh, transform = Transform(new JObject()) });
                    continue;
                }
                if (Ref(fields["AttachParent"]) != root) continue;
                if (kind == "BPPlatformBridge_C") {
                    // Placed BodyInstance often overrides only angular velocity, not the profile.
                    JToken? Body(string key) => fields["BodyInstance"]?[key] ?? fallback["BodyInstance"]?[key];
                    if (Body("CollisionProfileName")?.Value<string>() == "BlockAll" &&
                        Body("CollisionEnabled")?.Value<string>() == "ECollisionEnabled::QueryAndPhysics")
                        parts.Add(new { box = Vec(fields["BoxExtent"] ?? fallback["BoxExtent"]), transform = Transform(fields, fallback) });
                    continue;
                }
                if (mesh == null) continue;
                SaveMesh(mesh);
                parts.Add(new { mesh, transform = Transform(fields, fallback) });
            }
        }
        inventory[kind] = inventory.GetValueOrDefault(kind) + 1;
        actors.Add(new { name, kind, transform = Transform(rp), parts });
    }
    if (rail && actors.Count > 0)
        File.WriteAllText(Path.Combine(args[2], region + ".sockets.json"), JsonConvert.SerializeObject(splines));
    Console.WriteLine($"{region}: {actors.Count} bridge candidates");
    File.WriteAllText(Path.Combine(args[2], region + ".json"), JsonConvert.SerializeObject(actors));
}
File.WriteAllText(Path.Combine(args[2], "meshes.json"), JsonConvert.SerializeObject(meshes));
File.WriteAllText(Path.Combine(args[2], "inventory.json"), JsonConvert.SerializeObject(inventory));
return 0;
