package com.wallpap.piliauroranext.nshpreview;

import android.R.color;
import android.content.res.Resources;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

final class DynamicColors {
    // Flutter dynamic_color order: each CorePalettes partition follows TonalPalette.commonTones.
    private static final int[] TONES = {
            color.system_accent1_1000, color.system_accent1_900, color.system_accent1_800,
            color.system_accent1_700, color.system_accent1_600, color.system_accent1_500,
            color.system_accent1_400, color.system_accent1_300, color.system_accent1_200,
            color.system_accent1_100, color.system_accent1_50, color.system_accent1_10,
            color.system_accent1_0,

            color.system_accent2_1000, color.system_accent2_900, color.system_accent2_800,
            color.system_accent2_700, color.system_accent2_600, color.system_accent2_500,
            color.system_accent2_400, color.system_accent2_300, color.system_accent2_200,
            color.system_accent2_100, color.system_accent2_50, color.system_accent2_10,
            color.system_accent2_0,

            color.system_accent3_1000, color.system_accent3_900, color.system_accent3_800,
            color.system_accent3_700, color.system_accent3_600, color.system_accent3_500,
            color.system_accent3_400, color.system_accent3_300, color.system_accent3_200,
            color.system_accent3_100, color.system_accent3_50, color.system_accent3_10,
            color.system_accent3_0,

            color.system_neutral1_1000, color.system_neutral1_900, color.system_neutral1_800,
            color.system_neutral1_700, color.system_neutral1_600, color.system_neutral1_500,
            color.system_neutral1_400, color.system_neutral1_300, color.system_neutral1_200,
            color.system_neutral1_100, color.system_neutral1_50, color.system_neutral1_10,
            color.system_neutral1_0,

            color.system_neutral2_1000, color.system_neutral2_900, color.system_neutral2_800,
            color.system_neutral2_700, color.system_neutral2_600, color.system_neutral2_500,
            color.system_neutral2_400, color.system_neutral2_300, color.system_neutral2_200,
            color.system_neutral2_100, color.system_neutral2_50, color.system_neutral2_10,
            color.system_neutral2_0,
    };

    static List<String> read(Resources resources) {
        var colors = new ArrayList<String>(TONES.length);
        try {
            for (int id : TONES) {
                int rgb = resources.getColor(id, null) & 0xffffff;
                colors.add(String.format(Locale.ROOT, "#%06x", rgb));
            }
        } catch (Resources.NotFoundException missing) {
            return List.of();
        }
        return colors;
    }
}
