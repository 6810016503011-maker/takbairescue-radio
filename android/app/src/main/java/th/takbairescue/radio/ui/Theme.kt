package th.takbairescue.radio.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import th.takbairescue.radio.R

// Web console palette (src/styles.css, dark/.radio-night theme), oklch converted to sRGB.
val WebBackground = Color(0xFF091121)
val WebCard = Color(0xFF151F32)
val WebForeground = Color(0xFFE6ECF3)
val WebMuted = Color(0xFF222B3D)
val WebMutedFg = Color(0xFFA4AFBE)
val WebBorder = Color(0x1FFFFFFF)
val WebPrimary = Color(0xFFC1A141)        // gold radio card
val WebOnPrimary = Color(0xFF0F1932)      // navy text on gold
val WebSecondary = Color(0xFF253045)      // navy "ปิดวิทยุ" button
val WebGold = Color(0xFFD0AD42)
val WebRed = Color(0xFFD9544B)
val WebOnRed = Color(0xFFFBFCFE)
val WebGood = Color(0xFF5ABB88)
val WebWarning = Color(0xFFE5A14B)

// Meter segment colors (same hex as the web).
val MeterGreen = Color(0xFF22C55E)
val MeterYellow = Color(0xFFFACC15)
val MeterOrange = Color(0xFFF97316)
val MeterRed = Color(0xFFEF4444)

// Older names still used by secondary screens.
val Navy = WebGold
val Gold = WebGold
val RescueRed = WebRed
val MeterOff = WebMuted

val NotoSansThai = FontFamily(
    Font(R.font.noto_sans_thai_400, FontWeight.Normal),
    Font(R.font.noto_sans_thai_600, FontWeight.SemiBold),
    Font(R.font.noto_sans_thai_700, FontWeight.Bold),
    Font(R.font.noto_sans_thai_800, FontWeight.ExtraBold),
)

private fun Typography.withFont(f: FontFamily): Typography {
    fun TextStyle.f() = copy(fontFamily = f)
    return copy(
        displayLarge = displayLarge.f(), displayMedium = displayMedium.f(), displaySmall = displaySmall.f(),
        headlineLarge = headlineLarge.f(), headlineMedium = headlineMedium.f(), headlineSmall = headlineSmall.f(),
        titleLarge = titleLarge.f(), titleMedium = titleMedium.f(), titleSmall = titleSmall.f(),
        bodyLarge = bodyLarge.f(), bodyMedium = bodyMedium.f(), bodySmall = bodySmall.f(),
        labelLarge = labelLarge.f(), labelMedium = labelMedium.f(), labelSmall = labelSmall.f(),
    )
}

@Composable
fun RadioTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = darkColorScheme(
            primary = WebGold, onPrimary = WebOnPrimary,
            secondary = WebSecondary, onSecondary = WebForeground,
            background = WebBackground, onBackground = WebForeground,
            surface = WebBackground, onSurface = WebForeground,
            surfaceVariant = WebCard, onSurfaceVariant = WebMutedFg,
            surfaceContainer = WebCard, surfaceContainerLow = WebCard, surfaceContainerHigh = WebMuted,
            surfaceContainerHighest = WebCard,
            outline = Color(0x33FFFFFF), outlineVariant = WebBorder,
            error = WebRed, onError = WebOnRed,
            tertiary = WebGood,
        ),
        typography = Typography().withFont(NotoSansThai),
        content = content,
    )
}
