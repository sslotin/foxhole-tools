using System.Text.Json;
using System.Text.RegularExpressions;
using CUE4Parse.Encryption.Aes;
using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Assets;
using CUE4Parse.UE4.Assets.Exports.Component.StaticMesh;
using CUE4Parse.UE4.Assets.Exports.StaticMesh;
using CUE4Parse.UE4.Objects.Core.Misc;
using CUE4Parse.UE4.Objects.UObject;
using CUE4Parse.UE4.Versions;
using Newtonsoft.Json.Linq;

if (args.Length != 3 || Path.GetFileName(args[0]) != "War-WindowsNoEditor.pak" ||
    !Regex.IsMatch(args[1], @"\A[A-Za-z][A-Za-z0-9]{0,49}\z"))
{
    Console.Error.WriteLine("Usage: MapMountainExtract <original PAK> <region> <new output.json>");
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
var assets = new Dictionary<string, (JToken? body, double[][][] hulls)>();
var placements = new List<object>();
var omitted = new Dictionary<string, int>();
void Omit(string reason) => omitted[reason] = omitted.GetValueOrDefault(reason) + 1;
var terrain = new Regex(@"^RockShorline(?:Mountain|Cliff)(?:Layer)?[0-9]*(?:(?:Snow|Red|Ivy)[0-9]*)?$|^Cliff01$", RegexOptions.IgnoreCase);
string Name(FPackageIndex? i) => i == null ? "" : i.IsImport ? package.ImportMap[-i.Index - 1].ObjectName.Text : i.IsExport ? package.ExportMap[i.Index - 1].ObjectName.Text : "";
int Ref(JToken? value)
{
    var path = value?["ObjectPath"]?.Value<string>();
    return path != null && path.StartsWith(file.Path[..^5] + ".", StringComparison.OrdinalIgnoreCase) &&
        int.TryParse(path[(path.LastIndexOf('.') + 1)..], out var i) && i >= 0 && i < package.ExportMap.Length ? i : -1;
}
JToken Props(object x) => JObject.FromObject(x)["Properties"] ?? new JObject();
JToken At(int index) => Props(((IPackage)package).GetExport(index)!);
double[] Vec(JToken? v, double fallback = 0) => [v?["X"]?.Value<double>() ?? fallback, v?["Y"]?.Value<double>() ?? fallback, v?["Z"]?.Value<double>() ?? fallback];
double[] Product(double[] a, double[] b) => a.Zip(b, (x, y) => x * y).ToArray();
double[] Add(double[] a, double[] b) => a.Zip(b, (x, y) => x + y).ToArray();
double[] Apply(double[] basis, double[] v) => Enumerable.Range(0, 3).Select(i => basis[3*i]*v[0] + basis[3*i+1]*v[1] + basis[3*i+2]*v[2]).ToArray();
double[] Compose(double[] a, double[] b) => Enumerable.Range(0, 9).Select(i => a[3*(i/3)]*b[i%3] + a[3*(i/3)+1]*b[3+i%3] + a[3*(i/3)+2]*b[6+i%3]).ToArray();
double[] Rotation(JToken? p)
{
    double Angle(string k) => (p?[k]?.Value<double>() ?? 0) * Math.PI / 180;
    var (sp, cp) = Math.SinCos(Angle("Pitch")); var (sy, cy) = Math.SinCos(Angle("Yaw")); var (sr, cr) = Math.SinCos(Angle("Roll"));
    return [cp*cy, sr*sp*cy-cr*sy, -(cr*sp*cy+sr*sy), cp*sy, sr*sp*sy+cr*cy, sr*cy-cr*sp*sy, sp, -sr*cp, cr*cp];
}
foreach (var (e, i) in package.ExportMap.Select((e, i) => (e, i)))
{
    string kind = Name(e.ClassIndex);
    if (!kind.Contains("StaticMeshComponent", StringComparison.OrdinalIgnoreCase) || ((IPackage)package).GetExport(i) is not UStaticMeshComponent component)
        continue;
    var mesh = component.GetOrDefault("StaticMesh", new FPackageIndex());
    // Blueprinted rock clusters and water rocks use inherited mesh references.
    if (mesh.IsNull && Name(e.OuterIndex).Contains("Rock", StringComparison.OrdinalIgnoreCase)) mesh = component.GetStaticMesh();
    string asset = mesh.Name;
    if (!terrain.IsMatch(asset)) continue;
    var p = Props(component);
    if (component is UInstancedStaticMeshComponent) { Omit($"instances:{asset}"); continue; }
    if (!assets.TryGetValue(asset, out var info))
    {
        var body = mesh.Load<UStaticMesh>()?.BodySetup.Load();
        var settings = body == null ? null : Props(body);
        var hulls = new List<double[][]>();
        if (settings?["AggGeom"]?["ConvexElems"] is JArray convex)
        foreach (var hull in convex)
        {
            var t = hull["Transform"];
            if (t == null || Vec(t["Translation"]).Any(x => x != 0) || Vec(t["Scale3D"]).Any(x => x != 1) ||
                Vec(t["Rotation"]).Any(x => x != 0) || t["Rotation"]?["W"]?.Value<double>() != 1 ||
                hull["VertexData"] is not JArray vertices || vertices.Count < 4)
                throw new InvalidDataException($"Unsupported convex element: {asset}");
            hulls.Add(vertices.Select(v => Vec(v)).ToArray());
        }
        info = (settings, hulls.ToArray());
        assets.Add(asset, info);
    }
    if (info.hulls.Length == 0) { Omit($"no-simple-hull:{asset}"); continue; }
    JToken? bodyInstance = p["BodyInstance"];
    var template = component.Template;
    for (var depth = 0; bodyInstance == null && template != null && depth < 8; depth++)
    {
        var parent = template.Load<UStaticMeshComponent>();
        if (parent == null) break;
        bodyInstance = Props(parent)["BodyInstance"];
        template = parent.Template;
    }
    var defaults = info.body?["DefaultInstance"];
    var profile = (bodyInstance?["CollisionProfileName"] ?? defaults?["CollisionProfileName"])?.Value<string>();
    var enabled = (bodyInstance?["CollisionEnabled"] ?? defaults?["CollisionEnabled"])?.Value<string>();
    if (profile is "NoCollision" or "OverlapAll" or "OverlapAllDynamic" || enabled is "ECollisionEnabled::NoCollision" or "ECollisionEnabled::PhysicsOnly")
        continue;
    if (profile != "BlockAll" || (bodyInstance?["CollisionResponses"]?["ResponseArray"] is JArray responses &&
        responses.Any(r => (r["Channel"]?.Value<string>() is "Pawn" or "Vehicle") && r["Response"]?.Value<string>() != "ECR_Block")))
    { Omit($"collision-profile:{asset}:{profile}"); continue; }
    var chain = new List<JToken>();
    for (var step = p; ; step = At(Ref(step["AttachParent"])))
    {
        if (chain.Count == 8 || new[] { "bAbsoluteLocation", "bAbsoluteRotation", "bAbsoluteScale" }.Any(k => step[k]?.Value<bool>() == true) ||
            Vec(step["RelativeScale3D"], 1).Any(x => x == 0) || (step["AttachParent"] != null && Ref(step["AttachParent"]) < 0))
            throw new InvalidDataException($"Unsupported cliff/mountain transform: {region}/{Name(e.OuterIndex)}.{e.ObjectName.Text}");
        chain.Add(step);
        if (step["AttachParent"] == null) break;
    }
    // UE positive-scale FTransform composition; preserve each placement's full pitch/yaw/roll.
    if (chain.Count > 1 && chain.Any(s => Vec(s["RelativeScale3D"], 1).Any(x => x < 0))) throw new InvalidDataException("Unsupported mirrored attachment");
    double[] scale = [1,1,1], origin = [0,0,0], basis = [1,0,0,0,1,0,0,0,1];
    foreach (var step in chain.AsEnumerable().Reverse())
    {
        origin = Add(origin, Apply(basis, Product(scale, Vec(step["RelativeLocation"]))));
        basis = Compose(basis, Rotation(step["RelativeRotation"]));
        scale = Product(scale, Vec(step["RelativeScale3D"], 1));
    }
    var hullsWorld = info.hulls.Select(hull => hull.Select(v => Add(origin, Apply(basis, Product(scale, v)))).ToArray()).ToArray();
    placements.Add(new { asset, actor = Name(e.OuterIndex), component = e.ObjectName.Text,
        unwalkable = bodyInstance?["WalkableSlopeOverride"]?["WalkableSlopeBehavior"]?.Value<string>() == "WalkableSlope_Unwalkable",
        hulls = hullsWorld });
}
using var output = new FileStream(args[2], FileMode.CreateNew);
JsonSerializer.Serialize(output, new { region, placements, omitted });
Console.WriteLine($"{region}: {placements.Count} placements; {JsonSerializer.Serialize(omitted)}");
return 0;
