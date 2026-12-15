using System.Text.Json;
using CUE4Parse.Encryption.Aes;
using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Assets.Exports.Texture;
using CUE4Parse.UE4.Objects.Core.Misc;
using CUE4Parse.UE4.Versions;
using CUE4Parse_Conversion.Options;
using CUE4Parse_Conversion.Textures;
using Newtonsoft.Json.Linq;

if (args.Length != 3)
{
    Console.Error.WriteLine("Usage: MapTerrainExtract <original PAK> <world.json> <new PNG output directory>");
    return 2;
}
var pak = Path.GetFullPath(args[0]);
var output = Path.GetFullPath(args[2]);
if (!Path.GetFileName(pak).Equals("War-WindowsNoEditor.pak", StringComparison.OrdinalIgnoreCase)
    || File.Exists(output) || Directory.Exists(output))
    throw new IOException("Expected the original War-WindowsNoEditor.pak and an unused output path.");
using var provider = new DefaultFileProvider(Path.GetDirectoryName(pak)!, SearchOption.TopDirectoryOnly,
    new VersionContainer(EGame.GAME_UE4_24), StringComparer.OrdinalIgnoreCase);
provider.RegisterVfs(pak);
provider.SubmitKey(new FGuid(), new FAesKey("0x" + new string('0', 64)));
provider.PostMount();
using var world = JsonDocument.Parse(File.ReadAllText(args[1]));
Directory.CreateDirectory(output);
var layout = provider.Files.Values.Single(f => f.Path.Equals("War/Content/Blueprints/Data/BPMapList.uasset", StringComparison.OrdinalIgnoreCase));
File.WriteAllText(Path.Combine(output, "BPMapList.json"), JArray.FromObject(provider.LoadPackage(layout).GetExports().ToArray()).ToString());
var assets = provider.Files.Values.Where(f => f.Path.StartsWith("War/Content/Textures/UI/HexMaps/", StringComparison.OrdinalIgnoreCase)
    && f.Path.EndsWith(".uasset", StringComparison.OrdinalIgnoreCase)).ToDictionary(f => f.Path[..^7], StringComparer.OrdinalIgnoreCase);
foreach (var map in world.RootElement.GetProperty("maps").EnumerateArray().Where(a => a.GetProperty("isInHexGrid").GetBoolean()))
{
    var id = map.GetProperty("codeName").GetString()!;
    if (!System.Text.RegularExpressions.Regex.IsMatch(id, @"\A[A-Za-z][A-Za-z0-9]{0,49}\z"))
        throw new InvalidDataException($"Invalid region ID: {id}");
    var obj = map.GetProperty("imageObjectPath").GetString()!;
    if (!assets.TryGetValue(obj.Split('.')[0], out var file))
        throw new InvalidDataException($"Missing texture for {id}: {obj}");
    var texture = provider.LoadPackage(file).GetExports().OfType<UTexture2D>().Single();
    var bitmap = texture.Decode() ?? throw new InvalidDataException($"No decodable texture mip: {obj}");
    Console.WriteLine($"{id}: {bitmap.Width}×{bitmap.Height} {file.Path}");
    File.WriteAllBytes(Path.Combine(output, id + ".png"), bitmap.Encode(ETextureFormat.Png, false, out _));
}
return 0;
