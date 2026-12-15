using System;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using CUE4Parse.Encryption.Aes;
using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Assets.Exports.Texture;
using CUE4Parse.UE4.Objects.Core.Misc;
using CUE4Parse.UE4.Versions;
using CUE4Parse_Conversion.Textures;
using SkiaSharp;

var pak = Path.GetFullPath(args[0]);
var output = Path.GetFullPath(args[1]);
if (Path.GetFileName(pak) != "War-WindowsNoEditor.pak" || Path.Exists(output))
    throw new IOException("Expected the base PAK and a new output directory.");
using var provider = new DefaultFileProvider(Path.GetDirectoryName(pak)!, SearchOption.TopDirectoryOnly,
    new VersionContainer(EGame.GAME_UE4_24), StringComparer.OrdinalIgnoreCase);
provider.RegisterVfs(pak);
provider.SubmitKey(new FGuid(), new FAesKey("0x" + new string('0', 64)));
provider.PostMount();
Directory.CreateDirectory(output);
foreach (var name in args.Skip(2))
{
    var match = Regex.Match(name, @"\A([A-Za-z0-9]+)(-warden|-colonial)?\.png\z");
    if (!match.Success) throw new InvalidDataException(name);
    var file = provider.Files[$"War/Content/Textures/UI/MapIcons/{match.Groups[1].Value}.uasset"];
    var texture = provider.LoadPackage(file).GetExports().OfType<UTexture2D>().Single();
    using var image = texture.Decode()?.ToSkBitmap() ?? throw new InvalidDataException(name);
    // https://foxholestats.com/drawLeaflet.php: jsIcons.color selects a
    // pre-colored marker instead of a faction. Oil rigs have no color entry.
    SKColor? resource = match.Groups[1].Value switch {
        "SalvageMapIcon" or "MapIconScrapMine" => new SKColor(154, 122, 85),
        "MapIconComponents" or "MapIconComponentMine" => new SKColor(200, 200, 200),
        "MapIconSulfur" or "MapIconSulfurMine" => new SKColor(199, 199, 87),
        "MapIconCoal" => new SKColor(75, 75, 75),
        "MapIconFuel" => new SKColor(205, 107, 35),
        _ => null,
    };
    var tint = match.Groups[2].Value switch {
        "-warden" => new SKColor(118, 185, 244),
        "-colonial" => new SKColor(161, 206, 121),
        _ => SKColors.White,
    };
    if (resource.HasValue || tint != SKColors.White)
    {
        for (int y = 0; y < image.Height; y++)
        for (int x = 0; x < image.Width; x++)
        {
            var p = image.GetPixel(x, y);
            image.SetPixel(x, y, resource is SKColor color ? ResourcePixel(p, color) :
                new SKColor((byte)(p.Red * tint.Red / 255), (byte)(p.Green * tint.Green / 255),
                    (byte)(p.Blue * tint.Blue / 255), p.Alpha));
        }
    }
    using var png = image.Encode(SKEncodedImageFormat.Png, 100);
    File.WriteAllBytes(Path.Combine(output, name), png.ToArray());
}

// Calibrated against the neutral and Color PNG pairs from drawLeaflet.
// Opaque channels subtract (255 - color); the outline is three source-over
// passes at 7-bit transparency, not a CSS filter or a simple RGB multiply.
static SKColor ResourcePixel(SKColor pixel, SKColor color)
{
    int transparency = 127 - pixel.Alpha / 2;
    if (transparency == 127) return SKColors.Transparent;
    for (int pass = 0; pass < 3; pass++)
    {
        int source = 127 - transparency;
        int background = source * transparency / 127;
        byte Blend(int channel, int target)
        {
            int filtered = pass == 1 ? Math.Min(255, channel + 255 - target) : 255 - channel;
            return (byte)((filtered * source + channel * background) / (source + background));
        }
        transparency = transparency * transparency / 127;
        pixel = new SKColor(Blend(pixel.Red, color.Red), Blend(pixel.Green, color.Green),
            Blend(pixel.Blue, color.Blue), (byte)(255 - 2 * transparency - transparency / 64));
    }
    return pixel;
}
