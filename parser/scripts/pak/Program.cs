using System.Globalization;
using CUE4Parse;
using CUE4Parse.Encryption.Aes;
using CUE4Parse.FileProvider;
using CUE4Parse.FileProvider.Objects;
using CUE4Parse.UE4.Assets.Exports.Texture;
using CUE4Parse.UE4.Objects.Core.Misc;
using CUE4Parse.UE4.Versions;
using CUE4Parse_Conversion.Options;
using CUE4Parse_Conversion.Textures;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Serilog;

return Extractor.Run(args);

internal static class Extractor
{
    private const string Blueprints = "War/Content/Blueprints/";
    private const string Ui = "War/Content/Textures/UI/";
    private const long Reserve = 37L << 30; // Preserve space on the dedicated game-data volume.
    private static readonly StringComparer IgnoreCase = StringComparer.OrdinalIgnoreCase;
    private static readonly string[] RequiredTables =
    [
        "BPAmmoDynamicData", "BPWeaponDynamicData", "BPGrenadeDynamicData", "BPMeleeDynamicData",
        "BPVehicleDynamicData", "BPAirDynamicData", "BPShipDynamicData", "BPStructureDynamicData",
        "BPMountDynamicData", "BPAircraftPartDynamicData", "BPItemDynamicData", "BPArmourProfiles", "DTDamageProfiles",
    ];
    private static readonly (string Package, string Field)[] ProfileMaps =
    [
        ("BPItemProfileTable", "ItemProfileTable"),
        ("BPVehicleProfileList", "VehicleProfileMap"),
        ("BPVehicleMovementProfileList", "VehicleMovementProfileMap"),
        ("BPStructureProfileList", "StructureProfileMap"),
    ];
    private static readonly string[] FixedIcons =
    [
        Ui + "Menus/IconFilterPower", Ui + "MapIcons/MapIconVehicle", Ui + "ItemIcons/DryDockItemIcon",
        Ui + "ItemIcons/HammerIcon", Ui + "ItemIcons/SubtypeAPIcon", Ui + "ItemIcons/SubtypeSEIcon",
    ];

    internal static int Run(string[] args)
    {
        const string usage = "Usage: FoxholeExtract <original .pak> <new Exports directory>";
        if (args is ["--help"] or ["-h"])
        {
            Console.WriteLine(usage);
            return 0;
        }
        if (args.Length != 2)
        {
            Console.Error.WriteLine(usage);
            return 2;
        }
        try
        {
            var pak = Path.GetFullPath(args[0]);
            var output = Path.TrimEndingDirectorySeparator(Path.GetFullPath(args[1]));
            if (!File.Exists(pak) || !IgnoreCase.Equals(Path.GetExtension(pak), ".pak"))
                throw new IOException($"Not a .pak file: {pak}");
            if (File.Exists(output) || Directory.Exists(output))
                throw new IOException($"Refusing to use an existing output path: {output}");
            var parent = Path.GetDirectoryName(output)!;
            if (!Directory.Exists(parent))
                throw new IOException($"Output parent does not exist: {parent}");
            CheckSpace(parent);

            using var logger = new LoggerConfiguration().MinimumLevel.Warning()
                .WriteTo.Console(standardErrorFromLevel: Serilog.Events.LogEventLevel.Warning).CreateLogger();
            CUE4ParseLog.UseLogger(logger);
            using var provider = new DefaultFileProvider(Path.GetDirectoryName(pak)!, SearchOption.TopDirectoryOnly,
                new VersionContainer(EGame.GAME_UE4_24), IgnoreCase);
            // Register exactly one archive, never neighboring mod/override paks.
            provider.RegisterVfs(pak);
            provider.SubmitKey(new FGuid(), new FAesKey("0x" + new string('0', 64)));
            provider.PostMount();
            var result = Extract(provider, output);
            if (result == 0) WriteBuildInfo(pak, output);
            return result;
        }
        catch (Exception e)
        {
            Console.Error.WriteLine($"Extraction failed: {e.GetType().Name}: {e.Message}");
            return 1;
        }
    }

    // SteamCMD and the desktop client keep appmanifest in different locations.
    // A standalone archive has unknown build identity; never guess it from the filename.
    private static void WriteBuildInfo(string pak, string output)
    {
        var root = new FileInfo(pak).Directory?.Parent?.Parent?.Parent;
        if (root is null) return;
        var local = Path.Combine(root.FullName, "steamapps", "appmanifest_505460.acf");
        var shared = Path.Combine(root.Parent?.Parent?.FullName ?? root.FullName, "appmanifest_505460.acf");
        var file = File.Exists(local) ? local : File.Exists(shared) ? shared : null;
        if (file is null) return;
        var text = File.ReadAllText(file);
        string Field(string key) => System.Text.RegularExpressions.Regex.Match(text, $"\"{key}\"\\s+\"([^\"]+)\"", System.Text.RegularExpressions.RegexOptions.IgnoreCase).Groups[1].Value;
        if (Field("StateFlags") != "4" || !long.TryParse(Field("buildid"), out var id)) return;
        File.WriteAllText(Path.Combine(output, "game-build.json"), JsonConvert.SerializeObject(new { steamBuildId = id.ToString(), branch = Field("BetaKey") is { Length: > 0 } k ? k : "public" }, Formatting.Indented));
    }

    private static int Extract(DefaultFileProvider provider, string output)
    {
        var assets = provider.Files.Values.Where(f => f.Path.EndsWith(".uasset", StringComparison.OrdinalIgnoreCase))
            .ToDictionary(f => f.Path[..^7], IgnoreCase);
        var blueprints = assets.Where(a => a.Key.StartsWith(Blueprints, StringComparison.OrdinalIgnoreCase))
            .OrderBy(a => a.Key, StringComparer.Ordinal).ToArray();
        foreach (var name in RequiredTables.Concat(ProfileMaps.Select(p => p.Package)))
            if (!assets.ContainsKey(Blueprints + "Data/" + name))
                throw new IOException($"Missing parser table/profile package {name}; wrong archive or incompatible game version?");
        var serializer = JsonSerializer.Create(new JsonSerializerSettings { Culture = CultureInfo.InvariantCulture });
        var icons = new HashSet<string>(FixedIcons, IgnoreCase);
        var requiredIcons = new HashSet<string>(FixedIcons, IgnoreCase);
        int jsonCount = 0, pngCount = 0, errors = 0, absentIcons = 0;
        Console.WriteLine($"Mounted {provider.Files.Count:N0} files; exporting {blueprints.Length:N0} Blueprint packages.");
        Directory.CreateDirectory(output);
        foreach (var (path, file) in blueprints)
        {
            try
            {
                var exports = JArray.FromObject(provider.LoadPackage(file).GetExports().ToArray(), serializer);
                if (!exports.HasValues)
                    throw new InvalidDataException("Empty package export list");
                ValidateTable(path, exports);
                NormalizeReferences(exports, assets, icons);
                var target = Destination(output, path, ".json");
                using (var writer = new JsonTextWriter(File.CreateText(target)) { Formatting = Formatting.Indented })
                    exports.WriteTo(writer);
                jsonCount++;
            }
            catch (Exception e) when (!IsFatal(e))
            {
                Console.Error.WriteLine($"JSON error {path}: {e.GetType().Name}: {e.Message}");
                errors++;
            }
            if (jsonCount % 64 == 0) CheckSpace(output);
        }
        Console.WriteLine($"Exporting {icons.Count:N0} referenced/fixed icon packages.");
        foreach (var path in icons.Order(StringComparer.Ordinal))
        {
            if (!assets.TryGetValue(path, out var file))
            {
                // Cooked data can retain a stale reference, e.g. the Diesel icon.
                Console.Error.WriteLine($"Missing icon asset {path}");
                if (requiredIcons.Contains(path)) errors++;
                else absentIcons++;
                continue;
            }
            try
            {
                var texture = provider.LoadPackage(file).GetExports().OfType<UTexture2D>().Single();
                var image = texture.Decode() ?? throw new InvalidDataException("No decodable texture mip");
                File.WriteAllBytes(Destination(output, file.Path[..^7], ".png"), image.Encode(ETextureFormat.Png, false, out _));
                pngCount++;
            }
            catch (Exception e) when (!IsFatal(e))
            {
                Console.Error.WriteLine($"PNG error {path}: {e.GetType().Name}: {e.Message}");
                errors++;
            }
            if (pngCount % 64 == 0) CheckSpace(output);
        }
        Console.WriteLine($"Exported {jsonCount:N0} JSON and {pngCount:N0} PNG; {absentIcons} absent icon references, {errors} errors.");
        return errors == 0 ? 0 : 1;
    }

    private static void ValidateTable(string path, JArray exports)
    {
        if (!path.StartsWith(Blueprints + "Data/", StringComparison.OrdinalIgnoreCase)) return;
        var name = Path.GetFileName(path);
        // In the tested pak BPArmourProfiles is a blueprint, not a DataTable. Its raw
        // export has no Rows at index 0; the generator follows its DataTable reference.
        if (RequiredTables.Contains(name, IgnoreCase) && !IgnoreCase.Equals(name, "BPArmourProfiles") &&
            exports[0]?["Rows"] is not JObject { HasValues: true })
            throw new InvalidDataException("Expected nonempty DataTable Rows at export index 0");
        foreach (var profile in ProfileMaps)
            if (IgnoreCase.Equals(profile.Package, name) &&
                (exports.Count < 3 || exports[2]?["Properties"]?[profile.Field] is not JArray { HasValues: true }))
                throw new InvalidDataException($"Expected nonempty {profile.Field} map at export index 2");
    }

    private static void NormalizeReferences(JArray exports, Dictionary<string, GameFile> assets, HashSet<string> icons)
    {
        foreach (var property in exports.Descendants().OfType<JProperty>().Where(p => p.Name == "ObjectPath"))
        {
            if (property.Value.Type != JTokenType.String) continue;
            var original = property.Value.Value<string>()!;
            var dot = original.IndexOf('.');
            var package = dot < 0 ? original : original[..dot];
            if (package.StartsWith("/Game/", StringComparison.OrdinalIgnoreCase))
                package = "War/Content/" + package[6..];
            if (assets.TryGetValue(package, out var file)) package = file.Path[..^7];
            var normalized = dot < 0 ? package : package + original[dot..];
            if (normalized != original) property.Value = normalized;
            if (package.StartsWith("War/Content/", StringComparison.OrdinalIgnoreCase) &&
                property.Ancestors().OfType<JProperty>().Any(p => p.Name is "Icon" or "SubTypeIcon"))
                icons.Add(package);
        }
    }

    private static string Destination(string output, string package, string extension)
    {
        // Never permit archive paths to traverse outside the output tree.
        var path = Path.GetFullPath(Path.Combine(output, package + extension));
        if (!path.StartsWith(output + Path.DirectorySeparatorChar, StringComparison.Ordinal))
            throw new InvalidDataException($"Unsafe output path: {package}");
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        return path;
    }

    private static void CheckSpace(string path)
    {
        if (new DriveInfo(path).AvailableFreeSpace < Reserve)
            throw new IOException($"Less than the 37 GiB reserve remains on the output filesystem: {path}");
    }

    private static bool IsFatal(Exception e) => e is OutOfMemoryException or OperationCanceledException;
}
