namespace Companion.Core;

/// <summary>Colour and star checks on raw BGRA pixels, the same rules as the website's screenshot reader.</summary>
public static class Pixels
{
    /// <summary>Green helps, red hurts, blue is an authentication; neutral when no colour dominates (src/scanner/panelOcr.ts lineColour).</summary>
    public static string LineColour(byte[] bgra, int width, int height, int x, int y, int w, int h)
    {
        int x0 = Math.Clamp(x, 0, width - 1), y0 = Math.Clamp(y, 0, height - 1);
        int x1 = Math.Clamp(x + Math.Max(1, w), 1, width), y1 = Math.Clamp(y + Math.Max(1, h), 1, height);
        int green = 0, red = 0, blue = 0;
        for (int yy = y0; yy < y1; yy++)
            for (int xx = x0; xx < x1; xx++)
            {
                int i = (yy * width + xx) * 4;
                int b = bgra[i], g = bgra[i + 1], r = bgra[i + 2];
                if (Math.Max(r, Math.Max(g, b)) < 95) continue;
                if (b > 135 && b > r + 45 && b > g + 15) blue++;
                else if (g > 115 && g > r + 28 && g >= b - 8) green++;
                else if (r > 150 && r > g + 60 && r > b + 60) red++;
            }
        double minimum = Math.Max(6, (x1 - x0) * (y1 - y0) * 0.004);
        int best = Math.Max(green, Math.Max(red, blue));
        if (best < minimum) return "neutral";
        return best == blue ? "blue" : best == green ? "green" : "red";
    }

    /// <summary>
    /// Star icons above an inventory detail panel: runs of at least 8 columns that each have 3 or
    /// more bright pixels, in the strip that sits 470 px left of and 275 px above the panel's
    /// condition line at 1920×1080 (scaled for other sizes). Bronze, silver and gold stars all count.
    /// </summary>
    public static int DetailPanelStars(byte[] bgra, int width, int height, int conditionX, int conditionY, double scale)
    {
        double s = scale;
        int x0 = conditionX - (int)(470 * s), y0 = conditionY - (int)(275 * s), w = (int)(400 * s), h = (int)(60 * s);
        if (x0 < 0 || y0 < 0 || x0 + w > width || y0 + h > height) return -1;
        int stars = 0, run = 0, minRun = Math.Max(4, (int)(8 * s));
        for (int x = x0; x <= x0 + w; x++)
        {
            int bright = 0;
            if (x < x0 + w)
                for (int y = y0; y < y0 + h; y++)
                {
                    int i = (y * width + x) * 4;
                    if (Math.Max(bgra[i], Math.Max(bgra[i + 1], bgra[i + 2])) > 140) bright++;
                }
            if (bright >= 3) run++;
            else { if (run >= minRun) stars++; run = 0; }
        }
        return stars;
    }
}
