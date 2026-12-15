using System.Text.Json;
using System.Text.RegularExpressions;
using CUE4Parse.Encryption.Aes;
using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Assets;
using CUE4Parse.UE4.Objects.Core.Misc;
using CUE4Parse.UE4.Objects.UObject;
using CUE4Parse.UE4.Versions;
using Newtonsoft.Json.Linq;

const string Build = "27156687";
if (args.Length != 3 || Path.GetFileName(args[0]) != "War-WindowsNoEditor.pak")
{
    Console.Error.WriteLine("Usage: MapSeaportExtract <original PAK> <atlas.json> <unused output.json>");
    return 2;
}
var pak = new FileInfo(args[0]);
var manifest = Path.GetFullPath(Path.Combine(pak.DirectoryName!, "../../../../../appmanifest_505460.acf"));
if (pak.Length != 25952255465 || !Regex.IsMatch(File.ReadAllText(manifest), $"\"buildid\"\\s+\"{Build}\""))
    throw new InvalidDataException($"Expected Steam build {Build} at {manifest}");
using var atlas = JsonDocument.Parse(File.ReadAllText(args[1]));
using var provider = new DefaultFileProvider(pak.DirectoryName!, SearchOption.TopDirectoryOnly,
    new VersionContainer(EGame.GAME_UE4_24), StringComparer.OrdinalIgnoreCase);
provider.RegisterVfs(pak.FullName);
provider.SubmitKey(new FGuid(), new FAesKey("0x" + new string('0', 64)));
provider.PostMount();
const string blueprint = "War/Content/Blueprints/Structures/BPSeaport";
var bp = Load(blueprint + ".uasset");
string[] names = ["UseAreaBox", "BPLoadingAreaBoxWater0", "BPLoadingAreaBoxWater1"];
var templates = names.Select((name, j) =>
{
    var i = Enumerable.Range(0, bp.ExportMap.Length).Single(i => bp.ExportMap[i].ObjectName.Text == (j == 0 ? name : name + "_GEN_VARIABLE") &&
        Kind(bp, bp.ExportMap[i].ClassIndex) == (j == 0 ? "BoxComponent" : "BPLoadingAreaBox_C"));
    if (j != 0 && !Enumerable.Range(0, bp.ExportMap.Length).Where(n => Kind(bp, bp.ExportMap[n].ClassIndex) == "SCS_Node")
        .Select(n => Props(bp, n)).Any(p => Ref(bp, blueprint, p["ComponentTemplate"]) == i &&
            (string?)p["InternalVariableName"] == name && (string?)p["ParentComponentOrVariableName"] == "StructureArrow" &&
            (bool?)p["bIsParentComponentNative"] == true))
        throw new InvalidDataException("Dockyard template is not rooted at StructureArrow");
    return Props(bp, i);
}).ToArray();
var regions = new Dictionary<string, object>();
foreach (var cell in atlas.RootElement.GetProperty("regions").EnumerateArray())
{
    var name = cell.GetProperty("id").GetString()!;
    var path = $"War/Content/Maps/Master/{name}";
    var map = Load(path + ".umap");
    var ports = new List<object>();
    foreach (var (e, i) in map.ExportMap.Select((e, i) => (e, i)))
    {
        if (Kind(map, e.ClassIndex) != "BPSeaport_C") continue;
        var actor = Props(map, i);
        var rootIndex = Ref(map, path, actor["RootComponent"]);
        var portName = e.ObjectName.Text;
        try
        {
            Check(rootIndex >= 0 && map.ExportMap[rootIndex].OuterIndex?.Index == i+1 &&
                map.ExportMap[rootIndex].ObjectName.Text == "StructureArrow" && Kind(map, map.ExportMap[rootIndex].ClassIndex) == "ArrowComponent", "unexpected root");
            var root = Props(map, rootIndex);
            Check(root["AttachParent"] == null && root["RelativeLocation"] != null && Simple(root), "unsupported root transform");
            var point = Vec(root["RelativeLocation"]);
            var scale = Vec(root["RelativeScale3D"], 1);
            Check(scale[0] > 0 && scale.All(s => s == scale[0]), "nonuniform root scale");
            var yaw = Angle(root, "Yaw");
            var boxes = names.Select((component, j) =>
            {
                var index = Ref(map, path, actor[component]);
                Check(index >= 0 && map.ExportMap[index].OuterIndex?.Index == i+1 && map.ExportMap[index].ObjectName.Text == component &&
                    Kind(map, map.ExportMap[index].ClassIndex) == (j == 0 ? "BoxComponent" : "BPLoadingAreaBox_C"), "unexpected loading/use component");
                var placed = Props(map, index);
                var template = templates[j];
                var fields = (JObject)template.DeepClone();
                fields.Merge(placed, new JsonMergeSettings { MergeArrayHandling = MergeArrayHandling.Replace });
                Check(Ref(map, path, placed["AttachParent"]) == rootIndex && Simple(fields), "unsupported box transform");
                Check(j == 0 || (string?)fields["StorageType"] == "EStorageType::Dockyard", "not a Dockyard box");
                var local = Vec(fields["RelativeLocation"]);
                var (x, y, z) = (local[0], local[1], local[2]);
                var center = new[] { point[0] + scale[0]*(x*Math.Cos(yaw)-y*Math.Sin(yaw)),
                    point[1] + scale[0]*(x*Math.Sin(yaw)+y*Math.Cos(yaw)), point[2] + z*scale[0] };
                var rawExtent = Vec(fields["BoxExtent"]);
                var boxScale = Vec(fields["RelativeScale3D"], 1);
                Check(rawExtent.All(v => v > 0) && boxScale.All(v => v > 0), "invalid box extent or scale");
                var extent = rawExtent.Zip(boxScale, (a,b) => a*b*scale[0]).ToArray();
                return new { center, extent, angle = yaw + Angle(fields, "Yaw") };
            }).ToArray();
            ports.Add(new { name = portName, point, use = boxes[0], docks = boxes[1..] });
        }
        catch (InvalidDataException ex)
        {
            Console.Error.WriteLine($"{name} {portName}: {ex.Message}");
            ports.Add(new { name = portName, omitted = ex.Message });
        }
    }
    regions.Add(name, ports);
}
using var output = new FileStream(args[2], FileMode.CreateNew);
JsonSerializer.Serialize(output, new { sourceBuild = Build, atlasBuild = atlas.RootElement.GetProperty("source").GetProperty("buildId").GetString(), regions });
return 0;

Package Load(string path) => (Package)provider.LoadPackage(provider.Files[path]);
static void Check(bool value, string error) { if (!value) throw new InvalidDataException(error); }
static string Kind(Package p, FPackageIndex i) => i.IsImport ? p.ImportMap[-i.Index-1].ObjectName.Text :
    i.IsExport ? p.ExportMap[i.Index-1].ObjectName.Text : "";
static JToken Props(Package p, int i) => JObject.FromObject(((IPackage)p).GetExport(i)!)?["Properties"] ?? new JObject();
static int Ref(Package p, string file, JToken? value)
{
    var path = (string?)value?["ObjectPath"];
    return path != null && path.StartsWith(file + ".", StringComparison.OrdinalIgnoreCase) &&
        int.TryParse(path.AsSpan(file.Length+1), out var i) && i >= 0 && i < p.ExportMap.Length ? i : -1;
}
static double[] Vec(JToken? value, double fallback = 0) => [(double?)value?["X"] ?? fallback,
    (double?)value?["Y"] ?? fallback, (double?)value?["Z"] ?? fallback];
static double Angle(JToken p, string key) => ((double?)p["RelativeRotation"]?[key] ?? 0)*Math.PI/180;
static bool Simple(JToken p) => Angle(p,"Pitch") == 0 && Angle(p,"Roll") == 0 && p["AttachSocketName"] == null &&
    new[] { "bAbsoluteLocation", "bAbsoluteRotation", "bAbsoluteScale" }.All(k => (bool?)p[k] != true);
