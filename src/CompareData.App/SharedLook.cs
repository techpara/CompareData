using Techpara.Common;

namespace CompareData.App;

/// <summary>
/// The look shared by all Techpara apps, set in the Theme editor of TechparaGallery and read at start-up.
/// The page keeps its own layout; the names below are its CSS variables and the shared colour each one gets.
/// </summary>
internal static class SharedLook
{
    private static readonly Dictionary<string, string> Names = new()
    {
        ["bg"] = "Ground",
        ["bg2"] = "Panel",
        ["bg3"] = "Raised",
        ["panel"] = "Panel",
        ["line"] = "LineStrong",
        ["text"] = "Ink",
        ["dim"] = "Muted",
        ["faint"] = "Muted",
        ["accent"] = "Accent",
        ["accent2"] = "Highlight",
        ["same"] = "Ink",
        ["deep"] = "Ground",
        ["bar"] = "Panel",
        ["row"] = "Raised",
        ["hi"] = "Highlight",
        ["sel"] = "Highlight",
        ["edge0"] = "Line",
        ["edge"] = "LineStrong",
        ["main"] = "Ink",
        ["main-t"] = "Ground",
        ["main-h"] = "Muted",
    };

    /// <summary>Runs in the page before its own scripts.</summary>
    public static string PageScript() => WebTheme.Script(new ThemeFile().Load(), Names);
}
