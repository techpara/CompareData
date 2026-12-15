using System.Globalization;
using System.IO.Compression;
using System.Text;
using System.Text.Json.Nodes;
using System.Xml.Linq;

namespace CompareData.App.Bridge;

/// <summary>Reads .xlsx/.xlsm workbooks into plain string grids (values only, no formatting).</summary>
public static class XlsxReader
{
    static readonly XNamespace M = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    static readonly XNamespace R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    static readonly XNamespace PR = "http://schemas.openxmlformats.org/package/2006/relationships";
    const int MaxRows = 300_000, MaxCols = 2000;

    public static JsonObject Read(string path)
    {
        var fi = new FileInfo(path);
        if (!fi.Exists) throw new FileNotFoundException("File not found: " + path);
        using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        using var zip = new ZipArchive(fs, ZipArchiveMode.Read);

        XDocument Load(string name)
        {
            var e = zip.GetEntry(name) ?? throw new InvalidDataException("Not a valid workbook (missing " + name + ")");
            using var s = e.Open(); return XDocument.Load(s);
        }

        // Shared strings.
        var shared = new List<string>();
        var sst = zip.GetEntry("xl/sharedStrings.xml");
        if (sst != null)
            using (var s = sst.Open())
                foreach (var si in XDocument.Load(s).Root!.Elements(M + "si")) shared.Add(Text(si));

        // Which cell styles are dates.
        var dateStyle = new List<bool>();
        if (zip.GetEntry("xl/styles.xml") != null)
        {
            var st = Load("xl/styles.xml").Root!;
            var custom = new Dictionary<int, string>();
            foreach (var nf in st.Element(M + "numFmts")?.Elements(M + "numFmt") ?? []) custom[(int)nf.Attribute("numFmtId")!] = (string?)nf.Attribute("formatCode") ?? "";
            foreach (var xf in st.Element(M + "cellXfs")?.Elements(M + "xf") ?? [])
            {
                int id = (int?)xf.Attribute("numFmtId") ?? 0;
                dateStyle.Add((id >= 14 && id <= 22) || (id >= 45 && id <= 47) || (custom.TryGetValue(id, out var code) && IsDateFormat(code)));
            }
        }

        // Sheets, in workbook order.
        var wb = Load("xl/workbook.xml").Root!;
        var rels = Load("xl/_rels/workbook.xml.rels").Root!.Elements(PR + "Relationship").ToDictionary(x => (string)x.Attribute("Id")!, x => (string)x.Attribute("Target")!);
        bool date1904 = (bool?)wb.Element(M + "workbookPr")?.Attribute("date1904") ?? false;
        var sheets = new JsonArray();
        foreach (var sh in wb.Element(M + "sheets")!.Elements(M + "sheet"))
        {
            var target = rels[(string)sh.Attribute(R + "id")!];
            var entry = target.StartsWith('/') ? target.TrimStart('/') : "xl/" + target;
            sheets.Add(new JsonObject { ["name"] = (string?)sh.Attribute("name") ?? "", ["hidden"] = (string?)sh.Attribute("state") is "hidden" or "veryHidden", ["rows"] = ReadSheet(zip, entry, shared, dateStyle, date1904) });
        }
        return new JsonObject { ["size"] = fi.Length, ["mtime"] = new DateTimeOffset(fi.LastWriteTimeUtc).ToUnixTimeMilliseconds(), ["sheets"] = sheets };
    }

    static JsonArray ReadSheet(ZipArchive zip, string entry, List<string> shared, List<bool> dateStyle, bool date1904)
    {
        var rows = new JsonArray();
        var e = zip.GetEntry(entry);
        if (e == null) return rows;
        using var s = e.Open();
        using var xr = System.Xml.XmlReader.Create(s, new System.Xml.XmlReaderSettings { IgnoreWhitespace = true });
        int rowNo = 0;
        bool more = xr.Read();
        while (more)
        {
            if (xr.NodeType != System.Xml.XmlNodeType.Element || xr.LocalName != "row") { more = xr.Read(); continue; }
            var rowEl = (XElement)XNode.ReadFrom(xr);
            int r = (int?)rowEl.Attribute("r") ?? rowNo + 1;
            if (r > MaxRows) break;
            while (rowNo + 1 < r) { rows.Add(new JsonArray()); rowNo++; }
            rowNo = r;
            var cells = new List<string>();
            int col = 0;
            foreach (var c in rowEl.Elements(M + "c"))
            {
                var rf = (string?)c.Attribute("r");
                if (rf != null) col = ColIndex(rf);
                if (col >= MaxCols) break;
                while (cells.Count < col) cells.Add("");
                cells.Add(CellValue(c, shared, dateStyle, date1904));
                col++;
            }
            while (cells.Count > 0 && cells[^1].Length == 0) cells.RemoveAt(cells.Count - 1);
            var arr = new JsonArray();
            foreach (var v in cells) arr.Add(v);
            rows.Add(arr);
            more = !xr.EOF;   // ReadFrom already moved to the next node
        }
        while (rows.Count > 0 && ((JsonArray)rows[^1]!).Count == 0) rows.RemoveAt(rows.Count - 1);
        return rows;
    }

    static string CellValue(XElement c, List<string> shared, List<bool> dateStyle, bool date1904)
    {
        var t = (string?)c.Attribute("t");
        var v = (string?)c.Element(M + "v");
        switch (t)
        {
            case "s": return int.TryParse(v, out var i) && i >= 0 && i < shared.Count ? shared[i] : "";
            case "inlineStr": return Text(c.Element(M + "is"));
            case "b": return v == "1" ? "TRUE" : "FALSE";
            case "str": case "e": return v ?? "";
        }
        if (v == null) return "";
        int si = (int?)c.Attribute("s") ?? 0;
        if (si < dateStyle.Count && dateStyle[si] && double.TryParse(v, NumberStyles.Float, CultureInfo.InvariantCulture, out var d))
        {
            try
            {
                var dt = (date1904 ? new DateTime(1904, 1, 1) : new DateTime(1899, 12, 30)).AddDays(d);
                return dt.TimeOfDay == TimeSpan.Zero ? dt.ToString("dd-MM-yyyy", CultureInfo.InvariantCulture) : dt.ToString("dd-MM-yyyy HH:mm:ss", CultureInfo.InvariantCulture);
            }
            catch { }
        }
        return v;
    }

    // Text of a shared string / inline string item: all <t> runs except phonetic ones.
    static string Text(XElement? si)
    {
        if (si == null) return "";
        var sb = new StringBuilder();
        foreach (var n in si.Descendants(M + "t")) if (n.Parent?.Name != M + "rPh") sb.Append(n.Value);
        return sb.ToString();
    }

    static int ColIndex(string cellRef)
    {
        int n = 0;
        foreach (var ch in cellRef) { if (ch >= 'A' && ch <= 'Z') n = n * 26 + (ch - 'A' + 1); else if (ch >= 'a' && ch <= 'z') n = n * 26 + (ch - 'a' + 1); else break; }
        return n - 1;
    }

    static bool IsDateFormat(string code)
    {
        var sb = new StringBuilder(); bool q = false, br = false;
        foreach (var ch in code) { if (ch == '"') q = !q; else if (ch == '[') br = true; else if (ch == ']') br = false; else if (!q && !br) sb.Append(char.ToLowerInvariant(ch)); }
        var s = sb.ToString();
        return s.Contains('y') || s.Contains('d') || s.Contains("h:") || s.Contains(":s") || s.Contains("am/pm");
    }
}
